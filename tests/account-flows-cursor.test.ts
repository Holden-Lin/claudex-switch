// Business-level account flows for native Cursor (`<alias> --run` launches
// cursor-agent with the alias's own login; AGENTS.md "Account invariants").
//
// Production entries (add / refresh / use / runAliasSession) run against a
// fake Cursor vendor (tests/fixtures/fake-cursor.mjs). A native session gets
// its access token once, by env at launch (memory credential store, private
// CURSOR_CONFIG_DIR, no refresh token), so a session "request" is the fake
// vendor's verdict on the token that session holds: whose account it is and
// whether it is still accepted. Tests assert that, never which files or
// commands the code touched.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import * as prompts from "@inquirer/prompts";
import { add } from "../src/commands/add";
import { refresh } from "../src/commands/refresh";
import { runAliasSession } from "../src/commands/run";
import { use } from "../src/commands/use";
import { findAlias, loadAliases } from "../src/alias/store";
import * as browser from "../src/lib/browser";
import { getProfileData } from "../src/providers/claude/profiles";
import { stopManagedCLIProxyAPI } from "../src/providers/cliproxyapi/managed";
import type { LocalCLIProxyAPIProfileData } from "../src/types";
import { resetTestHome, TEST_HOME } from "./helpers";
// @ts-expect-error -- plain ESM test fixture
import { redirect, startFakeCursor } from "./fixtures/fake-cursor.mjs";

const REPO = join(import.meta.dir, "..");
const VENDOR = join(import.meta.dir, "fixtures", "fake-cursor.mjs");
const FAKE_PROXY = join(import.meta.dir, "fixtures", "fake-cliproxyapi");
const realFetch = globalThis.fetch;
const realArgv1 = process.argv[1];
const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
const ENV_KEYS = ["FAKE_CURSOR_URL", "FAKE_CURSOR_PRELOAD", "BUN_OPTIONS", "CLAUDEX_FAKE_MODELS", "CLAUDEX_DISABLE_AUTO_UPDATE", "PATH"] as const;

