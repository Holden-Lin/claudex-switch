// Business-level account flows for OpenCode (AGENTS.md "Account invariants").
//
// Drives the real entry points (add / refresh / use / --run / purge) against a
// fake `opencode` CLI and fake OpenCode Go / Console accounts
// (tests/fixtures/fake-cli/opencode), and asserts only what a user would see:
// which account each running session sends requests as, whether it still
// can, and which alias is the default. Keep them unchanged across refactors.
// Each sequence starts several CLI/broker processes; its explicit 30s budget
// covers the whole flow rather than Bun's default 5s for an individual test.
//
// Go API keys run against both OpenCode families: V1 injects the key per
// process; V2 keeps it in an alias-private SQLite store. Console
// subscriptions (browser login) exist only on V2.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn, spawnSync } from "child_process";
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { writeFileAtomicSync } from "./fixtures/atomic-json.mjs";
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
import { OPENCODE_GLOBAL_AUTH_FILE, openCodeProfileV2DatabaseFile, openCodeProfileV2RuntimeDir } from "../src/lib/paths";
import { readPinnedConsoleCredential } from "../src/providers/opencode/console";
import { stopConsoleProxy } from "../src/providers/opencode/console-proxy";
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
  let consoleAuth: ReturnType<typeof Bun.spawn>;

  const server = () => JSON.parse(readFileSync(serverFile, "utf-8"));
  const updateServer = (fn: (s: any) => void) => {
    const s = server();
    fn(s);
    writeFileAtomicSync(serverFile, JSON.stringify(s, null, 2));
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
      if (exited !== undefined) throw new Error(`${alias} --run exited with ${exited} before starting: ${(console.error as any).mock.calls.flat().join(" ")}`);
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
    writeFileAtomicSync(serverFile, JSON.stringify({
      version, goKeys: {}, consoleGrants: {}, tuiActions: [], consoleLogins: [], consoleModels: ["kimi-k3"], log: [],
    }));
    process.env.FAKE_OPENCODE_SERVER = serverFile;
    originalPath = process.env.PATH ?? "";
    process.env.PATH = `${FAKE_BIN}:${originalPath}`;
    consoleAuth = Bun.spawn([process.execPath, join(FAKE_BIN, "opencode"), "__console-auth-server"], { env: process.env, stdout: "pipe", stderr: "ignore" });
    const reader = consoleAuth.stdout.getReader();
    const ready = await reader.read();
    reader.releaseLock();
    process.env.FAKE_CONSOLE_URL = new TextDecoder().decode(ready.value).trim();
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
    for (const entry of (await loadAliases()).aliases) {
      if (entry.target.provider === "opencode") await stopConsoleProxy(entry.target.profileId);
    }
    consoleAuth.kill();
    await consoleAuth.exited;
    delete process.env.FAKE_CONSOLE_URL;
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
  }, 30_000);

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
  }, 30_000);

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
  }, 30_000);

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
  }, 30_000);

  test("4b refresh B succeeds: the default account is unchanged", async () => {
    h.issueKey("key-a", "A");
    h.issueKey("key-b", "B");
    h.issueKey("key-b2", "B");
    await h.addGo("go-a", "key-a");
    await h.addGo("go-b", "key-b");
    await use("go-a");
    await refreshGo("go-b", "key-b2");
    expect(await h.defaultAlias()).toBe("go-a");
  }, 30_000);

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
  }, 30_000);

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
  }, 30_000);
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
  }, 30_000);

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
  }, 30_000);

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
  }, 30_000);

  test("console 5 rotation inside `A --run`, exit, restart: the rotated token is used, never the dead one", async () => {
    await h.addConsole("sub-a", "A");
    const first = await h.startRun("sub-a");
    expect(h.request(first, true)).toMatchObject({ ok: true, account: email("A") });
    await first.stop();
    h.expectWorksAs(await h.startRun("sub-a"), "A");
  }, 30_000);

  test("console 6 three windows of A stay independent when the first exits; quota works and refresh/purge name the owner", async () => {
    await h.addConsole("sub-a", "A");
    const first = await h.startRun("sub-a");
    const second = await h.startRun("sub-a");
    const third = await h.startRun("sub-a");
    for (const session of [first, second, third]) h.expectWorksAs(session, "A");
    const entry = (await loadAliases()).aliases.find((item) => item.alias === "sub-a")!;
    if (entry.target.provider !== "opencode") throw new Error("Expected OpenCode account");
    const { fetchOpenCodeConsoleUsage, loginOpenCodeConsole } = await import("../src/providers/opencode/console");
    const { getOpenCodeProfileData } = await import("../src/providers/opencode/profiles");
    expect((await fetchOpenCodeConsoleUsage(entry.target.profileId)).usage?.fiveHourUsedPercent).toBe(10);
    await expect(loginOpenCodeConsole(entry.target.profileId, await getOpenCodeProfileData(entry.target.profileId)))
      .rejects.toThrow(`PID ${process.pid}`);
    await expect(purgeAccount("sub-a")).rejects.toThrow(`PID ${process.pid}`);
    await first.stop();
    h.expectWorksAs(second, "A");
    h.expectWorksAs(third, "A");
    await second.stop();
    await third.stop();
    await purgeAccount("sub-a");
    expect((await loadAliases()).aliases).toEqual([]);
  }, 30_000);

  test("console 7 broker persists before reply, coalesces old tokens, rejects stale native writes, restarts and restores the original issuer", async () => {
    await h.addConsole("sub-a", "A");
    const entry = (await loadAliases()).aliases.find((item) => item.alias === "sub-a")!;
    if (entry.target.provider !== "opencode") throw new Error("Expected OpenCode account");
    const id = entry.target.profileId;
    const original = await readPinnedConsoleCredential(id);
    let refresh = original.value.refresh, access = original.value.access, exchanges = 0, fail = false, redirect = false;
    const controls: { path: string; bearer: string | null }[] = [];
    const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/auth/device/token") {
        const body = await request.json();
        if (fail) { fail = false; return new Response("", { status: 503 }); }
        expect(body.refresh_token).toBe(refresh);
        exchanges++;
        refresh = `broker-refresh-${exchanges}`; access = `broker-access-${exchanges}`;
        await Bun.sleep(100);
        return Response.json({ access_token: access, refresh_token: refresh, expires_in: 3600, org_id: null });
      }
      controls.push({ path, bearer: request.headers.get("authorization") });
      if (redirect) return Response.redirect(`${upstream.url}forbidden`, 302);
      if (path === "/api/go/status") return Response.json({ access: { endsAt: "2099-01-01T00:00:00Z" } });
      return Response.json({ providers: { "opencode-go": { models: {} } } });
    } });
    try {
      const db = new Database(openCodeProfileV2DatabaseFile(id));
      const initial = { ...original.value, expires: 1, metadata: { ...original.value.metadata, server: upstream.url.toString().replace(/\/$/, "") } };
      db.query("UPDATE credential SET value=? WHERE id=?").run(JSON.stringify(initial), original.id);
      const first = await h.startRun("sub-a");
      const endpoint = (await readPinnedConsoleCredential(id)).value.metadata.server;
      const exchange = (token = original.value.refresh) => originalFetch(`${endpoint}/auth/device/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", refresh_token: token, client_id: "opencode-cli" }) });
      const responses = await Promise.all([exchange(), exchange(), exchange()]);
      expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
      expect(exchanges).toBe(1);
      for (const response of responses) expect((await response.json()).refresh_token).toBe(refresh);
      expect((await readPinnedConsoleCredential(id)).value.refresh).toBe(refresh);
      // Replay a delayed native writer after the durable result was returned.
      db.query("UPDATE credential SET value=? WHERE id=?").run(JSON.stringify(initial), original.id);
      expect((await readPinnedConsoleCredential(id)).value.refresh).toBe(refresh);
      expect((await exchange()).status).toBe(200);
      expect(exchanges).toBe(1);
      const forbidden = await originalFetch(`${endpoint}/api/inference/go`, { headers: { authorization: `Bearer ${access}` } });
      expect(forbidden.status).toBe(404);
      expect(controls.some((item) => item.path.includes("inference"))).toBe(false);
      expect((await originalFetch(`${endpoint}/api/v2/config`, { headers: { authorization: `Bearer ${access}`, "x-org-id": original.value.metadata.orgID } })).status).toBe(200);
      expect(controls.at(-1)).toEqual({ path: "/api/v2/config", bearer: `Bearer ${access}` });
      redirect = true;
      expect((await originalFetch(`${endpoint}/api/v2/config`)).status).toBe(503);
      expect(controls.some((item) => item.path === "/forbidden")).toBe(false);
      redirect = false;

      const statePath = join(openCodeProfileV2RuntimeDir(id), "console-proxy.json");
      const terminated = JSON.parse(readFileSync(statePath, "utf8"));
      process.kill(terminated.pid, "SIGTERM");
      for (let attempt = 0; attempt < 100; attempt++) {
        try { process.kill(terminated.pid, 0); } catch { break; }
        await Bun.sleep(20);
      }
      expect((await readPinnedConsoleCredential(id)).value.metadata.server).toBe(endpoint);
      expect((db.query("SELECT count(*) AS n FROM claudex_console_token").get() as { n: number }).n).toBe(1);
      const afterTerm = await h.startRun("sub-a");
      expect(JSON.parse(readFileSync(statePath, "utf8")).pid).not.toBe(terminated.pid);
      await afterTerm.stop();
      const oldState = JSON.parse(readFileSync(statePath, "utf8"));
      process.kill(oldState.pid, "SIGKILL");
      const expired = { ...(await readPinnedConsoleCredential(id)).value, expires: 1 };
      db.transaction(() => {
        db.query("UPDATE claudex_console_token SET value=? WHERE id=?").run(JSON.stringify(expired), original.id);
        db.query("UPDATE credential SET value=? WHERE id=?").run(JSON.stringify(expired), original.id);
      })();
      const workingPath = process.env.PATH;
      try {
        process.env.PATH = FAKE_BIN;
        expect(await runAliasSession("sub-a", [], (() => { throw new Error("Must not start native without broker"); }) as never,
          () => ({ major: 2, minor: 0, patch: 32, raw: "2.0.32" }))).toBe(1);
        expect((console.error as any).mock.calls.flat().join(" ")).toContain("Direct upstream refresh is disabled");
      } finally { process.env.PATH = workingPath; }
      const second = await h.startRun("sub-a");
      expect((await readPinnedConsoleCredential(id)).value.metadata.server).toBe(endpoint);
      expect(JSON.parse(readFileSync(statePath, "utf8")).pid).not.toBe(oldState.pid);
      fail = true;
      const beforeFailure = exchanges;
      expect((await exchange(refresh)).status).toBe(503);
      expect((await readPinnedConsoleCredential(id)).value.refresh).toBe(refresh);
      expect((await exchange(refresh)).status).toBe(200);
      expect(exchanges).toBe(beforeFailure + 1);
      expect((await readPinnedConsoleCredential(id)).value.refresh).toBe(refresh);
      await first.stop();
      expect((await exchange()).status).toBe(200);
      await second.stop();
      for (let attempt = 0; attempt < 100 && (await readPinnedConsoleCredential(id)).value.metadata.claudexUpstream; attempt++) await Bun.sleep(50);
      const restored = (await readPinnedConsoleCredential(id)).value;
      expect(restored.metadata.server).toBe(initial.metadata.server);
      expect(restored.metadata.claudexUpstream).toBeUndefined();
      expect(restored.refresh).toBe(refresh);
      db.close();
    } finally { upstream.stop(true); }
  }, 30_000);
});
