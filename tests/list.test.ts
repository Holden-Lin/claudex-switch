import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import { saveAliases } from "../src/alias/store";
import { list } from "../src/commands/list";
import { current } from "../src/commands/current";
import { formatWeeklyReset } from "../src/lib/ui";
import { aliasSection } from "../src/lib/account-display";
import {
  CLAUDE_JSON,
  CLAUDE_STATE_FILE,
  CREDENTIALS_FILE,
} from "../src/lib/paths";
import { writeCredentials } from "../src/providers/claude/credentials";
import { loadRegistry, saveRegistry } from "../src/providers/codex/registry";
import {
  createOpenCodeGoProfile,
  setActiveOpenCodeProfile,
} from "../src/providers/opencode/profiles";
import { makeJwt, resetTestHome, TEST_HOME } from "./helpers";
import { refreshUsageCache } from "../src/commands/list";
import {
  quotaFromCache,
  readUsageCache,
  writeUsageCache,
} from "../src/lib/usage-cache";
import type {
  AliasRegistry,
  CodexAuthFile,
  CodexRegistry,
  CredentialsFile,
} from "../src/types";

const originalFetch = globalThis.fetch;

const CODEX_ACCOUNT_KEY = "user-1::acct-1";
// codexAccountAuthFile base64url-encodes keys containing "::".
const CODEX_AUTH_FILE_NAME = `${Buffer.from(CODEX_ACCOUNT_KEY).toString("base64url")}.auth.json`;

function makeCodexTokens(opts: { expired?: boolean; plan?: string } = {}) {
  const exp =
    Math.floor(Date.now() / 1000) + (opts.expired ? -3600 : 3600);
  return {
    id_token: makeJwt({
      email: "one@example.com",
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct-1",
        user_id: "user-1",
        plan_type: opts.plan ?? "plus",
      },
    }),
    access_token: makeJwt({
      exp,
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct-1",
        chatgpt_plan_type: opts.plan ?? "plus",
      },
    }),
    refresh_token: "refresh-1",
    account_id: "acct-1",
  };
}

async function writeCodexAuthFile(
  tokens: ReturnType<typeof makeCodexTokens>,
): Promise<string> {
  const dir = join(TEST_HOME, ".codex", "accounts");
  await mkdir(dir, { recursive: true });
  const path = join(dir, CODEX_AUTH_FILE_NAME);
  const auth: CodexAuthFile = {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens,
    last_refresh: new Date(0).toISOString(),
  };
  await writeFile(path, JSON.stringify(auth, null, 2));
  return path;
}

function createRegistry(): CodexRegistry {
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
        account_key: CODEX_ACCOUNT_KEY,
        chatgpt_account_id: "acct-1",
        chatgpt_user_id: "user-1",
        email: "one@example.com",
        alias: "one",
        account_name: null,
        plan: "plus",
        auth_mode: "chatgpt",
        default_model: "gpt-5.4",
        created_at: 1,
        last_used_at: null,
        last_usage: null,
        last_usage_at: null,
        last_local_rollout: null,
      },
    ],
  };
}

const codexAliases: AliasRegistry = {
  version: 1,
  aliases: [
    {
      alias: "one",
      target: { provider: "codex", accountKey: CODEX_ACCOUNT_KEY },
      createdAt: 1,
    },
  ],
};

const CLAUDE_USAGE_BODY = JSON.stringify({
  five_hour: {
    utilization: 11.0,
    resets_at: "2026-07-29T09:39:59.472646+00:00",
  },
  seven_day: {
    utilization: 39.0,
    resets_at: "2026-08-02T04:00:00.472669+00:00",
  },
});

interface FetchCall {
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

function mockFetch(
  handler: (url: string, call: FetchCall) => Response | null,
): FetchCall[] {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const call: FetchCall = {
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? init.body : null,
    };
    calls.push(call);
    const response = handler(url, call);
    return response ?? new Response("not found", { status: 404 });
  }) as typeof fetch;
  return calls;
}