class ExitError extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`);
  }
}

interface Session {
  alias: string;
  token: string | undefined;
  stop: () => Promise<number>;
}

type Vendor = ReturnType<typeof startFakeCursor>;

describe("account flows (Cursor native --run)", () => {
  let vendor: Vendor;
  let running: Session[] = [];
  let profiles: LocalCLIProxyAPIProfileData[] = [];
  let savedEnv: Array<[string, string | undefined]> = [];
  let sessionCount = 0;

  beforeEach(async () => {
    // Never run these against a real home or a real credential store.
    expect(TEST_HOME.startsWith(tmpdir())).toBe(true);
    expect(homedir()).toBe(TEST_HOME);
    expect(TEST_HOME).not.toBe(userInfo().homedir);
    await resetTestHome();
    vendor = startFakeCursor();
    running = [];
    profiles = [];
    savedEnv = ENV_KEYS.map((key) => [key, process.env[key]]);
    const bin = join(TEST_HOME, "proxy-bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "cliproxyapi"), `#!/bin/sh\nexec ${JSON.stringify(FAKE_PROXY)} "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.FAKE_CURSOR_URL = vendor.url;
    process.env.FAKE_CURSOR_PRELOAD = "1";
    // `add` and `use` start the alias's proxy daemon; it reaches Cursor through the fake.
    process.env.BUN_OPTIONS = `--preload ${VENDOR}`;
    process.env.CLAUDEX_FAKE_MODELS = "auto";
    process.env.CLAUDEX_DISABLE_AUTO_UPDATE = "1";
    process.argv[1] = join(REPO, "src", "index.ts");
    globalThis.fetch = redirect(realFetch, vendor.url);
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    spyOn(browser, "openExternalUrl").mockReturnValue(true);
    spyOn(console, "log").mockImplementation(() => {});
    spyOn(prompts, "select").mockImplementation((async ({ message }: { message: string }) => {
      if (message === "What type of account?") return "cursor";
      if (message === "Cursor login") return 0; // browser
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
    if (entry?.target.provider !== "claude") throw new Error(`${alias} is not a Cursor alias`);
    return await getProfileData(entry.target.profileName) as LocalCLIProxyAPIProfileData;
  }

  async function addAccount(alias: string, email: string) {
    vendor.state.logins.push(email);
    await add(alias);
    profiles.push(await profileOf(alias));
  }

  async function refreshAlias(alias: string, login: string) {
    vendor.state.logins.push(login);
    await refresh(alias);
  }

  // `claudex-switch <alias> --run`, kept running until stop().
  async function startRun(alias: string): Promise<Session> {
    sessionCount += 1;
    const stopFile = join(TEST_HOME, `stop-cursor-${sessionCount}`);
    let launched: NodeJS.ProcessEnv | undefined;
    const done = runAliasSession(alias, [], ((_command: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      launched = { ...(options.env ?? process.env) };
      return spawn(process.execPath, ["-e", `setInterval(() => { if (require("fs").existsSync(${JSON.stringify(stopFile)})) process.exit(0); }, 50)`], {
        stdio: "ignore", env: { ...launched, BUN_OPTIONS: "" },
      });
    }) as never);
    const deadline = Date.now() + 20_000;
    while (!launched) {
      if (Date.now() > deadline) throw new Error(`${alias} --run did not start: ${await Promise.race([done, Bun.sleep(1)])}`);
      await Bun.sleep(20);
    }
    const session: Session = {
      alias,
      token: launched.CURSOR_AUTH_TOKEN,
      stop: async () => {
        writeFileSync(stopFile, "");
        return done;
      },
    };
    running.push(session);
    return session;
  }

  async function exit(session: Session) {
    expect(await session.stop()).toBe(0);
    running = running.filter((item) => item !== session);
  }

  function expectWorksAs(session: Session, email: string) {
    expect({ session: session.alias, account: vendor.accountOf(session.token) }).toEqual({ session: session.alias, account: email });
  }

  function savedToken(profile: LocalCLIProxyAPIProfileData) {
    return JSON.parse(readFileSync(join(TEST_HOME, ".claudex-switch", "cliproxyapi", profile.profileId, "plugin-auth.json"), "utf8")).auth.access;
  }

  const defaultAlias = () => JSON.parse(readFileSync(join(TEST_HOME, ".claude-profiles", "state.json"), "utf8")).active;

  // ---- 1. A running → add B: A and B both work ----

  test("1 add B while `A --run` runs: A keeps working as A, B works as B", async () => {
    await addAccount("a", "a@example.com");
    const a = await startRun("a");
    expectWorksAs(a, "a@example.com");
    await addAccount("b", "b@example.com");
    expectWorksAs(a, "a@example.com");
    expectWorksAs(await startRun("b"), "b@example.com");
  }, 60_000);

  // ---- 2. A running → refresh B: A unaffected ----

  test("2 refresh B while A runs: A unaffected, B restarts on its new login", async () => {
    await addAccount("a", "a@example.com");
    await addAccount("b", "b@example.com");
    const a = await startRun("a");
    await refreshAlias("b", "b@example.com");
    expectWorksAs(a, "a@example.com");
    const b = await startRun("b");
    expectWorksAs(b, "b@example.com");
    expect(b.token).toBe(savedToken(await profileOf("b")));
  }, 60_000);

  // ---- 3. A and B running → switch the default: both keep identity ----

  test("3 A and B running, default switched back and forth: both sessions keep their identity", async () => {
    await addAccount("a", "a@example.com");
    await addAccount("b", "b@example.com");
    const a = await startRun("a");
    const b = await startRun("b");
    await use("b");
    await use("a");
    await use("b");
    expectWorksAs(a, "a@example.com");
    expectWorksAs(b, "b@example.com");
  }, 60_000);

  // ---- 4. refresh B cancelled or signed in as someone else ----

  test("4 refresh B cancelled, or signed in to another account: B keeps its login and the default is unchanged", async () => {
    await addAccount("a", "a@example.com");
    await addAccount("b", "b@example.com");
    await use("a");
    const before = defaultAlias();
    const token = savedToken(await profileOf("b"));
    await expect(refreshAlias("b", "cancel")).rejects.toThrow();
    await expect(refreshAlias("b", "c@example.com")).rejects.toThrow("different account");
    expect(defaultAlias()).toBe(before);
    const b = await startRun("b");
    expect(b.token).toBe(token);
    expectWorksAs(b, "b@example.com");
  }, 60_000);

  // ---- 5. re-login while running → exit → restart ----

  test("5 A re-logs in while `A --run` runs: the running session keeps working, and a restart uses the new login, not the session's", async () => {
    await addAccount("a", "a@example.com");
    const a = await startRun("a");
    await refreshAlias("a", "a@example.com");
    expectWorksAs(a, "a@example.com");
    const renewed = savedToken(await profileOf("a"));
    expect(renewed).not.toBe(a.token);
    await exit(a);
    const restarted = await startRun("a");
    expect(restarted.token).toBe(renewed);
    expectWorksAs(restarted, "a@example.com");
  }, 60_000);
});

