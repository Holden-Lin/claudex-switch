// Business-level account flows for OpenCode (AGENTS.md "Account invariants").
//
// Drives the real entry points (add / refresh / use / --run / purge) against a
// fake `opencode` CLI and fake OpenCode Go / Console accounts
// (tests/fixtures/fake-cli/opencode), and asserts only what a user would see:
// which account each running session sends requests as, whether it still
// can, and which alias is the default. Keep them unchanged across refactors.
//
// Go API keys run against both OpenCode families: V1 injects the key per
// process; V2 keeps it in an alias-private SQLite store. Console
// subscriptions (browser login) exist only on V2.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn, spawnSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir, tmpdir, userInfo } from "os";
import { dirname, join } from "path";
import * as prompts from "@inquirer/prompts";
import { add } from "../src/commands/add";
import { refresh } from "../src/commands/refresh";
import { use } from "../src/commands/use";
import { runAliasSession } from "../src/commands/run";
import { purgeAccount } from "../src/accounts/purge";
import { loadAliases } from "../src/alias/store";
import { readOpenCodeState } from "../src/providers/opencode/profiles";
import { OPENCODE_GLOBAL_AUTH_FILE } from "../src/lib/paths";
import { TEST_HOME, resetTestHome } from "./helpers";

const FAKE_BIN = join(import.meta.dir, "fixtures", "fake-cli");
const originalFetch = globalThis.fetch;

type Who = "A" | "B" | "C";
const email = (who: Who) => `${who.toLowerCase()}@example.com`;

interface RequestResult {
  ok: boolean;
  reason?: string;
  account?: string;
  key?: string;
}
interface Session {
  label: string;
  env: NodeJS.ProcessEnv;
  stop: () => Promise<void>;
}