async function writeClaudeOAuthProfile(
  name: string,
  creds: CredentialsFile,
): Promise<string> {
  const dir = join(TEST_HOME, ".claude-profiles", name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "profile.json"),
    JSON.stringify({ type: "oauth" }),
  );
  const credsPath = join(dir, ".credentials.json");
  await writeFile(credsPath, JSON.stringify(creds));
  await writeFile(
    join(dir, "account.json"),
    JSON.stringify({ accountUuid: "uuid-1", emailAddress: "c@example.com" }),
  );
  return credsPath;
}

function makeClaudeCreds(opts: { expired?: boolean } = {}): CredentialsFile {
  return {
    claudeAiOauth: {
      accessToken: "at-1",
      refreshToken: "rt-1",
      expiresAt: Date.now() + (opts.expired ? -3600_000 : 3600_000),
      scopes: ["user:inference"],
      subscriptionType: "max",
    },
  };
}

describe("list", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.log.mockRestore?.();
    delete process.env.CLAUDEX_FORCE_FILE_CREDENTIALS;
  });

  beforeEach(async () => {
    await resetTestHome();
    // Keep credential reads/writes file-based so tests never touch the real
    // macOS keychain.
    process.env.CLAUDEX_FORCE_FILE_CREDENTIALS = "1";
    spyOn(console, "log").mockImplementation(() => {});
  });

  function output(): string {
    return console.log.mock.calls.flat().join("\n");
  }

  test("groups proxy upstreams, hides ChatGPT proxies only in human views, and keeps empty sections hidden", async () => {
    const upstreams = ["antigravity", "workbuddy", "workbuddy-ai", "cursor", "codex", undefined] as const;
    const aliases: AliasRegistry = { version: 1, aliases: [] };
    for (const [index, upstream] of upstreams.entries()) {
      const alias = upstream ?? "legacy-chatgpt";
      const dir = join(TEST_HOME, ".claude-profiles", alias);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "profile.json"), JSON.stringify({ type: "local-cliproxyapi", upstream,
        profileId: `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`,
        binaryPath: join(import.meta.dir, "fixtures/fake-cliproxyapi") }));
      aliases.aliases.push({ alias, target: { provider: "claude", profileName: alias }, createdAt: 1 });
    }
    await saveAliases(aliases);
    await list({ usage: false });
    const human = output();
    const titles = ["Antigravity", "WorkBuddy (China)", "WorkBuddy AI (international)", "Cursor"];
    for (const title of titles) expect(human).toContain(`── ${title} ──`);
    expect(titles.map((title) => human.indexOf(`── ${title} ──`))).toEqual(
      titles.map((title) => human.indexOf(`── ${title} ──`)).sort((a, b) => a - b));
    expect(human).toContain("login required");
    for (const hidden of ["CLIProxyAPI", "legacy-chatgpt", "── Claude ──", "── Codex ──", "── OpenCode ──", "── OpenCode Go ──"])
      expect(human).not.toContain(hidden);
    expect(human).not.toMatch(/\bcodex\b/);
    console.log.mockClear();
    await list({ json: true, usage: false });
    const accounts = JSON.parse(output()).accounts;
    expect(accounts).toHaveLength(6);
    expect(accounts.every((account: { provider: string; authMode: string; section?: string }) =>
      account.provider === "claude" && account.authMode === (account.section === "Cursor" ? "subscription" : "local-cliproxyapi"))).toBe(true);
    for (const [index, entry] of aliases.aliases.entries()) {
      expect(await aliasSection(entry)).toBe(index < 4 ? titles[index] : null);
      await writeFile(CLAUDE_STATE_FILE(), JSON.stringify({ active: entry.alias }));
      console.log.mockClear();
      await current();
      if (index < 4) expect(output()).toContain(`${titles[index]}:`);
      else expect(output()).not.toContain(entry.alias);
      expect(output()).not.toContain("CLIProxyAPI");
    }
    await saveAliases({ version: 1, aliases: aliases.aliases.slice(4) });
    console.log.mockClear();
    await list({ usage: false });
    expect(output()).not.toContain("──");
  });

  test("shows Codex remaining quota from App Server used percentages", async () => {
    await saveAliases(codexAliases);
    await saveRegistry(createRegistry());
    await writeCodexAuthFile(makeCodexTokens());
    const calls: Array<[string, boolean]> = [];

    await list({
      codexUsageFetcher: async (accountKey, isActive) => {
        calls.push([accountKey, isActive]);
        return {
          usage: {
            fiveHourUsedPercent: 25,
            fiveHourResetsAt: null,
            weeklyUsedPercent: 40,
            weeklyResetsAt: null,
          },
          note: null,
        };
      },
    });

    expect(calls).toEqual([[CODEX_ACCOUNT_KEY, false]]);
    expect(output()).toContain("5h 75%");
    expect(output()).toContain("wk 60%");
  });

  test("refreshes the displayed and stored Codex plan from current tokens", async () => {
    await saveAliases(codexAliases);
    await saveRegistry(createRegistry());
    await writeCodexAuthFile(makeCodexTokens({ plan: "pro" }));

    await list({ usage: false });

    expect(output()).toContain("Pro");
    expect((await loadRegistry()).accounts[0]?.plan).toBe("pro");
  });

  test("prefers the Codex plan returned by the live rate-limit response", async () => {
    await saveAliases(codexAliases);
    await saveRegistry(createRegistry());
    await writeCodexAuthFile(makeCodexTokens({ plan: "pro" }));

    await list({
      codexUsageFetcher: async () => ({
        usage: null,
        note: null,
        plan: "team",
      }),
    });

    expect(output()).toContain("Team");
    expect((await loadRegistry()).accounts[0]?.plan).toBe("team");
  });

  test("shows a Codex App Server authentication failure as login expired", async () => {
    await saveAliases(codexAliases);
    await saveRegistry(createRegistry());
    await writeCodexAuthFile(makeCodexTokens());

    await list({
      codexUsageFetcher: async () => ({ usage: null, note: "login expired" }),
    });

    expect(output()).toContain("login expired");
  });

  test.each([null, "unknown"])("omits unavailable Codex API plan %s", async (plan) => {
    await saveAliases(codexAliases);
    const registry = createRegistry();
    registry.accounts[0]!.auth_mode = "apikey";
    registry.accounts[0]!.plan = plan;
    await saveRegistry(registry);

    await list({ usage: false });

    expect(output()).toContain("apikey  one@example.com  official");
    expect(output()).not.toContain("unknown");
  });

  test("skips usage for free-plan Codex accounts", async () => {
    await saveAliases(codexAliases);
    const registry = createRegistry();
    registry.accounts[0]!.plan = "free";
    await saveRegistry(registry);
    await writeCodexAuthFile(makeCodexTokens({ plan: "free" }));

    const calls = mockFetch(() => null);

    await list();

    expect(calls).toEqual([]);
    expect(output()).toContain("one@example.com");
  });

  test("--no-usage performs no network requests", async () => {
    await saveAliases(codexAliases);
    await saveRegistry(createRegistry());
    await writeCodexAuthFile(makeCodexTokens());

    const calls = mockFetch(() => null);

    await list({ usage: false });

    expect(calls).toEqual([]);
    expect(output()).toContain("one@example.com");
  });

  test("shows OpenCode Go server quota without exposing credential metadata", async () => {
    const profileId = "go-00000000-0000-4000-8000-000000000003";
    await createOpenCodeGoProfile(profileId, { type: "api", key: "go-secret" });
    await setActiveOpenCodeProfile(profileId);
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "go-work",
          target: { provider: "opencode", profileId },
          createdAt: 1,
        },
      ],
    });
    const calls = mockFetch((url) =>
      url === "https://opencode.ai/zen/go/v1/usage"
        ? new Response(
            JSON.stringify({
              usage: {
                rolling: {
                  status: "ok",
                  percent: 25,
                  resetsAt: "2026-09-14T10:00:00Z",
                },
                weekly: {
                  status: "ok",
                  percent: 40,
                  resetsAt: "2026-09-15T00:00:00Z",
                },
                monthly: {
                  status: "ok",
                  percent: 55,
                  resetsAt: "2026-10-01T00:00:00Z",
                },
              },
            }),
            { status: 200 },
          )
        : null,
    );

    await list();

    expect(calls).toEqual([
      expect.objectContaining({
        url: "https://opencode.ai/zen/go/v1/usage",
        headers: { Authorization: "Bearer go-secret" },
      }),
    ]);
    expect(output()).toContain("OpenCode");
    expect(output()).toContain("go-work");
    expect(output()).toContain("Go");
    expect(output()).not.toContain("private credential · shared history");
    expect(output()).toContain("5h 75%");
    expect(output()).toContain("wk 60%");
    expect(output()).toContain("mo 45%");
  });

  test("does not call OpenCode Go quota endpoint with --no-usage", async () => {
    const profileId = "go-00000000-0000-4000-8000-000000000003";
    await createOpenCodeGoProfile(profileId, {
      type: "api",
      key: "go-secret",
    });
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "go-work",
          target: { provider: "opencode", profileId },
          createdAt: 1,
        },
      ],
    });
    const calls = mockFetch(() => null);

    await list({ usage: false });

    expect(calls).toEqual([]);
    expect(output()).not.toContain("quota unavailable");
  });

  test("respects the registry api.usage=false kill switch for Codex", async () => {
    await saveAliases(codexAliases);
    const registry = createRegistry();
    registry.api.usage = false;
    await saveRegistry(registry);
    await writeCodexAuthFile(makeCodexTokens());

    const calls = mockFetch(() => null);

    await list();

    expect(calls).toEqual([]);
  });

  test("shows Claude 5h/weekly remaining quota from the oauth usage API", async () => {
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "work",
          target: { provider: "claude", profileName: "work" },
          createdAt: 1,
        },
      ],
    });
    await writeClaudeOAuthProfile("work", makeClaudeCreds());

    const calls = mockFetch((url) =>
      url === "https://api.anthropic.com/api/oauth/usage"
        ? new Response(CLAUDE_USAGE_BODY, { status: 200 })
        : null,
    );

    await list();

    expect(calls.length).toBe(1);
    expect(calls[0]!.headers.Authorization).toBe("Bearer at-1");
    expect(calls[0]!.headers["anthropic-beta"]).toBe("oauth-2025-04-20");
    // 11% used -> 89% left; 39% used -> 61% left
    expect(output()).toContain("5h 89%");
    expect(output()).toContain("wk 61%");
    // seven_day resets_at rendered as local weekday + hour after the percent
    const reset = new Date(Date.parse("2026-08-02T04:00:00Z"));
    const label = `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][reset.getDay()]}${String(reset.getHours()).padStart(2, "0")}`;
    expect(output()).toContain(`wk 61% ${label}`);
    expect(output()).not.toContain("fable");
  });

  test("shows Fable quota through the usage cache, cached list, and JSON list", async () => {
    await saveAliases({ version: 1, aliases: [{
      alias: "work",
      target: { provider: "claude", profileName: "work" },
      createdAt: 1,
    }] });
    await writeClaudeOAuthProfile("work", makeClaudeCreds());
    const fableReset = "2026-11-23T08:00:00Z";
    mockFetch((url) => url === "https://api.anthropic.com/api/oauth/usage"
      ? new Response(JSON.stringify({
          ...JSON.parse(CLAUDE_USAGE_BODY),
          limits: [{
            kind: "weekly_scoped", group: "weekly", percent: 42,
            resets_at: fableReset,
            scope: { model: { id: null, display_name: "Fable" } },
          }],
        }))
      : null);

    await list();
    const expected = `wk 61%${formatWeeklyReset(Date.parse("2026-08-02T04:00:00Z"))} · fable 58%${formatWeeklyReset(Date.parse(fableReset))}`;
    expect(output()).toContain(expected);
    console.log.mockClear();
    await list({ cached: true, background: true, spawnRefresh: () => {} });
    expect(output()).toContain(expected);
    console.log.mockClear();
    await list({ json: true });
    expect(JSON.parse(output()).accounts[0].usage).toMatchObject({
      weeklyUsedPercent: 39,
      fableWeeklyUsedPercent: 42,
      fableWeeklyResetsAt: Date.parse(fableReset),
    });
  });

  test("shows the Claude plan from the freshest matching local credentials", async () => {
    const snapshot = makeClaudeCreds();
    snapshot.claudeAiOauth.expiresAt = Date.now() + 60_000;
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "work",
          target: { provider: "claude", profileName: "work" },
          createdAt: 1,
        },
      ],
    });
    await writeClaudeOAuthProfile("work", snapshot);
    await mkdir(join(TEST_HOME, ".claude"), { recursive: true });
    await writeFile(CLAUDE_STATE_FILE(), JSON.stringify({ active: "work" }));
    await writeFile(
      CLAUDE_JSON(),
      JSON.stringify({
        oauthAccount: {
          accountUuid: "uuid-1",
          emailAddress: "c@example.com",
        },
      }),
    );
    const live = makeClaudeCreds();
    live.claudeAiOauth.subscriptionType = "pro";
    live.claudeAiOauth.expiresAt = Date.now() + 3_600_000;
    await writeCredentials(live, CREDENTIALS_FILE());

    await list({ usage: false });

    expect(output()).toContain("Pro");
    expect(output()).not.toContain("Max");
  });

  test("refreshes an expired Claude token and writes the snapshot back", async () => {
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "work",
          target: { provider: "claude", profileName: "work" },
          createdAt: 1,
        },
      ],
    });
    const credsPath = await writeClaudeOAuthProfile(
      "work",
      makeClaudeCreds({ expired: true }),
    );

    const calls = mockFetch((url) => {
      if (url === "https://console.anthropic.com/v1/oauth/token") {
        return new Response(
          JSON.stringify({
            access_token: "at-2",
            refresh_token: "rt-2",
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.anthropic.com/api/oauth/usage") {
        return new Response(CLAUDE_USAGE_BODY, { status: 200 });
      }
      return null;
    });

    await list();

    expect(calls.map((c) => new URL(c.url).hostname)).toEqual([
      "console.anthropic.com",
      "api.anthropic.com",
    ]);
    const refreshBody = JSON.parse(calls[0]!.body ?? "{}");
    expect(refreshBody.grant_type).toBe("refresh_token");
    expect(refreshBody.refresh_token).toBe("rt-1");
    expect(calls[1]!.headers.Authorization).toBe("Bearer at-2");

    const saved = JSON.parse(await readFile(credsPath, "utf-8"));
    expect(saved.claudeAiOauth.accessToken).toBe("at-2");
    expect(saved.claudeAiOauth.refreshToken).toBe("rt-2");
    expect(saved.claudeAiOauth.expiresAt).toBeGreaterThan(Date.now());
    expect(output()).toContain("5h 89%");
  });

  test("shows one-api relay balance for api-key accounts", async () => {
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "relay",
          target: { provider: "claude", profileName: "relay" },
          createdAt: 1,
        },
      ],
    });
    const dir = join(TEST_HOME, ".claude-profiles", "relay");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "profile.json"),
      JSON.stringify({
        type: "api-key",
        apiKey: "sk-test-key-12345678",
        baseUrl: "https://relay.example.com/v1",
      }),
    );

    mockFetch((url) => {
      if (url === "https://relay.example.com/v1/dashboard/billing/subscription") {
        return new Response(
          JSON.stringify({
            object: "billing_subscription",
            hard_limit_usd: 50,
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://relay.example.com/v1/dashboard/billing/usage")) {
        return new Response(
          JSON.stringify({ object: "list", total_usage: 265.6932 }),
          { status: 200 },
        );
      }
      return null;
    });

    await list();

    expect(output()).toContain("$47.34 left");
  });

  test("shows key and account balances together when relays.json has an access token", async () => {
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "relay",
          target: { provider: "claude", profileName: "relay" },
          createdAt: 1,
        },
      ],
    });
    const dir = join(TEST_HOME, ".claude-profiles", "relay");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "profile.json"),
      JSON.stringify({
        type: "api-key",
        apiKey: "sk-test-key-12345678",
        baseUrl: "https://relay.example.com/v1",
      }),
    );
    await mkdir(join(TEST_HOME, ".claudex-switch"), { recursive: true });
    await writeFile(
      join(TEST_HOME, ".claudex-switch", "relays.json"),
      JSON.stringify({
        "https://relay.example.com": { accessToken: "console-token", userId: 7 },
      }),
    );

    const calls = mockFetch((url) => {
      if (url === "https://relay.example.com/api/user/self") {
        return new Response(
          JSON.stringify({
            success: true,
            data: { id: 7, quota: 6_180_000, used_quota: 461_887_971 },
          }),
          { status: 200 },
        );
      }
      if (url === "https://relay.example.com/api/status") {
        return new Response(
          JSON.stringify({ success: true, data: { quota_per_unit: 500000 } }),
          { status: 200 },
        );
      }
      if (url === "https://relay.example.com/v1/dashboard/billing/subscription") {
        return new Response(
          JSON.stringify({ object: "billing_subscription", hard_limit_usd: 50 }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://relay.example.com/v1/dashboard/billing/usage")) {
        return new Response(
          JSON.stringify({ object: "list", total_usage: 265.6932 }),
          { status: 200 },
        );
      }
      return null;
    });

    await list();

    const selfCall = calls.find((c) => c.url.endsWith("/api/user/self"));
    expect(selfCall?.headers.Authorization).toBe("console-token");
    expect(selfCall?.headers["New-Api-User"]).toBe("7");
    // key: $50 limit - $2.66 used = $47.34; acct: 6,180,000 / 500,000 = $12.36
    expect(output()).toContain("key $47.34 left");
    expect(output()).toContain("acct $12.36 left");
  });

  test("falls back to token-level billing when the relay access token is rejected", async () => {
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "relay",
          target: { provider: "claude", profileName: "relay" },
          createdAt: 1,
        },
      ],
    });
    const dir = join(TEST_HOME, ".claude-profiles", "relay");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "profile.json"),
      JSON.stringify({
        type: "api-key",
        apiKey: "sk-test-key-12345678",
        baseUrl: "https://relay.example.com",
      }),
    );
    await mkdir(join(TEST_HOME, ".claudex-switch"), { recursive: true });
    await writeFile(
      join(TEST_HOME, ".claudex-switch", "relays.json"),
      JSON.stringify({
        "https://relay.example.com": { accessToken: "stale-token" },
      }),
    );

    mockFetch((url) => {
      if (url === "https://relay.example.com/api/user/self") {
        return new Response(
          JSON.stringify({ success: false, message: "Unauthorized" }),
          { status: 200 },
        );
      }
      if (url === "https://relay.example.com/v1/dashboard/billing/subscription") {
        return new Response(
          JSON.stringify({ object: "billing_subscription", hard_limit_usd: 50 }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://relay.example.com/v1/dashboard/billing/usage")) {
        return new Response(
          JSON.stringify({ object: "list", total_usage: 265.6932 }),
          { status: 200 },
        );
      }
      return null;
    });

    await list();

    expect(output()).toContain("$47.34 left");
  });

  test("shows no balance when the relay answers with HTML", async () => {
    await saveAliases({
      version: 1,
      aliases: [
        {
          alias: "relay",
          target: { provider: "claude", profileName: "relay" },
          createdAt: 1,
        },
      ],
    });
    const dir = join(TEST_HOME, ".claude-profiles", "relay");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "profile.json"),
      JSON.stringify({
        type: "api-key",
        apiKey: "sk-test-key-12345678",
        baseUrl: "https://relay.example.com",
      }),
    );

    mockFetch(() => new Response("<!doctype html><html></html>", { status: 200 }));

    await list();

    expect(output()).not.toContain("left");
    expect(output()).toContain("relay");
  });

  describe("usage cache", () => {
    const usage = (fiveHourUsedPercent: number) => ({
      usage: {
        fiveHourUsedPercent,
        fiveHourResetsAt: null,
        weeklyUsedPercent: 40,
        weeklyResetsAt: null,
      },
      note: null,
    });

    async function seedCodexAccount(): Promise<void> {
      await saveAliases(codexAliases);
      await saveRegistry(createRegistry());
      await writeCodexAuthFile(makeCodexTokens());
    }

    async function ageCache(ms: number): Promise<void> {
      const cache = await readUsageCache();
      for (const entry of Object.values(cache.entries)) {
        if (entry.dataAt) entry.dataAt -= ms;
        entry.checkedAt -= ms;
      }
      cache.refreshStartedAt = (cache.refreshStartedAt ?? 0) - ms;
      cache.refreshFinishedAt = (cache.refreshFinishedAt ?? 0) - ms;
      await writeUsageCache(cache);
    }

    test("--cached renders the last refresh without network and starts a background refresh", async () => {
      await seedCodexAccount();
      await refreshUsageCache({ codexUsageFetcher: async () => usage(25) });
      await ageCache(5 * 60_000);
      const calls = mockFetch(() => null);
      let spawned = 0;

      await list({
        cached: true,
        background: true,
        spawnRefresh: () => spawned++,
        codexUsageFetcher: async () => {
          throw new Error("must not fetch");
        },
      });

      expect(calls).toEqual([]);
      expect(output()).toContain("5h 75%");
      expect(output()).toContain("5m ago");
      expect(spawned).toBe(1);
    });

    test("--cached does not start another refresh right after one", async () => {
      await seedCodexAccount();
      await refreshUsageCache({ codexUsageFetcher: async () => usage(25) });
      let spawned = 0;

      await list({ cached: true, background: true, spawnRefresh: () => spawned++ });

      expect(spawned).toBe(0);
      expect(output()).toContain("5h 75%");
      expect(output()).not.toContain("ago");
    });

    test("a failed refresh keeps the last good quota and shows its age", async () => {
      await seedCodexAccount();
      await refreshUsageCache({ codexUsageFetcher: async () => usage(25) });
      await ageCache(2 * 3600_000);
      await refreshUsageCache({
        codexUsageFetcher: async () => ({ usage: null, note: "usage n/a" }),
      });

      await list({ cached: true, background: true, spawnRefresh: () => {} });

      expect(output()).toContain("5h 75%");
      expect(output()).toContain("2h ago");
    });

    test("an expired login replaces the cached quota with the note", async () => {
      await seedCodexAccount();
      await refreshUsageCache({ codexUsageFetcher: async () => usage(25) });
      await refreshUsageCache({
        codexUsageFetcher: async () => ({ usage: null, note: "login expired" }),
      });

      await list({ cached: true, background: true, spawnRefresh: () => {} });

      expect(output()).toContain("login expired");
      expect(output()).not.toContain("5h 75%");
    });

    test("list shows quota landed by the background refresh within the wait", async () => {
      await seedCodexAccount();

      await list({
        background: true,
        waitMs: 5_000,
        spawnRefresh: () => {
          void refreshUsageCache({ codexUsageFetcher: async () => usage(10) });
        },
      });

      expect(output()).toContain("5h 90%");
      expect(output()).not.toContain("refreshing");
    });

    test("list stops waiting at the deadline and shows the cached quota", async () => {
      await seedCodexAccount();
      await refreshUsageCache({ codexUsageFetcher: async () => usage(25) });
      await ageCache(10 * 60_000);
      const started = Date.now();

      await list({ background: true, waitMs: 300, spawnRefresh: () => {} });

      expect(Date.now() - started).toBeLessThan(2_000);
      expect(output()).toContain("5h 75%");
      expect(output()).toContain("10m ago");
    });

    test("only one refresher runs at a time", async () => {
      await seedCodexAccount();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const first = refreshUsageCache({
        codexUsageFetcher: async () => {
          await gate;
          return usage(25);
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(await refreshUsageCache({ codexUsageFetcher: async () => usage(50) })).toBe(false);
      release();
      expect(await first).toBe(true);
      expect(quotaFromCache(Object.values((await readUsageCache()).entries)[0])?.usage?.fiveHourUsedPercent).toBe(25);
    });
  });
});
