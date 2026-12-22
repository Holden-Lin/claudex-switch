import { createClaudeApiKeyAccount } from "../src/accounts/create";
import { vercelTokenPassConfig } from "../src/providers/claude/vercel";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import type { ChildProcess } from "child_process";
import { Database } from "bun:sqlite";
import { EventEmitter } from "events";
import { mkdirSync, writeFileSync } from "fs";
import { lstat, mkdir, readFile, readlink, stat, symlink, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { saveAliases } from "../src/alias/store";
import { runAliasSession } from "../src/commands/run";
import {
  CLAUDE_JSON,
  CODEX_AUTH_FILE,
  CODEX_CONFIG_FILE,
  CODEX_DIR,
  CREDENTIALS_FILE,
  SETTINGS_FILE,
  claudeProfileClaudeSettingsFile,
  claudeProfileConfigJson,
  claudeProfileDir,
  claudeProfileConfigDir,
  codexRunHome,
} from "../src/lib/paths";
import { fileExists } from "../src/lib/fs";
import { purgeAccount } from "../src/accounts/purge";
import { readJson } from "../src/lib/fs";
import {
  readCredentials,
  writeCredentials,
} from "../src/providers/claude/credentials";
import {
  addOAuthProfile,
  addApiKeyProfile,
  getProfileData,
  readState,
  switchProfile,
} from "../src/providers/claude/profiles";
import {
  readAccountAuth,
  saveAccountAuth,
} from "../src/providers/codex/auth";
import { loadRegistry, saveRegistry } from "../src/providers/codex/registry";
import { fileMode, makeJwt, resetTestHome } from "./helpers";
import type {
  AliasRegistry,
  CodexAuthFile,
  CodexRegistry,
  CredentialsFile,
  OAuthAccount,
} from "../src/types";

type SpawnCall = {
  command: string;
  args: string[];
  stdio: string;
  env?: NodeJS.ProcessEnv;
};

// Every isolated API-key run carries the profile's private settings file so
// global settings.json env cannot outrank the profile's own routing.
function apiSettingsArgs(profileName: string): string[] {
  return ["--settings", claudeProfileClaudeSettingsFile(profileName)];
}

function oauthSettingsArgs(profileName = "holden"): string[] {
  return [
    "--settings",
    claudeProfileClaudeSettingsFile(profileName),
  ];
}

function createRegistry(accountKey: string): CodexRegistry {
  return {
    schema_version: 3,
    active_account_key: null,
    active_account_activated_at_ms: null,
    auto_switch: {
      enabled: false,
      threshold_5h_percent: 10,
      threshold_weekly_percent: 5,
    },
    api: { usage: true, account: true },
    accounts: [
      {
        account_key: accountKey,
        chatgpt_account_id: "acct-1",
        chatgpt_user_id: "user-1",
        email: "codex@example.com",
        alias: "cx",
        account_name: null,
        plan: "plus",
        auth_mode: "chatgpt",
        created_at: 1,
        last_used_at: null,
        last_usage: null,
        last_usage_at: null,
        last_local_rollout: null,
      },
    ],
  };
}

function codexChatGptAuth(userId: string, accountId: string): CodexAuthFile {
  return {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: makeJwt({ sub: userId }),
      access_token: makeJwt({ sub: userId }),
      refresh_token: "refresh-token",
      account_id: accountId,
    },
    last_refresh: "2026-04-28T00:00:00.000Z",
  };
}

function createSpawn(
  calls: SpawnCall[],
  exitCode = 0,
): Parameters<typeof runAliasSession>[2] {
  return (command, args, options) => {
    calls.push({
      command,
      args,
      stdio: options.stdio,
      env: options.env,
    });

    const proc = new EventEmitter();
    queueMicrotask(() => {
      proc.emit("close", exitCode);
    });
    return proc as ChildProcess;
  };
}

