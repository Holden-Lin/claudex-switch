import { beforeEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "events";
import { existsSync, readFileSync } from "fs";
import { mkdir, readdir, readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { PassThrough } from "stream";
import { spawn, type ChildProcess } from "child_process";
import { CODEX_AUTH_FILE, CODEX_CONFIG_FILE } from "../src/lib/paths";
import {
  readActiveAuth,
  readAccountAuth,
  saveAccountAuth,
} from "../src/providers/codex/auth";
import {
  CodexRateLimitsReadError,
  readCodexRateLimits,
  type CodexRateLimitsResponse,
} from "../src/providers/codex/app-server";
import { saveRegistry } from "../src/providers/codex/registry";
import {
  fetchCodexUsage,
  parseRateLimitsPlan,
  parseRateLimitsResponse,
} from "../src/providers/codex/usage";
import { formatUsage, formatWeeklyReset } from "../src/lib/ui";
import type { CodexAuthFile, CodexRegistry } from "../src/types";
import { makeJwt, resetTestHome, TEST_HOME } from "./helpers";

const accountKey = "user-1::acct-1";

function makeAuth(refreshToken: string): CodexAuthFile {
  return {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: makeJwt({
        "https://api.openai.com/profile": { email: "one@example.com" },
        "https://api.openai.com/auth": {
          chatgpt_user_id: "user-1",
          chatgpt_account_id: "acct-1",
          chatgpt_plan_type: "plus",
        },
      }),
      access_token: makeJwt({ sub: "user-1" }),
      refresh_token: refreshToken,
      account_id: "acct-1",
    },
    last_refresh: "2026-08-02T00:00:00.000Z",
  };
}

function registry(): CodexRegistry {
  return {
    schema_version: 3,
    active_account_key: accountKey,
    active_account_activated_at_ms: 1,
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
        email: "one@example.com",
        alias: "one",
        account_name: null,
        plan: "plus",
        auth_mode: "chatgpt",
        created_at: 1,
        last_used_at: 1,
        last_usage: null,
        last_usage_at: null,
        last_local_rollout: null,
      },
    ],
  };
}

const rateLimits: CodexRateLimitsResponse = {
  rateLimits: {
    planType: "team",
    primary: {
      usedPercent: 25,
      windowDurationMins: 300,
      resetsAt: 1_800_000_000,
    },
    secondary: {
      usedPercent: 40,
      windowDurationMins: 10_080,
      resetsAt: 1_800_100_000,
    },
  },
};

