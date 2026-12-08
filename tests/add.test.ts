import {
  afterEach,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import * as childProcess from "child_process";
import { EventEmitter } from "events";
import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";
import * as prompts from "@inquirer/prompts";
import * as cliproxy from "../src/commands/cliproxy";

type SpawnHandler = (
  command: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv },
) => number | void | Promise<number | void>;

type SpawnSyncResult = {
  status: number | null;
  error?: Error;
  stdout?: string | Buffer;
  stderr?: string | Buffer;
};

type SpawnSyncHandler = (
  command: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv },
) => SpawnSyncResult;

let spawnHandler: SpawnHandler = async () => 0;
let spawnSyncHandler: SpawnSyncHandler = () => ({
  status: 0,
  stdout: "",
  stderr: "",
});
let selectHandler = async () => "codex-chatgpt";
let confirmHandler = async () => true;
let passwordHandler = async () => "unused";
let inputHandler = async () => "unused";
let add: typeof import("../src/commands/add").add;
const { loadAliases } = await import("../src/alias/store");
const {
  CODEX_CONFIG_FILE,
  OPENCODE_GLOBAL_AUTH_FILE,
  SETTINGS_FILE,
  openCodeProfileAuthFile,
} = await import(
  "../src/lib/paths"
);
const { readActiveAuth, readAccountAuth } = await import(
  "../src/providers/codex/auth"
);
const { loadRegistry } = await import("../src/providers/codex/registry");
const { makeJwt, resetTestHome, createNativeOpenCodeCredentialDatabase } =
  await import("./helpers");
import type { CodexAuthFile } from "../src/types";

const originalFetch = globalThis.fetch;
const { RELAYS_FILE } = await import("../src/lib/paths");