class ExitError extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`);
  }
}

function harness(version: string) {
  let serverFile = "";
  let originalPath = "";
  let running: Session[] = [];
  let sessionCount = 0;
  const passwords: string[] = [];
  let accountType = "opencode-go";

  const server = () => JSON.parse(readFileSync(serverFile, "utf-8"));
  const updateServer = (fn: (s: any) => void) => {
    const s = server();
    fn(s);
    writeFileSync(serverFile, JSON.stringify(s, null, 2));
  };

  // A Go API key the fake Go server accepts as `who`.
  const issueKey = (key: string, who: Who) => updateServer((s) => { s.goKeys[key] = email(who); });
  const revokeKey = (key: string) => updateServer((s) => { delete s.goKeys[key]; });

  async function startRun(alias: string): Promise<Session> {
    sessionCount += 1;
    const stopFile = join(TEST_HOME, `stop-opencode-${sessionCount}`);
    const stateFile = join(TEST_HOME, `state-opencode-${sessionCount}`);
    const started = () => server().log.filter((e: { op: string }) => e.op === "session-start").length;
    const before = started();
    let env: NodeJS.ProcessEnv = {};
    let exited: number | undefined;
    const done = runAliasSession(alias, ["--model", "opencode-go/kimi-k3"], ((command: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      env = { ...(options.env ?? process.env), FAKE_SESSION_STATE: stateFile };
      return spawn(command, args, { stdio: "ignore", env: { ...env, FAKE_SESSION_STOP: stopFile } });
    }) as never).then((code) => { exited = code; return code; });
    const deadline = Date.now() + 30_000;
    while (started() === before) {
      if (exited !== undefined) throw new Error(`${alias} --run exited with ${exited} before starting`);
      if (Date.now() > deadline) throw new Error(`${alias} --run did not start`);
      await Bun.sleep(10);
    }
    const session: Session = {
      label: `${alias} --run`,
      env,
      stop: async () => {
        writeFileSync(stopFile, "");
        await done;
      },
    };
    running.push(session);
    return session;
  }

  // `opencode` started in an ordinary terminal: the user's own login.
  function plainSession(): Session {
    sessionCount += 1;
    const stateFile = join(TEST_HOME, `state-opencode-${sessionCount}`);
    const env = { ...process.env, FAKE_SESSION_STATE: stateFile };
    spawnSync("opencode", ["--auto"], { env, stdio: "ignore" });
    return { label: "plain opencode", env, stop: async () => {} };
  }

  function request(session: Session, rotate = false): RequestResult {
    const result = spawnSync("opencode", ["__request", ...(rotate ? ["--rotate"] : [])], { env: session.env, encoding: "utf-8" });
    try {
      return JSON.parse(result.stdout.trim().split("\n").pop() ?? "");
    } catch {
      return { ok: false, reason: `no response: ${result.stderr}` };
    }
  }

  function expectWorksAs(session: Session, who: Who) {
    expect({ session: session.label, ...request(session) }).toMatchObject({
      session: session.label,
      ok: true,
      account: email(who),
    });
  }

  async function defaultAlias(): Promise<string | null> {
    const active = (await readOpenCodeState()).active;
    const entry = (await loadAliases()).aliases.find((item) =>
      item.target.provider === "opencode" && item.target.profileId === active);
    return entry?.alias ?? null;
  }

  // `add` with the Go key prompt (V2) or the TUI's /connect (V1).
  async function addGo(alias: string, key: string) {
    accountType = "opencode-go";
    if (version.startsWith("2.")) passwords.push(key);
    else updateServer((s) => s.tuiActions.push({ connect: key }));
    await add(alias);
  }

  async function addConsole(alias: string, who: Who) {
    accountType = "opencode-subscription";
    updateServer((s) => s.consoleLogins.push({ account: `acct-${who}`, org: `org-${who}`, email: email(who) }));
    await add(alias);
  }

  // Go usage, Go catalog, Console status/config; loopback goes to the fake server.
  function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    const bearer = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
    const s = server();
    if (url.href === "https://opencode.ai/zen/go/v1/usage") {
      return Promise.resolve(s.goKeys[bearer] ? Response.json({}) : new Response("", { status: 401 }));
    }
    if (url.href === "https://opencode.ai/zen/go/v1/models") {
      return Promise.resolve(Response.json({ data: s.consoleModels.map((id: string) => ({ id })) }));
    }
    if (url.pathname === "/console/api/go/status") {
      const grant = Object.values(s.consoleGrants).find((g: any) => g.access === bearer) as any;
      if (!grant) return Promise.resolve(new Response("", { status: 401 }));
      return Promise.resolve(Response.json({ access: {
        endsAt: "2099-01-01T00:00:00Z",
        meters: { fiveHour: { limitMicroCents: "100", usedMicroCents: grant.email === email("A") ? "10" : "20", resetsAt: null } },
      } }));
    }
    if (url.pathname === "/console/api/v2/config") {
      return Promise.resolve(Response.json({ providers: { "opencode-go": { models: {} } } }));
    }
    return Promise.resolve(new Response("", { status: 503 }));
  }

  beforeEach(async () => {
    // Never run these against a real home or a real OpenCode store.
    expect(TEST_HOME.startsWith(tmpdir())).toBe(true);
    expect(homedir()).toBe(TEST_HOME);
    expect(TEST_HOME).not.toBe(userInfo().homedir);
    await resetTestHome();
    serverFile = join(TEST_HOME, "fake-opencode-server.json");
    writeFileSync(serverFile, JSON.stringify({
      version, goKeys: {}, consoleGrants: {}, tuiActions: [], consoleLogins: [], consoleModels: ["kimi-k3"], log: [],
    }));
    process.env.FAKE_OPENCODE_SERVER = serverFile;
    originalPath = process.env.PATH ?? "";
    process.env.PATH = `${FAKE_BIN}:${originalPath}`;
    process.env.CLAUDEX_DISABLE_AUTO_UPDATE = "1";
    delete process.env.OPENCODE_AUTH_CONTENT;
    delete process.env.OPENCODE_CONFIG_CONTENT;
    running = [];
    passwords.length = 0;
    globalThis.fetch = fakeFetch as typeof fetch;

    spyOn(prompts, "select").mockImplementation((async (options: { message: string }) =>
      options.message.includes("type of account") ? accountType : undefined) as never);
    // "Save a private copy of the current OpenCode login?": the user is adding
    // a different account.
    spyOn(prompts, "confirm").mockImplementation((async () => false) as never);
    spyOn(prompts, "password").mockImplementation((async () => {
      const next = passwords.shift();
      if (next === undefined) throw new Error("no key queued");
      return next;
    }) as never);
    spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new ExitError(code);
    }) as never);
    spyOn(console, "log").mockImplementation(() => {});
    spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const session of running) await session.stop().catch(() => {});
    globalThis.fetch = originalFetch;
    process.env.PATH = originalPath;
    delete process.env.FAKE_OPENCODE_SERVER;
    (prompts.select as any).mockRestore?.();
    (prompts.confirm as any).mockRestore?.();
    (prompts.password as any).mockRestore?.();
    (process.exit as any).mockRestore?.();
    (console.log as any).mockRestore?.();
    (console.error as any).mockRestore?.();
  });

  return {
    server, updateServer, issueKey, revokeKey, startRun, plainSession, request, expectWorksAs,
    defaultAlias, addGo, addConsole, passwords,
    setAccountType: (value: string) => { accountType = value; },
  };
}

// ---- Go API keys (V1 and V2) ----

describe.each([["V1", "1.18.30"], ["V2", "2.0.32"]] as const)("account flows (opencode Go key, %s)", (family, version) => {
  const h = harness(version);
  const v2 = family === "V2";

  // Refresh B with a new key: the V2 prompt, or the V1 TUI's /connect.
  async function refreshGo(alias: string, key: string) {
    if (v2) h.passwords.push(key);
    else h.updateServer((s) => s.tuiActions.push({ connect: key }));
    await refresh(alias);
  }

  test("1 add B: a running `A --run` keeps working as A; B works as B; the default stays A", async () => {
    h.issueKey("key-a", "A");
    h.issueKey("key-b", "B");
    await h.addGo("go-a", "key-a");
    await use("go-a");
    const a = await h.startRun("go-a");
    await h.addGo("go-b", "key-b");
    h.expectWorksAs(a, "A");
    h.expectWorksAs(await h.startRun("go-b"), "B");
    expect(await h.defaultAlias()).toBe("go-a");
  });

  test("2 refresh B: a running `A --run` is unaffected; B restarts with its new key", async () => {
    h.issueKey("key-a", "A");
    h.issueKey("key-b", "B");
    h.issueKey("key-b2", "B");
    await h.addGo("go-a", "key-a");
    await h.addGo("go-b", "key-b");
    const a = await h.startRun("go-a");
    await refreshGo("go-b", "key-b2");
    h.expectWorksAs(a, "A");
    h.revokeKey("key-b");
    h.expectWorksAs(await h.startRun("go-b"), "B");
  });

  test("3 A and B running, default switched back and forth: both keep their identity; a plain `opencode` keeps its own login", async () => {
    h.issueKey("key-a", "A");
    h.issueKey("key-b", "B");
    h.issueKey("key-c", "C");
    mkdirSync(dirname(OPENCODE_GLOBAL_AUTH_FILE()), { recursive: true });
    writeFileSync(OPENCODE_GLOBAL_AUTH_FILE(), JSON.stringify({ "opencode-go": { type: "api", key: "key-c" } }));
    await h.addGo("go-a", "key-a");
    await h.addGo("go-b", "key-b");
    const a = await h.startRun("go-a");
    const b = await h.startRun("go-b");
    for (const alias of ["go-b", "go-a", "go-b"]) {
      await use(alias);
      h.expectWorksAs(a, "A");
      h.expectWorksAs(b, "B");
      if (!v2) h.expectWorksAs(h.plainSession(), "C");
    }
  });

  test("4 refresh B cancelled or rejected: B keeps its working key and the default is unchanged", async () => {
    h.issueKey("key-a", "A");
    h.issueKey("key-b", "B");
    await h.addGo("go-a", "key-a");
    await h.addGo("go-b", "key-b");
    await use("go-a");
    if (v2) {
      // Three rejected keys end the prompt without saving anything.
      h.passwords.push("bad-1", "bad-2", "bad-3");
      await expect(refresh("go-b")).rejects.toThrow(ExitError);
    } else {
      // The TUI is closed without /connect; /connect then a crash; the Go
      // connection removed in the TUI.
      for (const action of ["cancel", { connect: "key-other", exit: 1 }, { disconnect: true }]) {
        h.updateServer((s) => s.tuiActions.push(action));
        await expect(refresh("go-b")).rejects.toThrow(ExitError);
        expect(await h.defaultAlias()).toBe("go-a");
        h.expectWorksAs(await h.startRun("go-b"), "B");
      }
    }
    expect(await h.defaultAlias()).toBe("go-a");
    h.expectWorksAs(await h.startRun("go-b"), "B");
  });

  test("4b refresh B succeeds: the default account is unchanged", async () => {
    h.issueKey("key-a", "A");
    h.issueKey("key-b", "B");
    h.issueKey("key-b2", "B");
    await h.addGo("go-a", "key-a");
    await h.addGo("go-b", "key-b");
    await use("go-a");
    await refreshGo("go-b", "key-b2");
    expect(await h.defaultAlias()).toBe("go-a");
  });

  test("5 a second `A --run`, also after A's key was replaced: the first session keeps working", async () => {
    h.issueKey("key-a", "A");
    h.issueKey("key-a2", "A");
    await h.addGo("go-a", "key-a");
    const first = await h.startRun("go-a");
    const second = await h.startRun("go-a");
    h.expectWorksAs(first, "A");
    await refreshGo("go-a", "key-a2");
    const third = await h.startRun("go-a");
    h.expectWorksAs(first, "A");
    h.expectWorksAs(second, "A");
    expect(h.request(third)).toMatchObject({ ok: true, key: "key-a2" });
    // All closed: the next start still works and uses the current key.
    for (const session of [first, second, third]) await session.stop();
    h.revokeKey("key-a");
    expect(h.request(await h.startRun("go-a"))).toMatchObject({ ok: true, key: "key-a2" });
  });

  test("6 purge A while `A --run` runs: the running session keeps working (V2 refuses until it exits)", async () => {
    h.issueKey("key-a", "A");
    await h.addGo("go-a", "key-a");
    const a = await h.startRun("go-a");
    if (v2) {
      await expect(purgeAccount("go-a")).rejects.toThrow("running");
      expect((await loadAliases()).aliases.map((item) => item.alias)).toEqual(["go-a"]);
      h.expectWorksAs(a, "A");
      await a.stop();
      await purgeAccount("go-a");
    } else {
      // V1 hands the key to the session at launch; the profile is not read again.
      await purgeAccount("go-a");
      h.expectWorksAs(a, "A");
    }
    expect((await loadAliases()).aliases).toEqual([]);
  });
});

// ---- Console subscription (browser login, V2 only) ----

describe("account flows (opencode Console subscription)", () => {
  const h = harness("2.0.32");

  async function refreshConsole(alias: string, login: Who | "cancel") {
    h.updateServer((s) => s.consoleLogins.push(login === "cancel" ? login
      : { account: `acct-${login}`, org: `org-${login}`, email: email(login) }));
    await refresh(alias);
  }

  test("console 1 add B: a running `A --run` keeps working as A; B works as B; the default stays A", async () => {
    await h.addConsole("sub-a", "A");
    await use("sub-a");
    const a = await h.startRun("sub-a");
    await h.addConsole("sub-b", "B");
    h.expectWorksAs(a, "A");
    h.expectWorksAs(await h.startRun("sub-b"), "B");
    expect(await h.defaultAlias()).toBe("sub-a");
  });

  test("console 2+3 refresh B and switch the default while A and B run: both keep their identity", async () => {
    await h.addConsole("sub-a", "A");
    await h.addConsole("sub-b", "B");
    const a = await h.startRun("sub-a");
    await refreshConsole("sub-b", "B");
    h.expectWorksAs(a, "A");
    const b = await h.startRun("sub-b");
    for (const alias of ["sub-b", "sub-a"]) {
      await use(alias);
      h.expectWorksAs(a, "A");
      h.expectWorksAs(b, "B");
    }
  });

  test("console 4 refresh B cancelled or signed in as someone else: B keeps its grant; the default is unchanged", async () => {
    await h.addConsole("sub-a", "A");
    await h.addConsole("sub-b", "B");
    await use("sub-a");
    for (const login of ["cancel", "A", "C"] as const) {
      await expect(refreshConsole("sub-b", login)).rejects.toThrow(ExitError);
      expect(await h.defaultAlias()).toBe("sub-a");
      // A running subscription session holds its account until it exits.
      const b = await h.startRun("sub-b");
      h.expectWorksAs(b, "B");
      await b.stop();
    }
    await refreshConsole("sub-b", "B");
    expect(await h.defaultAlias()).toBe("sub-a");
    h.expectWorksAs(await h.startRun("sub-b"), "B");
  });

  test("console 5 rotation inside `A --run`, exit, restart: the rotated token is used, never the dead one", async () => {
    await h.addConsole("sub-a", "A");
    const first = await h.startRun("sub-a");
    expect(h.request(first, true)).toMatchObject({ ok: true, account: email("A") });
    await first.stop();
    h.expectWorksAs(await h.startRun("sub-a"), "A");
  });
});