describe("Codex App Server usage", () => {
  beforeEach(resetTestHome);

  test("keeps account/rateLimits values as used and displays remaining quota", () => {
    const usage = parseRateLimitsResponse(rateLimits);

    expect(usage).toEqual({
      fiveHourUsedPercent: 25,
      fiveHourResetsAt: 1_800_000_000_000,
      weeklyUsedPercent: 40,
      weeklyResetsAt: 1_800_100_000_000,
    });
    expect(formatUsage(usage, null)).toContain("5h 75%");
    expect(formatUsage(usage, null)).toContain("wk 60%");
    expect(parseRateLimitsPlan(rateLimits)).toBe("team");
  });

  test("shows the weekly reset as local weekday and hour", () => {
    // 2026-10-21 is a Wednesday; 15:59:59 rounds up to 16.
    const wed = new Date(2026, 9, 21, 15, 59, 59).getTime();
    expect(formatWeeklyReset(wed)).toContain("Wed16");
    expect(formatWeeklyReset(new Date(2026, 9, 18, 9, 0).getTime())).toContain("Sun09");
    expect(formatWeeklyReset(null)).toBe("");
    expect(
      formatUsage(
        { fiveHourUsedPercent: 25, fiveHourResetsAt: null, weeklyUsedPercent: 40, weeklyResetsAt: wed },
        null,
      ),
    ).toMatch(/wk .*60%.* .*Wed16/);
  });

  test("quota protocol sends only an access token; no refresh token or inherited config enters app-server", async () => {
    const oldAuth = makeAuth("refresh-old");
    const requests: Array<Record<string, unknown>> = [];
    let isolatedHome = "";
    await mkdir(dirname(CODEX_CONFIG_FILE()), { recursive: true });
    await writeFile(CODEX_CONFIG_FILE(), 'model_provider = "unrelated-provider"\n');

    const result = await readCodexRateLimits(
      oldAuth,
      (command, args, options) => {
        expect(command).toBe("codex");
        expect(args).toEqual([
          "app-server",
          "-c",
          'cli_auth_credentials_store="file"',
        ]);
        expect(options.env.OPENAI_API_KEY).toBeUndefined();
        isolatedHome = options.env.CODEX_HOME ?? "";

        const stdin = new PassThrough();
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        const proc = new EventEmitter() as EventEmitter & {
          stdin: PassThrough;
          stdout: PassThrough;
          stderr: PassThrough;
          kill: () => boolean;
        };
        proc.stdin = stdin;
        proc.stdout = stdout;
        proc.stderr = stderr;
        proc.kill = () => {
          queueMicrotask(() => proc.emit("exit", null, "SIGTERM"));
          return true;
        };

        let input = "";
        stdin.on("data", (chunk) => {
          input += String(chunk);
          while (input.includes("\n")) {
            const index = input.indexOf("\n");
            const line = input.slice(0, index);
            input = input.slice(index + 1);
            if (!line) continue;
            const request = JSON.parse(line) as Record<string, unknown>;
            requests.push(request);
            if (request.id === 0) {
              stdout.write(`${JSON.stringify({ id: 0, result: {} })}\n`);
            } else if (request.id === 2) {
              stdout.write(`${JSON.stringify({ id: 2, result: { type: "chatgptAuthTokens" } })}\n`);
            } else if (request.id === 1) {
              void Promise.all([
                readdir(isolatedHome),
                readFile(join(isolatedHome, "config.toml"), "utf-8"),
              ]).then(([files, config]) => {
                // Only the switch that stops the plugin sync; no auth, no copied config.
                expect(files).toEqual(["config.toml"]);
                expect(config).toBe("[features]\nplugins = false\n");
                stdout.write(
                  `${JSON.stringify({ id: 1, result: rateLimits })}\n`,
                );
              });
            }
          }
        });
        return proc as unknown as ChildProcess;
      },
    );

    expect(requests).toEqual([
      expect.objectContaining({ id: 0, method: "initialize" }),
      { method: "initialized" },
      { id: 2, method: "account/login/start", params: {
        type: "chatgptAuthTokens", accessToken: oldAuth.tokens!.access_token,
        chatgptAccountId: "acct-1", chatgptPlanType: "plus",
      } },
      { id: 1, method: "account/rateLimits/read" },
    ]);
    expect(JSON.stringify(requests)).not.toContain("refresh-old");
    expect(result).toEqual({ response: rateLimits, refreshedAuth: null });
    await expect(Bun.file(isolatedHome).exists()).resolves.toBe(false);
  });

  test("returns only once the App Server and what it started are gone, leaving no home behind", async () => {
    // Real child processes: the fake ignores SIGTERM for 1.5 s and keeps
    // writing into its home, as a signed-in Codex 0.177 does while shutting down.
    const fake = join(import.meta.dir, "fixtures", "lingering-codex", "codex");
    const pidsFile = join(TEST_HOME, "lingering-pids.json");
    let isolatedHome = "";
    const started = Date.now();
    const result = await readCodexRateLimits(makeAuth("refresh-old"), (_command, args, options) => {
      isolatedHome = options.env.CODEX_HOME ?? "";
      return spawn(process.execPath, [fake, ...args], {
        ...options,
        env: { ...options.env, LINGERING_PIDS_FILE: pidsFile },
      });
    });
    const elapsed = Date.now() - started;

    expect(result.response.rateLimits?.primary?.usedPercent).toBe(25);
    // A quota read does not sit out the server's slow shutdown.
    expect(elapsed).toBeLessThan(1_200);
    await Bun.sleep(300);
    expect(existsSync(isolatedHome)).toBe(false);
    const alive = (JSON.parse(readFileSync(pidsFile, "utf-8")) as number[]).filter((pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });
    expect(alive).toEqual([]);
  });

  test.each([
    ["authorization service unavailable", "usage n/a"],
    ["HTTP 403 Forbidden", "usage n/a"],
    ["usage access token expired; quota checks never refresh credentials", "usage n/a"],
    ["Your refresh token was revoked. Please log out and sign in again.", "login expired"],
    ["refresh_token_reused", "login expired"],
  ])("quota failure %s displays %s and keeps saved credentials", async (message, note) => {
    const auth = makeAuth("saved-refresh");
    await saveAccountAuth(accountKey, auth);
    await saveRegistry(registry());
    const result = await fetchCodexUsage(accountKey, false, async () => { throw new Error(message); });
    expect(result).toEqual({ usage: null, note });
    expect(await readAccountAuth(accountKey)).toEqual(auth);
  });

  test("persists App Server token rotation to the snapshot and active auth", async () => {
    const oldAuth = makeAuth("refresh-old");
    const refreshedAuth = makeAuth("refresh-new");
    await saveAccountAuth(accountKey, oldAuth);
    await saveRegistry(registry());
    await mkdir(dirname(CODEX_AUTH_FILE()), { recursive: true });
    await writeFile(CODEX_AUTH_FILE(), JSON.stringify(oldAuth, null, 2));

    const result = await fetchCodexUsage(
      accountKey,
      true,
      async () => ({ response: rateLimits, refreshedAuth }),
    );

    expect(result.usage?.fiveHourUsedPercent).toBe(25);
    expect(result.usage?.weeklyUsedPercent).toBe(40);
    expect(result.plan).toBe("team");
    expect(await readAccountAuth(accountKey)).toEqual(refreshedAuth);
    expect(await readActiveAuth()).toEqual(refreshedAuth);
  });

  test("persists token rotation even when the rate-limit request fails", async () => {
    const oldAuth = makeAuth("refresh-old");
    const refreshedAuth = makeAuth("refresh-new");
    await saveAccountAuth(accountKey, oldAuth);
    await saveRegistry(registry());
    await mkdir(dirname(CODEX_AUTH_FILE()), { recursive: true });
    await writeFile(CODEX_AUTH_FILE(), JSON.stringify(oldAuth, null, 2));

    const result = await fetchCodexUsage(accountKey, true, async () => {
      throw new CodexRateLimitsReadError("usage service unavailable", refreshedAuth);
    });

    expect(result).toEqual({ usage: null, note: "usage n/a" });
    expect(await readAccountAuth(accountKey)).toEqual(refreshedAuth);
    expect(await readActiveAuth()).toEqual(refreshedAuth);
  });

  test("does not overwrite a newer active token from a concurrent Codex run", async () => {
    const oldAuth = makeAuth("refresh-old");
    const appServerAuth = makeAuth("refresh-app-server");
    const activeAuth = makeAuth("refresh-active-newer");
    await saveAccountAuth(accountKey, oldAuth);
    await saveRegistry(registry());
    await mkdir(dirname(CODEX_AUTH_FILE()), { recursive: true });
    await writeFile(CODEX_AUTH_FILE(), JSON.stringify(activeAuth, null, 2));

    await fetchCodexUsage(
      accountKey,
      true,
      async () => ({ response: rateLimits, refreshedAuth: appServerAuth }),
    );

    expect(await readAccountAuth(accountKey)).toEqual(activeAuth);
    expect(await readActiveAuth()).toEqual(activeAuth);
  });
});