describe("run alias session", () => {
  afterEach(() => {
    console.log.mockRestore?.();
    process.exit.mockRestore?.();
  });

  beforeEach(async () => {
    await resetTestHome();
    process.env.CLAUDEX_FORCE_FILE_CREDENTIALS = "1";
    spyOn(console, "log").mockImplementation(() => {});
  });

  test.each(["SIGTERM", "SIGHUP"] as const)("forwards %s to the client and removes its handlers after client exit", async (signal) => {
    await addApiKeyProfile("signal-test", { apiKey: "sk-fixture" });
    await saveAliases({ version: 1, aliases: [{ alias: "signal-test", target: { provider: "claude", profileName: "signal-test" }, createdAt: 1 }] });
    const before = new Set(process.listeners(signal));
    const child = new EventEmitter() as ChildProcess;
    const received: string[] = [];
    child.kill = ((value) => { received.push(String(value)); return true; }) as ChildProcess["kill"];
    let ready!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    const pending = runAliasSession("signal-test", [], () => { ready(); return child; });
    await started;
    try {
      const handler = process.listeners(signal).find((listener) => !before.has(listener));
      expect(handler).toBeDefined();
      handler!();
      expect(received).toEqual([signal]);
    } finally {
      child.emit("close", null, signal);
    }
    expect(await pending).toBe(signal === "SIGTERM" ? 143 : 129);
    expect(new Set(process.listeners(signal))).toEqual(before);
  });

  test("runs Claude Code with auto permission mode and consumes repeated --run flags", async () => {
    const creds: CredentialsFile = {
      claudeAiOauth: {
        accessToken: "access-token",
        refreshToken: "refresh-token",
        expiresAt: Date.now() + 1000,
        scopes: [],
        subscriptionType: "pro",
      },
    };
    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeCredentials(creds, CREDENTIALS_FILE());
    await addOAuthProfile("holden");

    const aliases: AliasRegistry = {
      version: 1,
      aliases: [
        {
          alias: "holden",
          target: { provider: "claude", profileName: "holden" },
          createdAt: 1,
        },
      ],
    };
    await saveAliases(aliases);

    const calls: SpawnCall[] = [];
    const exitCode = await runAliasSession(
      "holden",
      ["--run", "--continue", "--run"],
      createSpawn(calls, 7),
    );

    expect(exitCode).toBe(7);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe("claude");
    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      ...oauthSettingsArgs(),
      "--continue",
    ]);
    expect(calls[0]?.stdio).toBe("inherit");
    expect(calls[0]?.env?.ANTHROPIC_API_KEY).toBeUndefined();
  });

  test("isolates a Claude OAuth run from the global account state", async () => {
    const makeCreds = (token: string): CredentialsFile => ({
      claudeAiOauth: {
        accessToken: token,
        refreshToken: `${token}-refresh`,
        expiresAt: Date.now() + 1000,
        scopes: [],
        subscriptionType: "pro",
      },
    });
    const accountA: OAuthAccount = {
      accountUuid: "acct-a",
      emailAddress: "a@example.com",
      organizationUuid: "org-a",
    };
    const accountB: OAuthAccount = {
      accountUuid: "acct-b",
      emailAddress: "b@example.com",
      organizationUuid: "org-b",
    };

    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeCredentials(makeCreds("token-a"), CREDENTIALS_FILE());
    await writeFile(
      CLAUDE_JSON(),
      JSON.stringify({ oauthAccount: accountA }, null, 2),
    );
    await addOAuthProfile("a");
    await writeCredentials(makeCreds("token-b"), CREDENTIALS_FILE());
    await writeFile(
      CLAUDE_JSON(),
      JSON.stringify({ oauthAccount: accountB }, null, 2),
    );
    await addOAuthProfile("b");
    await switchProfile("a");

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "b",
          target: { provider: "claude", profileName: "b" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession("b", [], createSpawn(calls));

    // The run must not touch the globally active account...
    const state = await readState();
    expect(state.active).toBe("a");
    const liveCreds = await readCredentials(CREDENTIALS_FILE());
    expect(liveCreds?.claudeAiOauth?.accessToken).toBe("token-a");

    // ...and the session must use the per-profile credential store.
    expect(calls[0]?.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR).toBe(
      claudeProfileDir("b"),
    );
    expect(calls[0]?.env?.CLAUDE_CONFIG_DIR).toBe(
      claudeProfileConfigDir("b"),
    );
    expect(
      await readJson<{ oauthAccount?: OAuthAccount }>(
        claudeProfileConfigJson("b"),
        {},
      ),
    ).toEqual({ oauthAccount: accountB });
    expect(await readJson<{ oauthAccount?: OAuthAccount }>(CLAUDE_JSON(), {}))
      .toEqual({ oauthAccount: accountA });
    expect(calls[0]?.args).toEqual(["--permission-mode", "auto", ...oauthSettingsArgs("b")]);
  });

  test("neutralizes global API settings env for an isolated OAuth run", async () => {
    const creds: CredentialsFile = {
      claudeAiOauth: {
        accessToken: "oauth-token",
        refreshToken: "oauth-refresh",
        expiresAt: Date.now() + 1000,
        scopes: [],
        subscriptionType: "pro",
      },
    };
    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeCredentials(creds, CREDENTIALS_FILE());
    await addOAuthProfile("oauth");
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-active",
      model: "custom-model",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "oauth",
          target: { provider: "claude", profileName: "oauth" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession("oauth", [], createSpawn(calls));

    const state = await readState();
    expect(state.active).toBe("api");

    const settingsIndex = calls[0]?.args.indexOf("--settings") ?? -1;
    expect(settingsIndex).toBeGreaterThanOrEqual(0);
    const override = JSON.parse(await readFile(calls[0]!.args[settingsIndex + 1]!, "utf-8"));
    expect(override.env.ANTHROPIC_API_KEY).toBe("");
    expect(override.env.ANTHROPIC_MODEL).toBe("");
    expect(override.env.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe("claude-opus-5-6");
  });

  test.each(["oauth", "api-key"] as const)("%s settings writes stay private while shared skills and hooks load", async (type) => {
    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeCredentials({ claudeAiOauth: { accessToken: "fixture", refreshToken: "fixture", expiresAt: 4_102_444_800_000, scopes: [] } }, CREDENTIALS_FILE());
    if (type === "oauth") await addOAuthProfile("private");
    else await addApiKeyProfile("private", { apiKey: "fixture-key" });
    const settings = { model: "claude-opus-5-5", hooks: { SessionStart: [{ hooks: [{ type: "command", command: "printf fixture" }] }] } };
    await writeFile(SETTINGS_FILE(), JSON.stringify(settings));
    const config = claudeProfileConfigDir("private");
    await mkdir(config, { recursive: true });
    await symlink(SETTINGS_FILE(), join(config, "settings.json"));
    await mkdir(join(dirname(SETTINGS_FILE()), "skills"), { recursive: true });
    await writeFile(join(dirname(SETTINGS_FILE()), "CLAUDE.md"), "fixture user instructions");
    await saveAliases({ version: 1, aliases: [{ alias: "private", target: { provider: "claude", profileName: "private" }, createdAt: 1 }] });
    const calls: SpawnCall[] = [];
    await runAliasSession("private", [], createSpawn(calls));
    expect(calls[0]?.env?.CLAUDE_CONFIG_DIR).toBe(config);
    expect((await lstat(join(config, "settings.json"))).isSymbolicLink()).toBe(false);
    expect(JSON.parse(await readFile(join(config, "settings.json"), "utf8")).hooks).toEqual(settings.hooks);
    expect(await readlink(join(config, "skills"))).toBe(join(dirname(SETTINGS_FILE()), "skills"));
    expect(await readFile(join(config, "CLAUDE.md"), "utf8")).toBe("fixture user instructions");
    await writeFile(join(config, "settings.json"), JSON.stringify({ ...settings, model: "private-only", sessionOnly: true }));
    expect(JSON.parse(await readFile(SETTINGS_FILE(), "utf8"))).toEqual(settings);
    const updated = {
      ...settings,
      hooks: { SessionStart: [{ hooks: [{ type: "command", command: "printf updated-hook" }] }] },
      permissions: { deny: ["Bash(fixture-denied:*)"] },
      autoMode: { rules: ["shared fixture rule"] },
      env: { SHARED_ONLY: "latest" },
      sharedOnly: "preserved",
    };
    await writeFile(SETTINGS_FILE(), JSON.stringify(updated));
    await runAliasSession("private", [], createSpawn(calls));
    expect(JSON.parse(await readFile(join(config, "settings.json"), "utf8"))).toEqual(updated);
    expect(JSON.parse(await readFile(SETTINGS_FILE(), "utf8"))).toEqual(updated);
  });

  test("applies the OAuth profile default model to isolated runs", async () => {
    const creds: CredentialsFile = {
      claudeAiOauth: {
        accessToken: "oauth-token",
        refreshToken: "oauth-refresh",
        expiresAt: Date.now() + 1000,
        scopes: [],
        subscriptionType: "pro",
      },
    };
    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeCredentials(creds, CREDENTIALS_FILE());
    await addOAuthProfile("holden", CREDENTIALS_FILE(), {
      defaultModel: "claude-opus-4-6",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "holden",
          target: { provider: "claude", profileName: "holden" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession("holden", [], createSpawn(calls));

    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--model",
      "claude-opus-4-6",
      ...oauthSettingsArgs(),
    ]);
  });

  test("runs Claude OAuth without inherited Anthropic API env", async () => {
    const oldApiKey = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-shell";

    try {
      const creds: CredentialsFile = {
        claudeAiOauth: {
          accessToken: "access-token",
          refreshToken: "refresh-token",
          expiresAt: Date.now() + 1000,
          scopes: [],
          subscriptionType: "pro",
        },
      };
      await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
      await writeCredentials(creds, CREDENTIALS_FILE());
      await addOAuthProfile("holden");

      await saveAliases({
        version: 1,
        aliases: [
          {
            alias: "holden",
            target: { provider: "claude", profileName: "holden" },
            createdAt: 1,
          },
        ],
      });

      const calls: SpawnCall[] = [];
      await runAliasSession("holden", [], createSpawn(calls));

      expect(calls[0]?.env?.ANTHROPIC_API_KEY).toBeUndefined();
    } finally {
      if (oldApiKey === undefined) {
        delete process.env.ANTHROPIC_API_KEY;
      } else {
        process.env.ANTHROPIC_API_KEY = oldApiKey;
      }
    }
  });

  test("disables the Claude attribution header only for a one-shot run", async () => {
    const oldHeader = process.env.CLAUDE_CODE_ATTRIBUTION_HEADER;

    try {
      const creds: CredentialsFile = {
        claudeAiOauth: {
          accessToken: "access-token",
          refreshToken: "refresh-token",
          expiresAt: Date.now() + 1000,
          scopes: [],
          subscriptionType: "pro",
        },
      };
      await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
      await writeCredentials(creds, CREDENTIALS_FILE());
      await addOAuthProfile("holden");

      await saveAliases({
        version: 1,
        aliases: [
          {
            alias: "holden",
            target: { provider: "claude", profileName: "holden" },
            createdAt: 1,
          },
        ],
      });

      const calls: SpawnCall[] = [];
      await runAliasSession(
        "holden",
        ["--attribution-header", "false", "--continue"],
        createSpawn(calls),
      );

      expect(calls[0]?.args).toEqual([
        "--permission-mode",
        "auto",
        ...oauthSettingsArgs(),
        "--continue",
      ]);
      expect(calls[0]?.env?.CLAUDE_CODE_ATTRIBUTION_HEADER).toBe("0");
    } finally {
      if (oldHeader === undefined) {
        delete process.env.CLAUDE_CODE_ATTRIBUTION_HEADER;
      } else {
        process.env.CLAUDE_CODE_ATTRIBUTION_HEADER = oldHeader;
      }
    }
  });

  test("runs Claude API key with the selected profile env", async () => {
    const oldApiKey = process.env.ANTHROPIC_API_KEY;
    const oldModel = process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = "sk-ant-shell";
    process.env.ANTHROPIC_MODEL = "stale-model";

    try {
      await addApiKeyProfile("api", {
        apiKey: "sk-ant-profile",
        baseUrl: "https://proxy.example.com",
        model: "claude-opus-4-6",
      });

      await saveAliases({
        version: 1,
        aliases: [
          {
            alias: "api",
            target: { provider: "claude", profileName: "api" },
            createdAt: 1,
          },
        ],
      });

      const calls: SpawnCall[] = [];
      await runAliasSession("api", [], createSpawn(calls));

      expect(calls[0]?.args).toEqual([
        "--permission-mode",
        "auto",
        ...apiSettingsArgs("api"),
      ]);
      expect(calls[0]?.env?.ANTHROPIC_API_KEY).toBe("sk-ant-profile");
      expect(calls[0]?.env?.ANTHROPIC_BASE_URL).toBe(
        "https://proxy.example.com",
      );
      expect(calls[0]?.env?.ANTHROPIC_MODEL).toBe("claude-opus-4-6");
      expect(calls[0]?.env?.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe("claude-opus-5-6");
    } finally {
      if (oldApiKey === undefined) {
        delete process.env.ANTHROPIC_API_KEY;
      } else {
        process.env.ANTHROPIC_API_KEY = oldApiKey;
      }

      if (oldModel === undefined) {
        delete process.env.ANTHROPIC_MODEL;
      } else {
        process.env.ANTHROPIC_MODEL = oldModel;
      }
    }
  });

  test("API-key run launched inside another alias's session drops that session's private store", async () => {
    const oldStore = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = "/tmp/claude-profiles/other";
    try {
      await addApiKeyProfile("api", { apiKey: "sk-ant-profile" });
      await saveAliases({
        version: 1,
        aliases: [
          { alias: "api", target: { provider: "claude", profileName: "api" }, createdAt: 1 },
        ],
      });

      const calls: SpawnCall[] = [];
      await runAliasSession("api", [], createSpawn(calls));

      expect(calls[0]?.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR).toBeUndefined();
      expect(calls[0]?.env?.CLAUDE_CONFIG_DIR).toBeTruthy();
      expect(calls[0]?.env?.CLAUDE_CONFIG_DIR).not.toContain("other");
    } finally {
      if (oldStore === undefined) delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
      else process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = oldStore;
    }
  });

  test("outranks global settings.json routing for an isolated API-key run", async () => {
    // A globally active proxy/API profile leaves its own routing in
    // ~/.claude/settings.json, and Claude Code applies that env *over* the
    // spawned process env. Without a higher-precedence settings file the
    // session would silently answer from the other account's models.
    await addApiKeyProfile("other", {
      apiKey: "sk-ant-other",
      baseUrl: "http://127.0.0.1:64834",
      model: "gpt-6-astra",
      defaultOpusModel: "gpt-5.6-terra",
    });
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      baseUrl: "https://api.deepseek.com/anthropic",
      model: "deepseek-v4-pro",
      defaultHaikuModel: "deepseek-v4-flash",
    });
    await switchProfile("other");

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession("api", [], createSpawn(calls));

    const settingsFile = claudeProfileClaudeSettingsFile("api");
    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--settings",
      settingsFile,
    ]);

    const override = await readJson<{
      model?: string;
      env?: Record<string, string>;
    }>(settingsFile, {});
    expect(override.model).toBe("deepseek-v4-pro");
    expect(override.env?.ANTHROPIC_API_KEY).toBe("sk-ant-profile");
    expect(override.env?.ANTHROPIC_BASE_URL).toBe(
      "https://api.deepseek.com/anthropic",
    );
    expect(override.env?.ANTHROPIC_MODEL).toBe("deepseek-v4-pro");
    expect(override.env?.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe(
      "deepseek-v4-flash",
    );
    expect(override.env?.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe("claude-opus-5-6");
    // Other keys this profile does not own are blanked, not inherited.
    expect(override.env?.ANTHROPIC_DEFAULT_FABLE_MODEL).toBe("");
    expect(override.env?.CLAUDE_CODE_SUBAGENT_MODEL).toBe("");
    expect(override.env?.CLAUDE_CODE_SUBAGENT_MODEL_FORCE).toBe("");
    expect(override.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe("");

    // The globally active account is untouched by the isolated run.
    expect(await readState()).toEqual({ active: "other" });
    const globalSettings = await readJson<{ env?: Record<string, string> }>(
      SETTINGS_FILE(),
      {},
    );
    expect(globalSettings.env?.ANTHROPIC_API_KEY).toBe("sk-ant-other");

    const mode = (await stat(settingsFile)).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  test("Vercel preset reaches the Claude launch with isolated bearer auth", async () => {
    await createClaudeApiKeyAccount({ alias: "vercel", ...vercelTokenPassConfig("test-token", "zai/glm-5.3") });
    const calls: SpawnCall[] = [];
    await runAliasSession("vercel", [], createSpawn(calls));
    expect(calls[0]?.command).toBe("claude");
    expect(calls[0]?.env?.ANTHROPIC_API_KEY).toBe("");
    expect(calls[0]?.env?.ANTHROPIC_AUTH_TOKEN).toBe("test-token");
    expect(calls[0]?.env?.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY).toBe("1");
    const settings = JSON.parse(await readFile(claudeProfileClaudeSettingsFile("vercel"), "utf8"));
    expect(settings.env.ANTHROPIC_BASE_URL).toBe("https://ai-gateway.vercel.sh/claude-code");
    expect(settings.env.CLAUDE_CODE_SUBAGENT_MODEL).toBe("zai/glm-5.3");
    expect((await readState()).active).not.toBe("vercel");
  });

  test("API-key run keeps full Claude features and pre-approves only its own key in the private config", async () => {
    const apiKey = "sk-ant-api-key-0123456789abcdef";
    const suffix = apiKey.slice(-20);
    const globalData = {
      oauthAccount: {
        accountUuid: "acct-global",
        emailAddress: "global@example.com",
      },
      customApiKeyResponses: {
        approved: ["other-key-suffix-123"],
        rejected: [suffix],
      },
      hasCompletedOnboarding: true,
    };
    const hooks = {
      SessionStart: [{ hooks: [{ type: "command", command: "printf fixture-hook" }] }],
    };
    const globalSettings = { hooks, apiKeyHelper: "printf fixture-helper-key" };
    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeCredentials(
      {
        claudeAiOauth: {
          accessToken: "oauth-access",
          refreshToken: "oauth-refresh",
          expiresAt: Date.now() + 1000,
          scopes: [],
          subscriptionType: "max",
        },
      },
      CREDENTIALS_FILE(),
    );
    await addOAuthProfile("holden");
    await addApiKeyProfile("api", {
      apiKey,
      baseUrl: "https://proxy.example.com",
      model: "claude-opus-4-6",
    });
    await switchProfile("holden");
    await mkdir(dirname(CLAUDE_JSON()), { recursive: true });
    await writeFile(CLAUDE_JSON(), JSON.stringify(globalData));
    await mkdir(dirname(SETTINGS_FILE()), { recursive: true });
    await writeFile(SETTINGS_FILE(), JSON.stringify(globalSettings));
    await writeFile(join(dirname(SETTINGS_FILE()), "CLAUDE.md"), "fixture CLAUDE.md");
    const globalBefore = await readFile(CLAUDE_JSON(), "utf8");
    const settingsBefore = await readFile(SETTINGS_FILE(), "utf8");
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession("api", [], createSpawn(calls));

    expect(calls[0]?.args).not.toContain("--bare");
    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--settings",
      claudeProfileClaudeSettingsFile("api"),
    ]);
    const config = claudeProfileConfigDir("api");
    expect(calls[0]?.env?.CLAUDE_CONFIG_DIR).toBe(config);
    expect(calls[0]?.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR).toBeUndefined();
    const privateSettings = JSON.parse(await readFile(join(config, "settings.json"), "utf8"));
    expect(privateSettings.hooks).toEqual(hooks);
    expect(privateSettings.apiKeyHelper).toBeUndefined();
    expect(await readlink(join(config, "CLAUDE.md"))).toBe(
      join(dirname(SETTINGS_FILE()), "CLAUDE.md"),
    );
    expect(await readFile(SETTINGS_FILE(), "utf8")).toBe(settingsBefore);

    const privateFile = claudeProfileConfigJson("api");
    const privateJson = await readJson<{
      oauthAccount?: unknown;
      customApiKeyResponses?: { approved?: string[]; rejected?: string[] };
    }>(privateFile, {});
    expect(privateJson.oauthAccount).toBeUndefined();
    expect(privateJson.customApiKeyResponses).toEqual({
      approved: ["other-key-suffix-123", suffix],
      rejected: [],
    });
    expect(await readFile(privateFile, "utf8")).not.toContain(apiKey);
    expect(await readFile(CLAUDE_JSON(), "utf8")).toBe(globalBefore);
    expect(await readState()).toEqual({ active: "holden" });
  });

  test("API-key run clears inherited OAuth and cloud-provider auth without --bare", async () => {
    const inherited: Record<string, string> = {
      CLAUDE_CODE_OAUTH_TOKEN: "shell-oauth",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CODE_USE_VERTEX: "1",
      CLAUDE_CODE_USE_FOUNDRY: "1",
      ANTHROPIC_AUTH_TOKEN: "shell-token",
      ANTHROPIC_BASE_URL: "https://global.example.com",
    };
    const previous = Object.fromEntries(
      Object.keys(inherited).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, inherited);
    try {
      await addApiKeyProfile("api", {
        apiKey: "sk-ant-profile-1234567890",
        baseUrl: "https://proxy.example.com",
        model: "claude-opus-4-6",
      });
      await saveAliases({
        version: 1,
        aliases: [
          {
            alias: "api",
            target: { provider: "claude", profileName: "api" },
            createdAt: 1,
          },
        ],
      });

      const calls: SpawnCall[] = [];
      await runAliasSession("api", [], createSpawn(calls));

      expect(calls[0]?.args).not.toContain("--bare");
      for (const key of [
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
        "ANTHROPIC_AUTH_TOKEN",
      ]) {
        expect(calls[0]?.env?.[key]).toBeUndefined();
      }
      expect(calls[0]?.env?.ANTHROPIC_API_KEY).toBe("sk-ant-profile-1234567890");
      expect(calls[0]?.env?.ANTHROPIC_BASE_URL).toBe("https://proxy.example.com");
      expect(calls[0]?.env?.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");

      const settingsFile = claudeProfileClaudeSettingsFile("api");
      expect(calls[0]?.args).toContain(settingsFile);
      const settings = await readJson<{ env?: Record<string, string> }>(settingsFile, {});
      for (const key of [
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
      ]) {
        expect(settings.env?.[key]).toBe("");
      }
      expect(settings.env?.ANTHROPIC_API_KEY).toBe("sk-ant-profile-1234567890");
      expect(settings.env?.ANTHROPIC_BASE_URL).toBe("https://proxy.example.com");
      expect(settings.env?.ANTHROPIC_AUTH_TOKEN).toBe("");
      expect(settings.env?.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test("maps -model and saves it as the Claude account default", async () => {
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      model: "claude-opus-4-6",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "api",
      ["-model", "claude-sonnet-4-20250514", "--continue"],
      createSpawn(calls),
    );

    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--model",
      "claude-sonnet-4-20250514",
      ...apiSettingsArgs("api"),
      "--continue",
    ]);
    expect(calls[0]?.env?.ANTHROPIC_MODEL).toBe(
      "claude-sonnet-4-20250514",
    );
    expect(await getProfileData("api")).toEqual({
      type: "api-key",
      apiKey: "sk-ant-profile",
      model: "claude-sonnet-4-20250514",
    });
  });

  test("RelayRouter GLM selection persists with its window and cheap side-query model", async () => {
    await addApiKeyProfile("relayrouter", {
      apiKey: "fixture-relay-key",
      baseUrl: "https://api.relayrouter.ai",
      model: "gpt-6-astra",
    });
    await saveAliases({ version: 1, aliases: [{
      alias: "relayrouter", target: { provider: "claude", profileName: "relayrouter" }, createdAt: 1,
    }] });
    await writeFile(SETTINGS_FILE(), JSON.stringify({ env: {
      ANTHROPIC_MODEL: "gpt-6-astra", ANTHROPIC_SMALL_FAST_MODEL: "gpt-6-astra",
      CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "40",
    } }));

    const calls: SpawnCall[] = [];
    await runAliasSession("relayrouter", ["--model", "glm-5.3-flash", "--effort", "high"], createSpawn(calls));
    expect((await getProfileData("relayrouter") as { model: string }).model).toBe("glm-5.3-flash");
    expect(calls[0]?.args).toContain("glm-5.3-flash");
    await runAliasSession("relayrouter", [], createSpawn(calls));
    for (const call of calls) {
      expect(call.env?.ANTHROPIC_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(call.env?.ANTHROPIC_MODEL).toBe("glm-5.3-flash");
      expect(call.env?.ANTHROPIC_SMALL_FAST_MODEL).toBe("glm-5.3-flash");
      expect(call.env?.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBe("1000000");
      expect(call.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe("800000");
      expect(call.env?.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE).toBe("");
      expect(call.env?.CLAUDE_CODE_AUTO_MODE_SERVER).toBe("0");
      expect(call.env?.CLAUDE_CODE_AUTO_MODE_MODEL).toBe("glm-5.3-flash");
      await expect(fetch(`${call.env?.ANTHROPIC_BASE_URL}/v1/models`)).rejects.toThrow();
    }
    const settings = await readJson<{ model: string; env: Record<string, string> }>(claudeProfileClaudeSettingsFile("relayrouter"), { model: "", env: {} });
    expect(settings.model).toBe("glm-5.3-flash");
    for (const key of ["ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "CLAUDE_CODE_MAX_CONTEXT_TOKENS", "CLAUDE_CODE_AUTO_COMPACT_WINDOW", "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE", "CLAUDE_CODE_AUTO_MODE_SERVER", "CLAUDE_CODE_AUTO_MODE_MODEL"]) {
      expect(settings.env[key]).toBe(calls[1]?.env?.[key]);
    }

    await runAliasSession("relayrouter", ["--model", "gpt-6-astra"], createSpawn(calls));
    expect(calls[2]?.env?.ANTHROPIC_MODEL).toBe("gpt-6-astra");
    expect(calls[2]?.env?.ANTHROPIC_BASE_URL).toBe("https://api.relayrouter.ai");
    expect(calls[2]?.env?.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBeUndefined();
    expect(calls[2]?.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined();
  });

  test("expands a Claude --model shorthand into the canonical model id", async () => {
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      model: "claude-opus-4-6",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "api",
      ["--model", "5", "--continue"],
      createSpawn(calls),
    );

    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--model",
      "claude-opus-5",
      ...apiSettingsArgs("api"),
      "--continue",
    ]);
  });

  test("expands Codex sol and persists it for the next run", async () => {
    const accountKey = "user-1::acct-1";
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    });
    await saveRegistry(createRegistry(accountKey));
    await saveAccountAuth(accountKey, {
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: {
        id_token: makeJwt({ sub: "user-1" }),
        access_token: makeJwt({ sub: "user-1" }),
        refresh_token: "refresh-token",
        account_id: "acct-1",
      },
      last_refresh: "2026-04-28T00:00:00.000Z",
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "cx",
      ["--model", "sol", "--continue"],
      createSpawn(calls),
    );

    expect(calls[0]?.args).toEqual([
      "--approve-for-me",
      "--model",
      "gpt-6.2-sol",
      "--continue",
    ]);
    expect((await loadRegistry()).accounts[0]?.default_model).toBe("gpt-6.2-sol");

    await runAliasSession("cx", [], createSpawn(calls));
    expect(calls[1]?.args).toEqual([
      "--approve-for-me",
      "--model",
      "gpt-6.2-sol",
    ]);
    // A non-default account never rewrites the shared config.
    expect(await fileExists(CODEX_CONFIG_FILE())).toBe(false);
  });

  test("defaults Codex autoreview off and applies overrides only in the launched session", async () => {
    const accountKey = "user-1::acct-1";
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    });
    await saveRegistry(createRegistry(accountKey));
    await saveAccountAuth(accountKey, {
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: {
        id_token: makeJwt({ sub: "user-1" }),
        access_token: makeJwt({ sub: "user-1" }),
        refresh_token: "refresh-token",
        account_id: "acct-1",
      },
      last_refresh: "2026-04-28T00:00:00.000Z",
    });

    const envName = "CODEX_COMPLETION_REVIEW_DISABLED";
    const originalEnvValue = process.env[envName];
    process.env[envName] = "1";
    const calls: SpawnCall[] = [];

    try {
      await runAliasSession(
        "cx",
        ["--autoreview", "on", "--continue"],
        createSpawn(calls),
      );
      expect(process.env[envName]).toBe("1");

      delete process.env[envName];
      await runAliasSession(
        "cx",
        ["--autoreview", "off", "--continue"],
        createSpawn(calls),
      );
      expect(process.env[envName]).toBeUndefined();

      for (const inherited of [undefined, "0", "1"]) {
        if (inherited === undefined) delete process.env[envName];
        else process.env[envName] = inherited;
        await runAliasSession("cx", ["--continue"], createSpawn(calls));
        expect(calls.at(-1)?.env?.[envName]).toBe("1");
        expect(process.env[envName]).toBe(inherited);
      }

      expect(calls).toHaveLength(5);
      expect(calls[0]?.args).toEqual([
        "--approve-for-me",
        "--model",
        "gpt-5.4",
        "--continue",
      ]);
      expect(calls[0]?.env?.[envName]).toBe("0");
      expect(calls[1]?.env?.[envName]).toBe("1");
      expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Autoreview: off (default)"));
      expect(process.env[envName]).toBe("1");
    } finally {
      if (originalEnvValue === undefined) delete process.env[envName];
      else process.env[envName] = originalEnvValue;
    }
  });

  test("rejects autoreview for Claude before saving the model or switching", async () => {
    await addApiKeyProfile("current", {
      apiKey: "sk-test-current",
      model: "claude-sonnet-4-5",
    });
    await addApiKeyProfile("target", {
      apiKey: "sk-test-target",
      model: "claude-opus-4-6",
    });
    await switchProfile("current");
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "target",
          target: { provider: "claude", profileName: "target" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit");
    }) as typeof process.exit);

    await expect(
      runAliasSession(
        "target",
        ["--autoreview", "off", "--model", "5"],
        createSpawn(calls),
      ),
    ).rejects.toThrow("process.exit");

    expect((await getProfileData("target")).model).toBe(
      "claude-opus-4-6",
    );
    expect((await readState()).active).toBe("current");
    expect(calls).toHaveLength(0);
  });

  test("maps an effort tier after the Claude model to --effort", async () => {
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      model: "claude-opus-4-6",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "api",
      ["--model", "4.8", "max", "--continue"],
      createSpawn(calls),
    );

    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--model",
      "claude-opus-4-8",
      "--effort",
      "max",
      ...apiSettingsArgs("api"),
      "--continue",
    ]);
  });

  test("maps a bare Claude 5 model to opus with a quoted effort", async () => {
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      model: "claude-opus-4-6",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession("api", ["--model", "5 max"], createSpawn(calls));

    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--model",
      "claude-opus-5",
      "--effort",
      "max",
      ...apiSettingsArgs("api"),
    ]);
  });

  test("maps a bare fable alias to the latest Claude fable", async () => {
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      model: "claude-opus-4-6",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "api",
      ["--model", "fable", "max"],
      createSpawn(calls),
    );

    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--model",
      "claude-fable-5-2",
      "--effort",
      "max",
      ...apiSettingsArgs("api"),
    ]);
  });

  test("forwards a non-effort token following the model", async () => {
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      model: "claude-opus-4-6",
    });

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "api",
      ["--model", "4.8", "hello"],
      createSpawn(calls),
    );

    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      "--model",
      "claude-opus-4-8",
      ...apiSettingsArgs("api"),
      "hello",
    ]);
  });

  test("maps Codex model shorthand and effort tiers to launch arguments", async () => {
    const accountKey = "user-1::acct-1";
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    });
    await saveRegistry(createRegistry(accountKey));
    await saveAccountAuth(accountKey, {
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: {
        id_token: makeJwt({ sub: "user-1" }),
        access_token: makeJwt({ sub: "user-1" }),
        refresh_token: "refresh-token",
        account_id: "acct-1",
      },
      last_refresh: "2026-04-28T00:00:00.000Z",
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "cx",
      ["--model", "5.6", "max", "--continue"],
      createSpawn(calls),
    );
    await runAliasSession(
      "cx",
      ["--model", "5.6 ultra", "--resume"],
      createSpawn(calls),
    );
    await runAliasSession("cx", ["--model", "terra", "high"], createSpawn(calls));

    expect(calls.map((call) => call.args)).toEqual([
      [
        "--approve-for-me",
        "--model",
        "gpt-5.6-sol",
        "-c",
        "model_reasoning_effort=max",
        "--continue",
      ],
      [
        "--approve-for-me",
        "--model",
        "gpt-5.6-sol",
        "-c",
        "model_reasoning_effort=ultra",
        "--resume",
      ],
      ["--approve-for-me", "--model", "gpt-6.1-terra", "-c", "model_reasoning_effort=high"],
    ]);
    expect((await loadRegistry()).accounts[0]?.default_model).toBe("gpt-6.1-terra");
  });

  test("re-enables the attribution header for a one-shot Claude run", async () => {
    const oldHeader = process.env.CLAUDE_CODE_ATTRIBUTION_HEADER;
    process.env.CLAUDE_CODE_ATTRIBUTION_HEADER = "0";

    try {
      await addApiKeyProfile("api", {
        apiKey: "sk-ant-profile",
        model: "claude-opus-4-6",
      });

      await saveAliases({
        version: 1,
        aliases: [
          {
            alias: "api",
            target: { provider: "claude", profileName: "api" },
            createdAt: 1,
          },
        ],
      });

      const calls: SpawnCall[] = [];
      await runAliasSession(
        "api",
        ["--attribution-header", "true"],
        createSpawn(calls),
      );

      expect(calls[0]?.args).toEqual([
        "--permission-mode",
        "auto",
        ...apiSettingsArgs("api"),
      ]);
      expect(calls[0]?.env?.CLAUDE_CODE_ATTRIBUTION_HEADER).toBeUndefined();
    } finally {
      if (oldHeader === undefined) {
        delete process.env.CLAUDE_CODE_ATTRIBUTION_HEADER;
      } else {
        process.env.CLAUDE_CODE_ATTRIBUTION_HEADER = oldHeader;
      }
    }
  });

  test("runs Claude API key aliases without changing the active global Claude auth", async () => {
    const oauthCreds: CredentialsFile = {
      claudeAiOauth: {
        accessToken: "oauth-access",
        refreshToken: "oauth-refresh",
        expiresAt: Date.now() + 1000,
        scopes: [],
        subscriptionType: "max",
      },
    };

    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeCredentials(oauthCreds, CREDENTIALS_FILE());
    await addOAuthProfile("holden");
    await addApiKeyProfile("api", {
      apiKey: "sk-ant-profile",
      model: "claude-opus-4-6",
    });
    await switchProfile("holden");

    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "holden",
          target: { provider: "claude", profileName: "holden" },
          createdAt: 1,
        },
        {
          alias: "api",
          target: { provider: "claude", profileName: "api" },
          createdAt: 1,
        },
      ],
    });

    const calls: SpawnCall[] = [];
    await runAliasSession("api", ["--continue"], createSpawn(calls));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toEqual([
      "--permission-mode",
      "auto",
      ...apiSettingsArgs("api"),
      "--continue",
    ]);
    expect(calls[0]?.env?.ANTHROPIC_API_KEY).toBe("sk-ant-profile");
    expect(await readState()).toEqual({ active: "holden" });
    expect(
      await readJson<CredentialsFile | null>(CREDENTIALS_FILE(), null),
    ).toEqual(oauthCreds);
  });

  test("runs a non-default Codex account in a private CODEX_HOME without switching", async () => {
    const accountKey = "user-1::acct-1";
    const defaultKey = "user-2::acct-2";
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    });
    const registry = createRegistry(accountKey);
    registry.active_account_key = defaultKey;
    registry.accounts.push({
      ...registry.accounts[0]!,
      account_key: defaultKey,
      chatgpt_account_id: "acct-2",
      chatgpt_user_id: "user-2",
      email: "main@example.com",
      alias: "main",
    });
    await saveRegistry(registry);

    const auth = codexChatGptAuth("user-1", "acct-1");
    await saveAccountAuth(accountKey, auth);
    const defaultAuth = JSON.stringify(codexChatGptAuth("user-2", "acct-2"), null, 2);
    const defaultConfig = 'model = "gpt-default"\ncli_auth_credentials_store = "file"\n';
    await mkdir(join(CODEX_DIR(), "sessions"), { recursive: true });
    await writeFile(join(CODEX_DIR(), "sessions", "old.jsonl"), "{}\n");
    await writeFile(CODEX_AUTH_FILE(), defaultAuth);
    await writeFile(CODEX_CONFIG_FILE(), defaultConfig);
    // A run home from an older release still links the daemon dirs to ~/.codex.
    await mkdir(codexRunHome(accountKey), { recursive: true });
    for (const dir of ["app-server-daemon", "app-server-control"]) {
      await mkdir(join(CODEX_DIR(), dir), { recursive: true });
      await writeFile(join(CODEX_DIR(), dir, "daemon.pid"), "1\n");
      await symlink(join(CODEX_DIR(), dir), join(codexRunHome(accountKey), dir));
    }

    const calls: SpawnCall[] = [];
    const exitCode = await runAliasSession(
      "cx",
      ["--model", "gpt-5"],
      (command, args, options) => {
        calls.push({ command, args, stdio: options.stdio, env: options.env });
        const proc = new EventEmitter();
        queueMicrotask(async () => {
          // Codex created this only in the run home: a first-ever history file.
          await writeFile(join(codexRunHome(accountKey), "history.jsonl"), "{}\n");
          proc.emit("close", 0);
        });
        return proc as ChildProcess;
      },
    );

    expect(exitCode).toBe(0);
    const home = codexRunHome(accountKey);
    expect(calls[0]?.command).toBe("codex");
    expect(calls[0]?.args).toEqual(["--approve-for-me", "--model", "gpt-5"]);
    expect(calls[0]?.env?.CODEX_HOME).toBe(home);

    // The default account is untouched.
    expect((await loadRegistry()).active_account_key).toBe(defaultKey);
    expect(await readFile(CODEX_AUTH_FILE(), "utf-8")).toBe(defaultAuth);
    expect(await readFile(CODEX_CONFIG_FILE(), "utf-8")).toBe(defaultConfig);
    expect((await loadRegistry()).accounts[0]?.default_model).toBe("gpt-5");

    // Only the login is private; history and config are shared.
    expect(JSON.parse(await readFile(join(home, "auth.json"), "utf-8"))).toEqual(auth);
    expect(fileMode((await stat(join(home, "auth.json"))).mode)).toBe(0o600);
    expect(await readlink(join(home, "sessions"))).toBe(join(CODEX_DIR(), "sessions"));
    expect(await readlink(join(home, "config.toml"))).toBe(CODEX_CONFIG_FILE());
    expect(await fileExists(join(home, "accounts"))).toBe(false);
    expect(await readFile(join(CODEX_DIR(), "history.jsonl"), "utf-8")).toBe("{}\n");
    expect((await lstat(join(home, "history.jsonl"))).isSymbolicLink()).toBe(true);
    // The app-server daemon dirs are private: Codex refuses a symlink there.
    for (const dir of ["app-server-daemon", "app-server-control"]) {
      const entry = await lstat(join(home, dir));
      expect(entry.isSymbolicLink()).toBe(false);
      expect(entry.isDirectory()).toBe(true);
      expect(await readFile(join(CODEX_DIR(), dir, "daemon.pid"), "utf-8")).toBe("1\n");
    }

    // Purging the account removes its run home, never the shared entries.
    await purgeAccount("cx");
    expect(await fileExists(home)).toBe(false);
    expect(await readFile(join(CODEX_DIR(), "sessions", "old.jsonl"), "utf-8")).toBe("{}\n");
    expect(await fileExists(join(CODEX_DIR(), "history.jsonl"))).toBe(true);
  });

  test("runs the default Codex account on the managed ~/.codex, not an inherited CODEX_HOME, and saves its token rotation", async () => {
    const accountKey = "user-1::acct-1";
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    });
    const registry = createRegistry(accountKey);
    registry.active_account_key = accountKey;
    await saveRegistry(registry);
    const oldAuth = codexChatGptAuth("user-1", "acct-1");
    const refreshedAuth: CodexAuthFile = {
      ...oldAuth,
      tokens: { ...oldAuth.tokens, refresh_token: "refresh-new" },
      last_refresh: "2026-08-02T00:00:00.000Z",
    };
    await saveAccountAuth(accountKey, oldAuth);
    await writeFile(CODEX_AUTH_FILE(), JSON.stringify(oldAuth, null, 2));

    const calls: SpawnCall[] = [];
    // Launched from inside another alias's --run, which exports its own home.
    const inherited = process.env.CODEX_HOME;
    process.env.CODEX_HOME = codexRunHome("user-2::acct-2");
    let exitCode: number;
    try {
      exitCode = await runAliasSession("cx", [], (command, args, options) => {
        calls.push({ command, args, stdio: options.stdio, env: options.env });
        const proc = new EventEmitter();
        queueMicrotask(async () => {
          await writeFile(CODEX_AUTH_FILE(), JSON.stringify(refreshedAuth, null, 2));
          proc.emit("close", 0);
        });
        return proc as ChildProcess;
      });
    } finally {
      if (inherited === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = inherited;
    }

    expect(exitCode).toBe(0);
    expect(calls[0]?.args).toEqual(["--approve-for-me"]);
    expect(calls[0]?.env?.CODEX_COMPLETION_REVIEW_DISABLED).toBe("1");
    expect(calls[0]?.env?.CODEX_HOME).toBe(CODEX_DIR());
    expect(await fileExists(codexRunHome(accountKey))).toBe(false);
    expect(await readAccountAuth(accountKey)).toEqual(refreshedAuth);
  });

  test.each(["private ChatGPT", "default ChatGPT", "relay"] as const)(
    "%s run resumes managed sessions with the selected provider before launching",
    async (mode) => {
      const officialKey = "user-1::acct-1";
      const relayKey = "apikey::relay";
      const registry = createRegistry(officialKey);
      registry.accounts.push({
        ...registry.accounts[0]!,
        account_key: relayKey,
        alias: "relay",
        auth_mode: "apikey",
        api_provider: {
          type: "custom",
          name: "hybaliez",
          base_url: "https://relay.example.com/v1",
          model: "gpt-5.4",
          env_key: "OPENAI_API_KEY",
        },
      });
      registry.active_account_key = mode === "private ChatGPT" ? relayKey : officialKey;
      const targetKey = mode === "relay" ? relayKey : officialKey;
      const targetProvider = mode === "relay" ? "hybaliez" : "openai";
      const previousProvider = mode === "relay" ? "openai" : "hybaliez";
      await saveAliases({
        version: 1,
        aliases: [{ alias: "cx", target: { provider: "codex", accountKey: targetKey }, createdAt: 1 }],
      });
      await saveRegistry(registry);
      const officialAuth = codexChatGptAuth("user-1", "acct-1");
      const relayAuth: CodexAuthFile = { auth_mode: "apikey", OPENAI_API_KEY: "synthetic-relay-key" };
      await saveAccountAuth(officialKey, officialAuth);
      await saveAccountAuth(relayKey, relayAuth);
      const globalAuth = JSON.stringify(mode === "private ChatGPT" ? relayAuth : officialAuth);
      const globalConfig = mode === "private ChatGPT"
        ? 'model_provider = "hybaliez"\nmodel = "gpt-5.4"\n[model_providers.hybaliez]\nname = "hybaliez"\nbase_url = "https://relay.example.com/v1"\nexperimental_bearer_token = "synthetic-relay-key"\n'
        : 'model = "gpt-6.1-sol"\ncli_auth_credentials_store = "file"\n';
      await writeFile(CODEX_AUTH_FILE(), globalAuth);
      await writeFile(CODEX_CONFIG_FILE(), globalConfig);
      const history = '{"type":"event_msg","payload":{"type":"user_message","message":"Keep the saved conversation"}}\n';
      const rollouts = [
        ["sessions/old.jsonl", "old", previousProvider],
        ["archived_sessions/old.jsonl", "old-archived", previousProvider],
        ["sessions/local.jsonl", "local", "ollama"],
      ];
      for (const [path, id, provider] of rollouts) {
        await mkdir(dirname(join(CODEX_DIR(), path)), { recursive: true });
        await writeFile(join(CODEX_DIR(), path), `${JSON.stringify({ type: "session_meta", payload: { id, model_provider: provider } })}\n${history}`);
      }
      // A first line never grows (Codex addresses history by byte offset):
      // "openai" -> "hybaliez" has no room, so the relay run leaves those
      // sessions and their thread rows on their original provider.
      const expectedProvider = mode === "relay" ? previousProvider : targetProvider;
      const db = new Database(join(CODEX_DIR(), "state_5.sqlite"));
      db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, model_provider TEXT NOT NULL)");
      db.prepare("INSERT INTO threads VALUES (?, ?)").run("old", previousProvider);
      db.prepare("INSERT INTO threads VALUES (?, ?)").run("local", "ollama");
      db.close();

      const calls: SpawnCall[] = [];
      const exitCode = await runAliasSession("cx", ["resume", "thread-45x"], (command, args, options) => {
        const resumed = new Database(join(CODEX_DIR(), "state_5.sqlite"), { readonly: true });
        try {
          expect(resumed.prepare("SELECT model_provider FROM threads WHERE id = 'old'").get()).toEqual({ model_provider: expectedProvider });
          expect(resumed.prepare("SELECT model_provider FROM threads WHERE id = 'local'").get()).toEqual({ model_provider: "ollama" });
        } finally {
          resumed.close();
        }
        return createSpawn(calls)(command, args, options);
      });

      expect(exitCode).toBe(0);
      expect(calls[0]?.args.slice(-2)).toEqual(["resume", "thread-45x"]);
      for (const [path, , provider] of rollouts) {
        const content = await readFile(join(CODEX_DIR(), path), "utf-8");
        const [first, ...rest] = content.split("\n");
        expect(JSON.parse(first).payload.model_provider).toBe(provider === "ollama" ? provider : expectedProvider);
        expect(rest.join("\n")).toBe(history);
      }
      expect(await readFile(CODEX_AUTH_FILE(), "utf-8")).toBe(globalAuth);
      expect(await readFile(CODEX_CONFIG_FILE(), "utf-8")).toBe(globalConfig);
      expect((await loadRegistry()).active_account_key).toBe(registry.active_account_key);
    },
  );

  test("shares the sessions a Codex run created once it exits", async () => {
    const officialKey = "user-1::acct-1";
    const otherKey = "user-2::acct-2";
    const registry = createRegistry(officialKey);
    registry.accounts.push({
      ...registry.accounts[0]!,
      account_key: otherKey,
      chatgpt_user_id: "user-2",
      chatgpt_account_id: "acct-2",
      alias: "other",
    });
    registry.active_account_key = otherKey;
    await saveAliases({
      version: 1,
      aliases: [{ alias: "cx", target: { provider: "codex", accountKey: officialKey }, createdAt: 1 }],
    });
    await saveRegistry(registry);
    await saveAccountAuth(officialKey, codexChatGptAuth("user-1", "acct-1"));
    await saveAccountAuth(otherKey, codexChatGptAuth("user-2", "acct-2"));
    await writeFile(CODEX_AUTH_FILE(), JSON.stringify(codexChatGptAuth("user-2", "acct-2")));
    const id = "01a1de15-6114-7540-9e96-8b4ddbf1b133";
    const rollout = join(CODEX_DIR(), "sessions", "2026", "11", "15", `rollout-2026-11-15T16-21-45-${id}.jsonl`);
    const meta = JSON.stringify({
      type: "session_meta",
      payload: { account_scoped: true, creator_user_id: "user-1", creator_account_id: "acct-1", id, model_provider: "openai" },
    });
    const body = '{"type":"event_msg","payload":{"type":"user_message","message":"new run"}}\n';

    const exitCode = await runAliasSession("cx", [], (command, args, options) => {
      // Codex 0.169 writes the new session scoped to the run's login.
      mkdirSync(dirname(rollout), { recursive: true });
      writeFileSync(rollout, `${meta}\n${body}`);
      return createSpawn([])(command, args, options);
    });

    expect(exitCode).toBe(0);
    const [first, ...rest] = (await readFile(rollout, "utf-8")).split("\n");
    expect(Buffer.byteLength(first!)).toBe(Buffer.byteLength(meta));
    expect(JSON.parse(first!).payload).toEqual({ creator_user_id: "user-1", creator_account_id: "acct-1", id, model_provider: "openai" });
    expect(rest.join("\n")).toBe(body);
    expect((await loadRegistry()).active_account_key).toBe(otherKey);
  });

  test("saves Codex token rotation from a private run home", async () => {
    const accountKey = "user-1::acct-1";
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    });
    await saveRegistry(createRegistry(accountKey));
    const oldAuth = codexChatGptAuth("user-1", "acct-1");
    const refreshedAuth: CodexAuthFile = {
      ...oldAuth,
      tokens: {
        ...oldAuth.tokens,
        access_token: "access-new",
        refresh_token: "refresh-new",
      },
      last_refresh: "2026-08-02T00:00:00.000Z",
    };
    await saveAccountAuth(accountKey, oldAuth);

    const exitCode = await runAliasSession("cx", [], () => {
      const proc = new EventEmitter();
      queueMicrotask(async () => {
        await writeFile(
          join(codexRunHome(accountKey), "auth.json"),
          JSON.stringify(refreshedAuth, null, 2),
        );
        proc.emit("close", 0);
      });
      return proc as ChildProcess;
    });

    expect(exitCode).toBe(0);
    expect(await readAccountAuth(accountKey)).toEqual(refreshedAuth);
    expect(await fileExists(CODEX_AUTH_FILE())).toBe(false);
  });

  test.each([["6.1", "gpt-6.1-sol"], ["6", "gpt-6-sol"], ["gpt-5-mini", "gpt-5-mini"]])("maps -model %s to %s in spawned Codex arguments and saved default", async (input, expected) => {
    const accountKey = "user-1::acct-1";
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    });
    await saveRegistry(createRegistry(accountKey));
    await saveAccountAuth(accountKey, {
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: {
        id_token: makeJwt({ sub: "user-1" }),
        access_token: makeJwt({ sub: "user-1" }),
        refresh_token: "refresh-token",
        account_id: "acct-1",
      },
      last_refresh: "2026-04-28T00:00:00.000Z",
    });

    const calls: SpawnCall[] = [];
    await runAliasSession(
      "cx",
      ["-model", input, "--continue"],
      createSpawn(calls),
    );

    expect(calls[0]?.args).toEqual([
      "--approve-for-me",
      "--model",
      expected,
      "--continue",
    ]);

    expect((await loadRegistry()).accounts[0]?.default_model).toBe(
      expected,
    );
  });

  test("routes an api key alias through its relay in a private config", async () => {
    const accountKey = "apikey::custom";
    const aliases: AliasRegistry = {
      version: 1,
      aliases: [
        {
          alias: "custom-cx",
          target: { provider: "codex", accountKey },
          createdAt: 1,
        },
      ],
    };
    await saveAliases(aliases);
    await saveRegistry({
      schema_version: 3,
      active_account_key: null,
      active_account_activated_at_ms: null,
      auto_switch: {
        enabled: false,
        threshold_5h_percent: 10,
        threshold_weekly_percent: 5,
      },
      api: { usage: true, account: true },
      accounts: [
        {
          account_key: accountKey,
          chatgpt_account_id: "",
          chatgpt_user_id: "",
          email: "",
          alias: "custom-cx",
          account_name: null,
          plan: null,
          auth_mode: "apikey",
          api_provider: {
            type: "custom",
            name: "admin",
            base_url: "https://newapi.hybaliez.com/v1",
            model: "gpt-5.4",
            env_key: "OPENAI_API_KEY",
          },
          created_at: 1,
          last_used_at: null,
          last_usage: null,
          last_usage_at: null,
          last_local_rollout: null,
        },
      ],
    });
    await saveAccountAuth(accountKey, {
      auth_mode: "apikey",
      OPENAI_API_KEY: "sk-test",
      tokens: {
        id_token: "",
        access_token: "",
        refresh_token: "",
        account_id: "",
      },
      last_refresh: "2026-04-28T00:00:00.000Z",
    });

    const sharedConfig = 'model = "gpt-default"\napproval_policy = "never"\n';
    await mkdir(CODEX_DIR(), { recursive: true });
    await writeFile(CODEX_CONFIG_FILE(), sharedConfig);

    const calls: SpawnCall[] = [];
    const exitCode = await runAliasSession("custom-cx", [], createSpawn(calls));

    expect(exitCode).toBe(0);
    expect(calls[0]?.command).toBe("codex");
    expect(calls[0]?.args).toEqual(["--approve-for-me", "--model", "gpt-5.4"]);
    expect(calls[0]?.env?.OPENAI_API_KEY).toBe("sk-test");
    expect(calls[0]?.env?.CODEX_HOME).toBe(codexRunHome(accountKey));
    expect(await readFile(CODEX_CONFIG_FILE(), "utf-8")).toBe(sharedConfig);

    // The relay routing lives only in the run home's private config.
    const configPath = join(codexRunHome(accountKey), "config.toml");
    expect((await lstat(configPath)).isSymbolicLink()).toBe(false);
    expect(fileMode((await stat(configPath)).mode)).toBe(0o600);
    const config = await readFile(configPath, "utf-8");
    expect(config).toContain('model = "gpt-default"');
    expect(config).toContain('approval_policy = "never"');
    expect(config).toContain('model_provider = "admin"');
    expect(config).toContain("[model_providers.admin]");
    expect(config).toContain('base_url = "https://newapi.hybaliez.com/v1"');
    expect(config).toContain('experimental_bearer_token = "sk-test"');
  });
});
