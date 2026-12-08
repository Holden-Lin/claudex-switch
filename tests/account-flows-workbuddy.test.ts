// Business-level account flows for WorkBuddy subscriptions, which run only as
// `<alias> --run --cliproxy claudecode` (AGENTS.md "Account invariants").
//
// Production entries (add / refresh / use / runAliasSession / list) run
// against a fake WorkBuddy vendor (tests/fixtures/fake-workbuddy.mjs) that
// rotates refresh tokens. Each session's proxy daemon is the real
// `__subscription-proxy` child the run starts, with the fake vendor preloaded;
// `list` runs in this test process, so the two refresh in different processes
// as they do for a user. The fake CLIProxyAPI does not forward chats, so a
// session "request" is the hop CLIProxyAPI makes for it: a chat to that
// alias's subscription bridge. Tests assert which account a request is served
// as and whether it works, never which files or commands the code touched.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import * as prompts from "@inquirer/prompts";
import { add } from "../src/commands/add";
import { list } from "../src/commands/list";
import { refresh } from "../src/commands/refresh";
import { runAliasSession } from "../src/commands/run";
import { use } from "../src/commands/use";
import { findAlias, loadAliases } from "../src/alias/store";
import * as browser from "../src/lib/browser";
import { cliProxyAPIEnvFile, cliProxyAPIProfileDir } from "../src/lib/paths";
import { getProfileData } from "../src/providers/claude/profiles";
import { stopManagedCLIProxyAPI } from "../src/providers/cliproxyapi/managed";
import type { LocalCLIProxyAPIProfileData } from "../src/types";
import { resetTestHome, TEST_HOME } from "./helpers";
// @ts-expect-error -- plain ESM test fixture
import { redirect, startFakeWorkBuddy } from "./fixtures/fake-workbuddy.mjs";

const REPO = join(import.meta.dir, "..");
const VENDOR = join(import.meta.dir, "fixtures", "fake-workbuddy.mjs");
const FAKE_PROXY = join(import.meta.dir, "fixtures", "fake-cliproxyapi");
const realFetch = globalThis.fetch;
const realArgv1 = process.argv[1];
const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
const ENV_KEYS = ["FAKE_WORKBUDDY_URL", "FAKE_WORKBUDDY_PRELOAD", "BUN_OPTIONS", "CLAUDEX_FAKE_MODELS", "CLAUDEX_DISABLE_AUTO_UPDATE", "PATH"] as const;