// Cursor through the local proxy (`--run --cliproxy claudecode`). Its plugin
// offers "cursor-agent's sign-in", which stores only a marker and, on every
// request, uses whatever account cursor-agent is signed in to at that moment.
// claudex-switch cannot see that token, so it cannot verify the alias still
// uses its own account; such a login must not exist (AGENTS.md rule 1).
describe("account flows (Cursor via proxy: identity)", () => {
  const { loginSubscriptionPlugin, subscriptionLoginMethods, listSubscriptionModels, hasSubscriptionLogin } =
    require("../src/providers/subscription-plugins") as typeof import("../src/providers/subscription-plugins");

  // A stand-in for the Cursor plugin: one browser login for account A, and
  // the cursor-agent reference, whose requests go out as whoever
  // cursor-agent is signed in to right now (`cursorAgentAccount`).
  let cursorAgentAccount = "a@example.com";
  const plugin = async () => ({
    auth: {
      provider: "cursor",
      methods: [
        { type: "oauth", label: "Browser login", authorize: async () => ({ callback: async () => ({ type: "success", access: "jwt-a", refresh: "rt-a", accountId: "a@example.com" }) }) },
        { type: "oauth", label: "Use cursor-agent's sign-in", authorize: async () => ({ callback: async () => ({ type: "success", access: "", refresh: "cursor-agent", accountId: cursorAgentAccount }) }) },
      ],
      loader: async () => ({}),
    },
    provider: {
      models: async (_provider: unknown, { auth }: { auth: { refresh?: string; access?: string } }) => ({
        [`model-as-${auth.refresh === "cursor-agent" ? cursorAgentAccount : "a@example.com"}`]: { name: "m" },
      }),
    },
  });

  beforeEach(async () => {
    expect(homedir()).toBe(TEST_HOME);
    expect(TEST_HOME).not.toBe(userInfo().homedir);
    await resetTestHome();
    cursorAgentAccount = "a@example.com";
  });

  test("proxy identity: the login choices never include a sign-in that follows cursor-agent's account", async () => {
    const dir = join(TEST_HOME, "cursor-login");
    mkdirSync(dir, { recursive: true });
    const labels = (await subscriptionLoginMethods(dir, "cursor", { pluginFactory: plugin as never })).map(({ label }) => label);
    expect(labels.some((label) => /cursor-agent/i.test(label))).toBe(false);
    expect(labels.some((label) => /browser/i.test(label))).toBe(true);
  });

  test("proxy identity: an alias saved earlier with cursor-agent's sign-in refuses requests after cursor-agent switches account", async () => {
    const dir = join(TEST_HOME, "cursor-follow");
    mkdirSync(dir, { recursive: true });
    // As saved by older versions: the reference only.
    writeFileSync(join(dir, "plugin-auth.json"), JSON.stringify({ version: 1, upstream: "cursor", auth: { type: "oauth", access: "", refresh: "cursor-agent" } }));
    cursorAgentAccount = "b@example.com"; // the user signs cursor-agent in to B

    const used = await listSubscriptionModels(dir, "cursor", { pluginFactory: plugin as never }).then(
      (models) => models.map(({ id }) => id),
      (err: Error) => err.message,
    );
    expect(String(used)).not.toContain("b@example.com");
    expect(String(used)).toMatch(/refresh/i);
    expect(await hasSubscriptionLogin(dir, "cursor")).toBe(false);
  });

  test("proxy identity: a browser login keeps sending as its own account", async () => {
    const dir = join(TEST_HOME, "cursor-browser");
    mkdirSync(dir, { recursive: true });
    const labels = (await subscriptionLoginMethods(dir, "cursor", { pluginFactory: plugin as never })).map(({ label }) => label);
    await loginSubscriptionPlugin(dir, "cursor", labels.findIndex((label) => /browser/i.test(label)), () => {}, { pluginFactory: plugin as never });
    cursorAgentAccount = "b@example.com";
    expect((await listSubscriptionModels(dir, "cursor", { pluginFactory: plugin as never })).map(({ id }) => id)).toEqual(["model-as-a@example.com"]);
  });
});