describe("add", () => {
  afterEach(() => {
    childProcess.spawn.mockRestore?.();
    childProcess.spawnSync.mockRestore?.();
    prompts.select.mockRestore?.();
    prompts.confirm.mockRestore?.();
    prompts.password.mockRestore?.();
    prompts.input.mockRestore?.();
    cliproxy.createCLIProxyClaudeAlias.mockRestore?.();
    globalThis.fetch = originalFetch;
  });

  beforeEach(async () => {
    await resetTestHome();
    process.env.CLAUDEX_FORCE_FILE_CREDENTIALS = "1";
    // Relay detection probes /api/status on api-key base URLs; never let
    // tests reach the network.
    globalThis.fetch = (async () =>
      new Response("not found", { status: 404 })) as typeof fetch;
    spawnHandler = async () => 0;
    spawnSyncHandler = () => ({
      status: 0,
      stdout: "",
      stderr: "",
    });
    selectHandler = async () => "codex-chatgpt";
    confirmHandler = async () => true;
    passwordHandler = async () => "unused";
    inputHandler = async () => "unused";

    spyOn(prompts, "select").mockImplementation(() => selectHandler());
    spyOn(prompts, "confirm").mockImplementation(() => confirmHandler());
    spyOn(prompts, "password").mockImplementation(() => passwordHandler());
    spyOn(prompts, "input").mockImplementation(() => inputHandler());

    spyOn(childProcess, "spawn").mockImplementation((command, args, options) => {
      const proc = new EventEmitter() as EventEmitter & {
        on(event: string, listener: (...value: unknown[]) => void): unknown;
      };

      queueMicrotask(async () => {
        try {
          const code = (await spawnHandler(
            String(command),
            (args ?? []).map((value) => String(value)),
            (options ?? {}) as { env?: NodeJS.ProcessEnv },
          )) ?? 0;
          proc.emit("close", code);
        } catch (err) {
          proc.emit("error", err);
        }
      });

      return proc as ReturnType<typeof childProcess.spawn>;
    });

    spyOn(childProcess, "spawnSync").mockImplementation((command, args, options) =>
      spawnSyncHandler(
        String(command),
        (args ?? []).map((value) => String(value)),
        (options ?? {}) as { env?: NodeJS.ProcessEnv },
      ) as ReturnType<typeof childProcess.spawnSync>,
    );

    ({ add } = await import("../src/commands/add"));
  });

  test("claude oauth add inside a --run session logs into the global store, not the session's", async () => {
    const { CREDENTIALS_FILE } = await import("../src/lib/paths");
    const sessionEnv = {
      CLAUDE_SECURESTORAGE_CONFIG_DIR: "/tmp/claude-profiles/other",
      CLAUDE_CONFIG_DIR: "/tmp/claude-profiles/other/config",
      CLAUDE_CODE_OAUTH_TOKEN: "session-token",
      ANTHROPIC_AUTH_TOKEN: "session-auth",
    };
    const saved = Object.fromEntries(
      Object.keys(sessionEnv).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, sessionEnv);

    const claudeEnvs: NodeJS.ProcessEnv[] = [];
    const claudeCalls: string[] = [];
    let confirmAsked = false;
    confirmHandler = async () => {
      confirmAsked = true;
      return true;
    };
    selectHandler = async () => "claude-oauth";
    inputHandler = async () => "";
    spawnSyncHandler = (command, args, options) => {
      if (command === "claude") {
        claudeEnvs.push(options.env ?? process.env);
        // A token from settings.json env makes status report a login even
        // though the global credential store is empty.
        if (args.join(" ") === "auth logout") claudeCalls.push("logout");
        return {
          status: 0,
          stdout: JSON.stringify({ loggedIn: true, authMethod: "oauth_token" }),
          stderr: "",
        };
      }
      return { status: 0, stdout: "", stderr: "" };
    };
    spawnHandler = async (command, args, options) => {
      if (command === "claude" && args.join(" ") === "auth login") {
        claudeCalls.push("login");
        claudeEnvs.push(options.env ?? process.env);
        // A child that honored the session env would write elsewhere.
        if (options.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR) return 0;
        await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
        await writeFile(
          CREDENTIALS_FILE(),
          JSON.stringify({
            claudeAiOauth: {
              accessToken: "a",
              refreshToken: "r",
              expiresAt: Date.now() + 3_600_000,
              scopes: [],
              subscriptionType: "team",
            },
          }),
        );
      }
      return 0;
    };

    try {
      await add("team-new");
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }

    // No stored credential: nothing to import or log out of, straight to login.
    expect(confirmAsked).toBe(false);
    expect(claudeCalls).toEqual(["login"]);
    expect(claudeEnvs.length).toBeGreaterThanOrEqual(1);
    for (const env of claudeEnvs) {
      for (const key of Object.keys(sessionEnv)) {
        expect(env[key]).toBeUndefined();
      }
    }
    const store = await loadAliases();
    expect(store.aliases.some((entry) => entry.alias === "team-new")).toBe(true);
  });

  test("claude oauth add declining the stored session clears it locally without revoking", async () => {
    const { CREDENTIALS_FILE } = await import("../src/lib/paths");
    const writeCreds = async (sub: string) => {
      await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
      await writeFile(
        CREDENTIALS_FILE(),
        JSON.stringify({
          claudeAiOauth: {
            accessToken: `a-${sub}`,
            refreshToken: `r-${sub}`,
            expiresAt: Date.now() + 3_600_000,
            scopes: [],
            subscriptionType: sub,
          },
        }),
      );
    };
    await writeCreds("max");

    const old = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = "/tmp/claude-profiles/other";
    const calls: Array<{ cmd: string; store?: string }> = [];
    selectHandler = async () => "claude-oauth";
    confirmHandler = async () => false;
    inputHandler = async () => "";
    spawnSyncHandler = (command, args, options) => {
      if (command === "claude") {
        calls.push({ cmd: args.join(" "), store: options.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR });
        if (args.join(" ") === "auth status") {
          return { status: 0, stdout: JSON.stringify({ loggedIn: true, subscriptionType: "max" }), stderr: "" };
        }
      }
      return { status: 0, stdout: "", stderr: "" };
    };
    spawnHandler = async (command, args, options) => {
      if (command === "claude") {
        calls.push({ cmd: args.join(" "), store: options.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR });
        if (args.join(" ") === "auth login") {
          // Login must start from an empty global store, or the CLI may treat
          // it as a re-login and revoke the stored grant.
          globalAtLogin = await readFile(CREDENTIALS_FILE(), "utf-8").catch(() => null);
          await writeCreds("team");
        }
      }
      return 0;
    };
    let globalAtLogin: string | null = "unset";

    try {
      await add("team-new");
    } finally {
      if (old === undefined) delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
      else process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = old;
    }

    // `claude auth logout` revokes the grant server-side; it must never run.
    expect(calls.map((c) => c.cmd)).not.toContain("auth logout");
    expect(calls.map((c) => c.cmd)).toContain("auth login");
    expect(globalAtLogin).toBeNull();
    for (const call of calls) expect(call.store).toBeUndefined();
  });

  test("claude oauth add keeps the globally active alias alive and saves its rotated token", async () => {
    const { CREDENTIALS_FILE, claudeProfileCredentials } = await import("../src/lib/paths");
    const { addOAuthProfile } = await import("../src/providers/claude/profiles");
    const { writeOAuthAccount } = await import("../src/providers/claude/account");
    const { addAlias } = await import("../src/alias/store");
    const creds = (tag: string, sub: string, expiresAt: number) =>
      JSON.stringify({
        claudeAiOauth: {
          accessToken: `a-${tag}`,
          refreshToken: `r-${tag}`,
          expiresAt,
          scopes: [],
          subscriptionType: sub,
        },
      });

    // hmanka is the global default; the live store has since rotated its token.
    await mkdir(dirname(CREDENTIALS_FILE()), { recursive: true });
    await writeFile(CREDENTIALS_FILE(), creds("hmanka-1", "team", Date.now() + 1_000));
    await writeOAuthAccount({ accountUuid: "acct-hmanka", organizationUuid: "org-h", emailAddress: "h@example.com" } as never);
    await addOAuthProfile("hmanka", CREDENTIALS_FILE());
    await addAlias("hmanka", { provider: "claude", profileName: "hmanka" });
    await writeFile(CREDENTIALS_FILE(), creds("hmanka-2", "team", Date.now() + 3_600_000));

    const cmds: string[] = [];
    let confirmAsked = false;
    selectHandler = async () => "claude-oauth";
    confirmHandler = async () => {
      confirmAsked = true;
      return true;
    };
    inputHandler = async () => "";
    spawnSyncHandler = (command, args) => {
      if (command === "claude") cmds.push(args.join(" "));
      return { status: 0, stdout: "", stderr: "" };
    };
    spawnHandler = async (command, args) => {
      if (command !== "claude") return 0;
      cmds.push(args.join(" "));
      if (args.join(" ") === "auth login") {
        await writeFile(CREDENTIALS_FILE(), creds("new", "team", Date.now() + 3_600_000));
        await writeOAuthAccount({ accountUuid: "acct-new", organizationUuid: "org-n", emailAddress: "n@example.com" } as never);
      }
      return 0;
    };

    await add("team-new");

    expect(cmds).not.toContain("auth logout");
    expect(cmds).toContain("auth login");
    // Already saved as hmanka: never offered for import into a second alias.
    expect(confirmAsked).toBe(false);
    const hmanka = JSON.parse(await readFile(claudeProfileCredentials("hmanka"), "utf-8"));
    expect(hmanka.claudeAiOauth.refreshToken).toBe("r-hmanka-2");
    const fresh = JSON.parse(await readFile(claudeProfileCredentials("team-new"), "utf-8"));
    expect(fresh.claudeAiOauth.refreshToken).toBe("r-new");
  });

  test("adds a codex chatgpt account through isolated browser auth", async () => {
    const authData: CodexAuthFile = {
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: {
        id_token: makeJwt({
          email: "dev@example.com",
          "https://api.openai.com/auth": {
            user_id: "user-9",
            account_id: "acct-9",
            plan_type: "team",
          },
        }),
        access_token: makeJwt({ sub: "user-9" }),
        refresh_token: "refresh-9",
        account_id: "acct-9",
      },
      last_refresh: "2026-04-20T00:00:00.000Z",
    };

    inputHandler = async () => "gpt-5.4";
    spawnSyncHandler = (command, args) => {
      if (command === "codex" && args[0] === "--version") {
        return {
          status: 0,
          stdout: "codex-cli 0.121.0",
          stderr: "",
        };
      }

      return {
        status: 1,
        stdout: "",
        stderr: "unexpected spawnSync call",
      };
    };

    spawnHandler = async (command, args, options) => {
      expect(command).toBe("codex");
      expect(args).toEqual([
        "login",
        "-c",
        'cli_auth_credentials_store="file"',
      ]);
      const isolatedHome = options.env?.CODEX_HOME;
      expect(isolatedHome).toBeTruthy();
      await writeFile(
        join(isolatedHome!, "auth.json"),
        JSON.stringify(authData, null, 2),
      );
    };

    const logSpy = spyOn(console, "log").mockImplementation(() => {});

    await add("work-codex");

    const aliases = await loadAliases();
    expect(aliases.aliases).toEqual([
      {
        alias: "work-codex",
        target: {
          provider: "codex",
          accountKey: "user-9::acct-9",
        },
        createdAt: expect.any(Number),
      },
    ]);

    // `add` saves the account; only `use` makes it the default (AGENTS.md).
    expect((await loadRegistry()).active_account_key).toBeNull();
    expect(await readActiveAuth()).toBeNull();
    await (await import("../src/commands/use")).use("work-codex");

    const registry = await loadRegistry();
    expect(registry.active_account_key).toBe("user-9::acct-9");
    expect(registry.accounts).toHaveLength(1);
    expect(registry.accounts[0]?.email).toBe("dev@example.com");
    expect(registry.accounts[0]?.plan).toBe("team");
    expect(registry.accounts[0]?.auth_mode).toBe("chatgpt");
    expect(registry.accounts[0]?.default_model).toBe("gpt-5.4");

    expect(await readActiveAuth()).toEqual(authData);
    expect(await readAccountAuth("user-9::acct-9")).toEqual(authData);
    const config = await readFile(CODEX_CONFIG_FILE(), "utf-8");
    expect(config).toContain('model = "gpt-5.4"');
    expect(config).not.toContain("model_provider =");
    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("work-codex created");

    logSpy.mockRestore();
  });

  test("adds a codex api key with a custom provider config", async () => {
    const promptOrder: string[] = [];
    const selectValues = ["codex-apikey", "custom"];
    const inputValues = [
      "admin",
      "https://newapi.hybaliez.com/v1",
      "gpt-5.4",
      "OPENAI_API_KEY",
    ];
    selectHandler = async () => {
      promptOrder.push("select");
      return selectValues.shift() ?? "custom";
    };
    inputHandler = async () => {
      promptOrder.push("input");
      return inputValues.shift() ?? "";
    };
    passwordHandler = async () => {
      promptOrder.push("password");
      return "sk-test-123456789";
    };

    const logSpy = spyOn(console, "log").mockImplementation(() => {});

    await add("custom-codex");

    const aliases = await loadAliases();
    expect(aliases.aliases).toHaveLength(1);
    expect(aliases.aliases[0]?.alias).toBe("custom-codex");

    const registry = await loadRegistry();
    const account = registry.accounts[0];
    expect(account?.auth_mode).toBe("apikey");
    expect(account?.default_model).toBe("gpt-5.4");
    expect(promptOrder).toEqual([
      "select",
      "select",
      "input",
      "input",
      "input",
      "input",
      "password",
    ]);
    expect(account?.api_provider).toEqual({
      type: "custom",
      name: "admin",
      base_url: "https://newapi.hybaliez.com/v1",
      model: "gpt-5.4",
      env_key: "OPENAI_API_KEY",
    });

    expect(await readActiveAuth()).toBeNull();
    await (await import("../src/commands/use")).use("custom-codex");
    const config = await readFile(CODEX_CONFIG_FILE(), "utf-8");
    expect(config).toContain('model_provider = "admin"');
    expect(config).toContain('model = "gpt-5.4"');
    expect(config).toContain("[model_providers.admin]");
    expect(config).toContain('base_url = "https://newapi.hybaliez.com/v1"');
    expect(config).toContain('experimental_bearer_token = "sk-test-123456789"');
    expect(config).not.toContain('env_key = "OPENAI_API_KEY"');
    expect(config).toContain("requires_openai_auth = false");
    expect(config).toContain('cli_auth_credentials_store = "file"');
    expect(await readActiveAuth()).toEqual({
      auth_mode: "apikey",
      OPENAI_API_KEY: "sk-test-123456789",
    });

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("custom-codex created");

    logSpy.mockRestore();
  });

  test("adds a claude api key with model mapping config", async () => {
    const promptOrder: string[] = [];
    const selectValues = ["claude-apikey"];
    const inputValues = [
      "https://claude-proxy.example.com",
      "sonnet",
      "claude-sonnet-4-20250514",
      "claude-opus-4-20250514",
      "claude-3-5-haiku-20241022",
    ];
    const passwordValues = ["sk-ant-test-123456789", "proxy-token-1"];

    selectHandler = async () => {
      promptOrder.push("select");
      return selectValues.shift() ?? "claude-apikey";
    };
    inputHandler = async () => {
      promptOrder.push("input");
      return inputValues.shift() ?? "";
    };
    passwordHandler = async () => {
      promptOrder.push("password");
      return passwordValues.shift() ?? "";
    };

    const logSpy = spyOn(console, "log").mockImplementation(() => {});

    await add("custom-claude");

    const aliases = await loadAliases();
    expect(aliases.aliases).toEqual([
      {
        alias: "custom-claude",
        target: {
          provider: "claude",
          profileName: "custom-claude",
        },
        createdAt: expect.any(Number),
      },
    ]);
    expect(promptOrder).toEqual([
      "select",
      "password",
      "input",
      "password",
      "input",
      "input",
      "input",
      "input",
    ]);

    const settings = JSON.parse(await readFile(SETTINGS_FILE(), "utf-8"));
    expect(settings).toEqual({
      model: "sonnet",
      env: {
        ANTHROPIC_API_KEY: "sk-ant-test-123456789",
        ANTHROPIC_BASE_URL: "https://claude-proxy.example.com",
        ANTHROPIC_AUTH_TOKEN: "proxy-token-1",
        ANTHROPIC_MODEL: "sonnet",
        ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-4-20250514",
        ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-4-20250514",
        ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-3-5-haiku-20241022",
      },
    });

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("custom-claude created");

    logSpy.mockRestore();
  });

  test("imports the current OpenCode Go credential into a private TUI profile", async () => {
    selectHandler = async () => "opencode-go";
    spawnSyncHandler = (command, args) => {
      expect(command).toBe("opencode");
      expect(args).toEqual(["--version"]);
      return { status: 0, stdout: "1.18.30", stderr: "" };
    };
    await mkdir(dirname(OPENCODE_GLOBAL_AUTH_FILE()), { recursive: true });
    await writeFile(
      OPENCODE_GLOBAL_AUTH_FILE(),
      JSON.stringify({
        "opencode-go": { type: "api", key: "go-secret" },
        anthropic: { type: "api", key: "must-not-copy" },
      }),
    );

    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    await add("go-subscription");

    const aliases = await loadAliases();
    expect(aliases.aliases).toHaveLength(1);
    const target = aliases.aliases[0]?.target;
    expect(target?.provider).toBe("opencode");
    if (!target || target.provider !== "opencode") {
      throw new Error("Expected an OpenCode target");
    }
    expect(JSON.parse(await readFile(openCodeProfileAuthFile(target.profileId), "utf-8"))).toEqual({
      "opencode-go": { type: "api", key: "go-secret" },
    });
    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("go-subscription created");
    expect(output).toContain("OpenCode V1 Go aliases share /resume history.");

    logSpy.mockRestore();
  });

  test("adds an OpenCode V2 account from a masked key prompt without importing global auth", async () => {
    selectHandler = async () => "opencode-go";
    spawnSyncHandler = (command, args) => {
      expect(command).toBe("opencode");
      expect(args).toEqual(["--version"]);
      return { status: 0, stdout: "opencode v2.0.6", stderr: "" };
    };
    await mkdir(dirname(OPENCODE_GLOBAL_AUTH_FILE()), { recursive: true });
    const originalGlobalAuth = JSON.stringify({
      "opencode-go": { type: "api", key: "fake-global-v1-key" },
    });
    await writeFile(OPENCODE_GLOBAL_AUTH_FILE(), originalGlobalAuth);
    passwordHandler = async () => " fake-v2-go-key ";
    spawnHandler = async (command) => {
      throw new Error(`V2 key setup should not launch OpenCode TUI: ${command}`);
    };

    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    await add("go-v2");

    const aliases = await loadAliases();
    const target = aliases.aliases[0]?.target;
    expect(target?.provider).toBe("opencode");
    if (!target || target.provider !== "opencode") {
      throw new Error("Expected an OpenCode target");
    }
    expect(JSON.parse(await readFile(openCodeProfileAuthFile(target.profileId), "utf-8"))).toEqual({
      "opencode-go": { type: "api", key: "fake-v2-go-key" },
    });
    expect(await readFile(OPENCODE_GLOBAL_AUTH_FILE(), "utf-8")).toBe(originalGlobalAuth);
    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("go-v2 created");
    expect(output).toContain("OpenCode V2 keeps /resume history private to this alias.");
    expect(output).not.toContain("history is shared");
    expect(output).not.toContain("fake-v2-go-key");
    expect(prompts.password).toHaveBeenCalledTimes(1);

    logSpy.mockRestore();
  });

  test("imports an existing local OpenCode V2 credential when explicitly selected", async () => {
    const selectValues = ["opencode-go", "cred_native"];
    selectHandler = async () => selectValues.shift() ?? "manual";
    spawnSyncHandler = (command, args) => {
      expect(command).toBe("opencode");
      expect(args).toEqual(["--version"]);
      return { status: 0, stdout: "opencode v2.0.22", stderr: "" };
    };
    await createNativeOpenCodeCredentialDatabase([
      {
        id: "cred_native",
        label: "OpenCode Go",
        key: "oc-native-secret",
        active: 1,
      },
    ]);
    const fetchCalls: string[] = [];
    globalThis.fetch = (async (input: unknown) => {
      fetchCalls.push(String(input));
      return new Response(
        JSON.stringify({
          usage: {
            rolling: { status: "ok", percent: 10, resetsAt: "2026-09-14T10:00:00Z" },
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    passwordHandler = async () => {
      throw new Error("Import path must not ask for a manual key");
    };

    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    await add("go-imported");

    const aliases = await loadAliases();
    const target = aliases.aliases[0]?.target;
    expect(target?.provider).toBe("opencode");
    if (!target || target.provider !== "opencode") {
      throw new Error("Expected an OpenCode target");
    }
    expect(JSON.parse(await readFile(openCodeProfileAuthFile(target.profileId), "utf-8"))).toEqual({
      "opencode-go": { type: "api", key: "oc-native-secret" },
    });
    expect(prompts.password).not.toHaveBeenCalled();
    expect(fetchCalls).toEqual(["https://opencode.ai/zen/go/v1/usage"]);
    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("go-imported created");
    expect(output).toContain("OpenCode Go key verified");
    expect(output).not.toContain("oc-native-secret");

    logSpy.mockRestore();
  });

  test("re-prompts until OpenCode Go accepts the entered key", async () => {
    selectHandler = async () => "opencode-go";
    spawnSyncHandler = (command, args) => {
      expect(command).toBe("opencode");
      expect(args).toEqual(["--version"]);
      return { status: 0, stdout: "opencode v2.0.22", stderr: "" };
    };
    const passwordValues = ["bogus-key", "oc-good-key"];
    passwordHandler = async () => passwordValues.shift() ?? "oc-good-key";
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return fetchCount === 1
        ? new Response("", { status: 401 })
        : new Response(JSON.stringify({ usage: {} }), { status: 200 });
    }) as typeof fetch;

    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    await add("go-retry");

    const aliases = await loadAliases();
    const target = aliases.aliases[0]?.target;
    if (!target || target.provider !== "opencode") {
      throw new Error("Expected an OpenCode target");
    }
    expect(JSON.parse(await readFile(openCodeProfileAuthFile(target.profileId), "utf-8"))).toEqual({
      "opencode-go": { type: "api", key: "oc-good-key" },
    });
    expect(prompts.password).toHaveBeenCalledTimes(2);
    expect(fetchCount).toBe(2);
    expect(errorSpy.mock.calls.flat().join("\n")).toContain("rejected");
    expect(logSpy.mock.calls.flat().join("\n")).toContain("go-retry created");

    errorSpy.mockRestore();
    logSpy.mockRestore();
  });

  test("offers relay account balance setup when the base URL is a one-api relay", async () => {
    const selectValues = ["codex-apikey", "custom"];
    const inputValues = [
      "relay",
      "https://relay.example.com/v1",
      "gpt-5.4",
      "OPENAI_API_KEY",
      "7", // numeric user id for the relay console
    ];
    const passwordValues = ["sk-test-123456789", "console-token"];
    selectHandler = async () => selectValues.shift() ?? "custom";
    inputHandler = async () => inputValues.shift() ?? "";
    passwordHandler = async () => passwordValues.shift() ?? "";

    const fetchCalls: { url: string; headers: Record<string, string> }[] = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      if (url === "https://relay.example.com/api/status") {
        return new Response(
          JSON.stringify({
            success: true,
            data: { system_name: "Mo API", quota_per_unit: 500000 },
          }),
          { status: 200 },
        );
      }
      if (url === "https://relay.example.com/api/user/self") {
        return new Response(
          JSON.stringify({
            success: true,
            data: { id: 7, quota: 163_055_000, used_quota: 0 },
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const logSpy = spyOn(console, "log").mockImplementation(() => {});

    await add("relayx");

    const selfCall = fetchCalls.find((c) => c.url.endsWith("/api/user/self"));
    expect(selfCall?.headers.Authorization).toBe("console-token");
    expect(selfCall?.headers["New-Api-User"]).toBe("7");

    const relays = JSON.parse(await readFile(RELAYS_FILE(), "utf-8"));
    expect(relays).toEqual({
      "https://relay.example.com": {
        accessToken: "console-token",
        userId: 7,
      },
    });

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("one-api/new-api relay");
    // 163,055,000 quota units / 500,000 per dollar = $326.11
    expect(output).toContain("Relay account balance: $326.11 left");

    logSpy.mockRestore();
  });

  test("does not save relay credentials the relay rejects", async () => {
    const selectValues = ["codex-apikey", "custom"];
    const inputValues = [
      "relay",
      "https://relay.example.com/v1",
      "gpt-5.4",
      "OPENAI_API_KEY",
      "7",
    ];
    // First attempt rejected, second prompt skipped with Enter.
    const passwordValues = ["sk-test-123456789", "bad-token", ""];
    selectHandler = async () => selectValues.shift() ?? "custom";
    inputHandler = async () => inputValues.shift() ?? "";
    passwordHandler = async () => passwordValues.shift() ?? "";

    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      if (url === "https://relay.example.com/api/status") {
        return new Response(
          JSON.stringify({
            success: true,
            data: { system_name: "Mo API", quota_per_unit: 500000 },
          }),
          { status: 200 },
        );
      }
      if (url === "https://relay.example.com/api/user/self") {
        return new Response(
          JSON.stringify({ success: false, message: "Unauthorized" }),
          { status: 401 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    await add("relayx");

    // account still created, but no relay credentials persisted
    const aliases = await loadAliases();
    expect(aliases.aliases[0]?.alias).toBe("relayx");
    await expect(readFile(RELAYS_FILE(), "utf-8")).rejects.toThrow();

    const output = errorSpy.mock.calls.flat().join("\n");
    expect(output).toContain("rejected");

    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  test.each(["workbuddy", "antigravity", "cursor"] as const)("adds %s through the shared subscription setup and shows the proxy launch command", async (upstream) => {
    selectHandler = async () => upstream;
    const create = spyOn(cliproxy, "createCLIProxyClaudeAlias").mockResolvedValue({
      alias: "my-subscription", target: { provider: "claude", profileName: "fixture-profile" }, createdAt: 1,
    });
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      await add("my-subscription");
      expect(create).toHaveBeenCalledWith("my-subscription", upstream);
      expect(logSpy.mock.calls.flat().join("\n")).toContain("claudex-switch my-subscription --run --cliproxy claudecode");
    } finally { logSpy.mockRestore(); }
  });

  test("offers subscriptions independently of the Claude Code frontend", async () => {
    selectHandler = async () => { throw new Error("menu captured"); };
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      await expect(add("menu-check")).rejects.toThrow("menu captured");
      const options = prompts.select.mock.calls[0][0];
      const choices = options.choices as Array<{ name: string; value: string }>;
      const labels = choices.map((choice) => choice.name).join("\n");
      expect(choices).toEqual(expect.arrayContaining([
        { name: "WorkBuddy Subscription — international / China", value: "workbuddy" },
        { name: "Antigravity Subscription — agy (Gemini)", value: "antigravity" },
        { name: "Cursor Subscription", value: "cursor" },
      ]));
      expect(labels).not.toContain("Claude Code ·");
      expect(labels).not.toContain("CLIProxyAPI");
      expect(choices.some((choice) => choice.value.startsWith("claude-") && /workbuddy|antigravity|cursor/.test(choice.value))).toBe(false);
      expect(choices.some((choice) => choice.value === "claude-local-cliproxyapi")).toBe(false);
      expect(choices.some((choice) => choice.value === "codex-chatgpt")).toBe(true);
    } finally { logSpy.mockRestore(); }
  });
});