class ExitError extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`);
  }
}

interface Session {
  alias: string;
  profileId: string;
  stop: () => Promise<void>;
}

type Vendor = ReturnType<typeof startFakeWorkBuddy>;

describe("account flows (WorkBuddy via --cliproxy claudecode)", () => {
  let vendor: Vendor;
  let running: Session[] = [];
  let profiles: LocalCLIProxyAPIProfileData[] = [];
  let savedEnv: Array<[string, string | undefined]> = [];
  let loginMethod = 0;
  let sessionCount = 0;

  beforeEach(async () => {
    // Never run these against a real home or a real credential store.
    expect(TEST_HOME.startsWith(tmpdir())).toBe(true);
    expect(homedir()).toBe(TEST_HOME);
    expect(TEST_HOME).not.toBe(userInfo().homedir);
    await resetTestHome();
    vendor = startFakeWorkBuddy();
    running = [];
    profiles = [];
    loginMethod = 0;
    savedEnv = ENV_KEYS.map((key) => [key, process.env[key]]);
    const bin = join(TEST_HOME, "proxy-bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "cliproxyapi"), `#!/bin/sh\nexec ${JSON.stringify(FAKE_PROXY)} "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.FAKE_WORKBUDDY_URL = vendor.url;
    process.env.FAKE_WORKBUDDY_PRELOAD = "1";
    // The proxy daemon is a child of this process; it reaches WorkBuddy through the fake.
    process.env.BUN_OPTIONS = `--preload ${VENDOR}`;
    process.env.CLAUDEX_FAKE_MODELS = "hy3";
    process.env.CLAUDEX_DISABLE_AUTO_UPDATE = "1";
    // The daemon is started as `<execPath> <argv[1]> __subscription-proxy`.
    process.argv[1] = join(REPO, "src", "index.ts");
    globalThis.fetch = redirect(realFetch, vendor.url);
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    spyOn(browser, "openExternalUrl").mockReturnValue(true);
    spyOn(console, "log").mockImplementation(() => {});
    spyOn(prompts, "select").mockImplementation((async ({ message }: { message: string }) => {
      if (message === "What type of account?") return "workbuddy";
      if (message === "WorkBuddy region") return "workbuddy-ai";
      if (/login$/.test(message)) return loginMethod;
      throw new Error(`unexpected prompt: ${message}`);
    }) as never);
    spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new ExitError(code);
    }) as never);
  });

  afterEach(async () => {
    for (const session of running) await session.stop().catch(() => {});
    for (const profile of profiles) await stopManagedCLIProxyAPI(profile).catch(() => {});
    vendor.stop();
    globalThis.fetch = realFetch;
    process.argv[1] = realArgv1!;
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
    else delete (process.stdin as { isTTY?: boolean }).isTTY;
    for (const mocked of [browser.openExternalUrl, console.log, prompts.select, process.exit]) {
      (mocked as unknown as { mockRestore?: () => void }).mockRestore?.();
    }
  });

  async function profileOf(alias: string): Promise<LocalCLIProxyAPIProfileData> {
    const entry = findAlias(await loadAliases(), alias);
    if (entry?.target.provider !== "claude") throw new Error(`${alias} is not a proxy alias`);
    return await getProfileData(entry.target.profileName) as LocalCLIProxyAPIProfileData;
  }

  async function addAccount(alias: string, uid: string) {
    vendor.state.logins.push(uid);
    await add(alias);
    profiles.push(await profileOf(alias));
  }

  async function refreshAlias(alias: string, login: string) {
    vendor.state.logins.push(login);
    await refresh(alias);
  }

  // `claudex-switch <alias> --run --cliproxy claudecode`, kept running until stop().
  async function startRun(alias: string): Promise<Session> {
    const profile = await profileOf(alias);
    sessionCount += 1;
    const stopFile = join(TEST_HOME, `stop-session-${sessionCount}`);
    let started = false;
    const done = runAliasSession(alias, ["--cliproxy", "claudecode"], ((_command: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      started = true;
      return spawn(process.execPath, ["-e", `setInterval(() => { if (require("fs").existsSync(${JSON.stringify(stopFile)})) process.exit(0); }, 50)`], {
        stdio: "ignore", env: { ...(options.env ?? process.env), BUN_OPTIONS: "" },
      });
    }) as never);
    const deadline = Date.now() + 20_000;
    while (!started) {
      if (Date.now() > deadline) throw new Error(`${alias} --run did not start`);
      await Bun.sleep(20);
    }
    const session: Session = {
      alias,
      profileId: profile.profileId,
      stop: async () => {
        writeFileSync(stopFile, "");
        await done;
      },
    };
    running.push(session);
    return session;
  }

  // Stop the session and its proxy daemon: the next start begins from disk.
  async function exitFully(session: Session) {
    await session.stop();
    running = running.filter((item) => item !== session);
    await stopManagedCLIProxyAPI(await profileOf(session.alias));
  }

  function bridgeOf(profileId: string) {
    const values = Object.fromEntries(readFileSync(cliProxyAPIEnvFile(profileId), "utf8").split("\n")
      .filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
    return { port: values.CLAUDEX_CLIPROXYAPI_SUBSCRIPTION_PORT, key: values.CLAUDEX_CLIPROXYAPI_CLIENT_API_KEY };
  }

  async function request(session: Session): Promise<{ ok: boolean; account?: string; status: number }> {
    const { port, key } = bridgeOf(session.profileId);
    const response = await realFetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "hy3", stream: true, messages: [{ role: "user", content: "who am I" }] }),
    });
    const account = /ACCOUNT:([\w-]+)/.exec(await response.text())?.[1];
    return { ok: response.ok && !!account, account, status: response.status };
  }

  async function expectWorksAs(session: Session, uid: string) {
    expect({ session: session.alias, ...(await request(session)) }).toMatchObject({ session: session.alias, ok: true, account: uid });
  }

  function storedAuth(profileId: string) {
    return JSON.parse(readFileSync(join(cliProxyAPIProfileDir(profileId), "plugin-auth.json"), "utf8")).auth;
  }

  // The machine slept past the token's end: WorkBuddy and the stored login agree it expired.
  function expireStoredToken(profileId: string) {
    const file = join(cliProxyAPIProfileDir(profileId), "plugin-auth.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    vendor.state.access.get(stored.auth.access).expiresAt = Date.now() - 1_000;
    stored.auth.expires = Date.now() - 1_000;
    writeFileSync(file, JSON.stringify(stored));
  }

  async function listUsage(alias: string) {
    const log = console.log as unknown as ReturnType<typeof spyOn>;
    log.mockClear();
    await list({ json: true });
    const accounts = JSON.parse(log.mock.calls.flat().join("\n")).accounts as Array<{ alias: string; usage: unknown }>;
    return accounts.find((account) => account.alias === alias)?.usage ?? null;
  }

  const defaultAlias = async () => JSON.parse(readFileSync(join(TEST_HOME, ".claude-profiles", "state.json"), "utf8")).active;

  // ---- 1. A running → add B: A and B both work ----

  test("1 add B while `A --run --cliproxy` runs: A keeps working as A, B works as B", async () => {
    await addAccount("a", "uid-a");
    const a = await startRun("a");
    await expectWorksAs(a, "uid-a");
    await addAccount("b", "uid-b");
    await expectWorksAs(a, "uid-a");
    await expectWorksAs(await startRun("b"), "uid-b");
  }, 60_000);

  // ---- 2. A running → refresh B: A unaffected ----

  test("2 refresh B while A runs: A unaffected, B works with its new login", async () => {
    await addAccount("a", "uid-a");
    await addAccount("b", "uid-b");
    const a = await startRun("a");
    await refreshAlias("b", "uid-b");
    await expectWorksAs(a, "uid-a");
    await expectWorksAs(await startRun("b"), "uid-b");
  }, 60_000);

  // ---- 3. A and B running → switch the default: both keep identity ----

  test("3 A and B running, default switched back and forth: both sessions keep their identity", async () => {
    await addAccount("a", "uid-a");
    await addAccount("b", "uid-b");
    const a = await startRun("a");
    const b = await startRun("b");
    await use("b");
    await use("a");
    await use("b");
    await expectWorksAs(a, "uid-a");
    await expectWorksAs(b, "uid-b");
  }, 60_000);

  // ---- 4. refresh B cancelled or signed in as someone else ----

  test("4 refresh B cancelled, or signed in to another account: B keeps its login and the default is unchanged", async () => {
    await addAccount("a", "uid-a");
    await addAccount("b", "uid-b");
    await use("a");
    const before = await defaultAlias();
    await expect(refreshAlias("b", "cancel")).rejects.toThrow(ExitError);
    await expect(refreshAlias("b", "uid-c")).rejects.toThrow(ExitError);
    expect(await defaultAlias()).toBe(before);
    await expectWorksAs(await startRun("b"), "uid-b");
  }, 60_000);

  // ---- 5. rotation → exit → restart ----

  test("5 rotation inside a running session, exit, restart: the rotated token is the one used, no dead token comes back", async () => {
    await addAccount("a", "uid-a");
    const a = await startRun("a");
    const original = storedAuth(a.profileId);
    expireStoredToken(a.profileId);
    await expectWorksAs(a, "uid-a");
    const rotated = storedAuth(a.profileId);
    expect(rotated.refresh).not.toBe(original.refresh);
    expect(vendor.accessOf(rotated.access)).toBe("uid-a");
    await exitFully(a);
    await expectWorksAs(await startRun("a"), "uid-a");
  }, 60_000);

  // ---- W2: `list` during a running session, across processes ----

  test("W2 list while `A --run` sends a request at token expiry: both work, and A still works after a restart", async () => {
    await addAccount("a", "uid-a");
    const a = await startRun("a");
    expireStoredToken(a.profileId);
    // The first refresh to reach WorkBuddy answers slowly, so the other
    // process reads the same expired login meanwhile.
    vendor.state.slowFirstRefresh = 1_500;
    const [result, usage] = await Promise.all([request(a), listUsage("a")]);
    expect(result).toMatchObject({ ok: true, account: "uid-a" });
    expect(usage).toMatchObject({ credits: { used: 25, total: 100 } });
    vendor.state.slowFirstRefresh = 0;
    await expectWorksAs(a, "uid-a");
    await exitFully(a);
    await expectWorksAs(await startRun("a"), "uid-a");
  }, 60_000);

  test("W2 a WorkBuddy that re-issues a spent refresh token: a session and `list` refreshing together never leave a revoked login behind", async () => {
    vendor.state.reuse = "grace";
    await addAccount("a", "uid-a");
    const a = await startRun("a");
    expireStoredToken(a.profileId);
    vendor.state.slowFirstRefresh = 1_500;
    await Promise.all([request(a), listUsage("a")]);
    vendor.state.slowFirstRefresh = 0;
    expect(vendor.accessOf(storedAuth(a.profileId).access)).toBe("uid-a");
    await expectWorksAs(a, "uid-a");
    await exitFully(a);
    await expectWorksAs(await startRun("a"), "uid-a");
  }, 60_000);

  // ---- W1: a login that follows WorkBuddy desktop ----

  function signInDesktop(uid: string) {
    const dir = join(TEST_HOME, ...(process.platform === "darwin" ? ["Library", "Application Support"] : [".local", "share"]),
      "CodeBuddyExtension", "Data", "Public", "auth");
    mkdirSync(dir, { recursive: true });
    const pair = vendor.issue(uid);
    writeFileSync(join(dir, "workbuddy-desktop-ai.info"), JSON.stringify({
      account: { uid, nickname: `${uid}-desktop` },
      auth: { accessToken: pair.access, refreshToken: pair.refresh, expiresAt: Date.now() + 3_600_000 },
    }));
  }

  test("W1 alias added from WorkBuddy desktop's sign-in never sends requests as another account after the desktop app switches", async () => {
    signInDesktop("uid-a");
    loginMethod = 1; // "WorkBuddy AI desktop's sign-in"
    await add("a");
    profiles.push(await profileOf("a"));
    const a = await startRun("a");
    await expectWorksAs(a, "uid-a");
    signInDesktop("uid-b");
    const switched = await request(a);
    expect(switched.account).not.toBe("uid-b");
    expect(switched.ok).toBe(false);
    expect(vendor.state.log.some((entry: { op: string; uid: string | null }) => entry.op === "chat" && entry.uid === "uid-b")).toBe(false);
    signInDesktop("uid-a");
    await expectWorksAs(a, "uid-a");
    expect(existsSync(join(cliProxyAPIProfileDir(a.profileId), "plugin-auth.json"))).toBe(true);
  }, 60_000);
});
