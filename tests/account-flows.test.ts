// Business-level account flows (AGENTS.md "Account invariants").
//
// These tests drive the real entry points (add / refresh / use / --run) against
// a fake `claude` CLI and a fake authorization server
// (tests/fixtures/fake-cli/claude) and assert only what a user would see:
// which account each running session actually sends requests as, and whether
// it still can. They must not assert how the code gets there (which commands
// it runs, which files it touches); keep them unchanged across refactors.
//
// Each test runs once with the macOS Keychain layout (test keychain shim, the
// production layout on macOS) and once with the file layout (Linux/Windows,
// where an alias's snapshot and its --run store are one file).
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn, spawnSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { writeFileAtomicSync } from "./fixtures/atomic-json.mjs";
import { homedir, tmpdir, userInfo } from "os";
import { dirname, join } from "path";
import * as prompts from "@inquirer/prompts";
import { add } from "../src/commands/add";
import { refresh } from "../src/commands/refresh";
import { use } from "../src/commands/use";
import { runAliasSession } from "../src/commands/run";
import { createClaudeApiKeyAccount } from "../src/accounts/create";
import { TEST_HOME, resetTestHome } from "./helpers";
import { loadAliases } from "../src/alias/store";
import { SETTINGS_FILE, claudeProfileAccountFile, codexAccountAuthFile } from "../src/lib/paths";
import { withJsonLock } from "../src/lib/fs";
import { PROBE_ALIAS, stagedLoginProbe } from "../scripts/verify-claude-staged-login";

const FAKE_BIN = join(import.meta.dir, "fixtures", "fake-cli");

type Who = "A" | "B" | "C";
const account = (n: string) => ({
  accountUuid: `uuid-${n}`,
  emailAddress: `${n}@example.com`,
  organizationUuid: `org-${n}`,
  sub: "max",
});
const ACCOUNTS: Record<Who, ReturnType<typeof account>> = {
  A: account("a"),
  B: account("b"),
  C: account("c"),
};
const email = (who: Who) => ACCOUNTS[who].emailAddress;

interface RequestResult {
  ok: boolean;
  reason?: string;
  tokenAccount?: string;
  shownAccount?: string | null;
  tokenOrg?: string;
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

const SESSION_ENV = ["CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_CONFIG_DIR"] as const;
const modes = process.platform === "darwin" ? (["keychain", "file"] as const) : (["file"] as const);

describe.each(modes)("account flows (%s credential layout)", (mode) => {
  let serverFile = "";
  let originalPath = "";
  let running: Session[] = [];
  let sessionCount = 0;

  const server = () => JSON.parse(readFileSync(serverFile, "utf-8"));
  const writeServer = (s: unknown) => writeFileAtomicSync(serverFile, JSON.stringify(s, null, 2));
  type LoginItem = Who | "cancel" | { who: Who; omit: "all" | "org" };
  const queueLogin = (...items: LoginItem[]) => {
    const s = server();
    s.logins.push(...items.map((item) =>
      item === "cancel" ? item : typeof item === "string" ? ACCOUNTS[item] : { ...ACCOUNTS[item.who], omit: item.omit }));
    writeServer(s);
  };
  const advanceClock = (ms: number) => {
    const s = server();
    s.clock += ms;
    writeServer(s);
  };

  // Run a claudex-switch command from a shell, optionally one opened inside a
  // running session (which inherits that session's private store env).
  async function inShell<T>(session: Session | null, fn: () => Promise<T>): Promise<T> {
    const saved = SESSION_ENV.map((key) => [key, process.env[key]] as const);
    for (const key of SESSION_ENV) {
      if (session?.env[key]) process.env[key] = session.env[key];
      else delete process.env[key];
    }
    try {
      return await fn();
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  async function addAccount(alias: string, who: Who, from: Session | null = null) {
    queueLogin(who);
    await inShell(from, () => add(alias));
  }

  async function refreshAlias(alias: string, login: LoginItem, from: Session | null = null) {
    queueLogin(login);
    await inShell(from, () => refresh(alias));
  }

  // `claude` started in an ordinary terminal: reads the global store.
  function plainSession(): Session {
    const env = { ...process.env };
    for (const key of SESSION_ENV) delete env[key];
    return { label: "plain claude", env, stop: async () => {} };
  }

  // `claudex-switch <alias> --run`, kept running until stop().
  async function startRun(alias: string): Promise<Session> {
    sessionCount += 1;
    const stopFile = join(TEST_HOME, `stop-session-${sessionCount}`);
    const before = server().log.filter((e: { op: string }) => e.op === "session-start").length;
    let env: NodeJS.ProcessEnv = {};
    const done = runAliasSession(alias, [], ((command: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      env = { ...(options.env ?? process.env) };
      return spawn(command, args, { stdio: "ignore", env: { ...env, FAKE_SESSION_STOP: stopFile } });
    }) as never);
    const deadline = Date.now() + 10_000;
    while (server().log.filter((e: { op: string }) => e.op === "session-start").length === before) {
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

  function request(session: Session): RequestResult {
    const result = spawnSync("claude", ["__request"], { env: session.env, encoding: "utf-8" });
    try {
      return JSON.parse(result.stdout.trim().split("\n").pop() ?? "");
    } catch {
      return { ok: false, reason: `no response: ${result.stderr}` };
    }
  }

  function expectWorksAs(session: Session, who: Who) {
    const result = request(session);
    expect({ session: session.label, ...result }).toMatchObject({
      session: session.label,
      ok: true,
      tokenAccount: email(who),
      shownAccount: email(who),
    });
  }

  beforeEach(async () => {
    // Never run these against a real home or a real credential store.
    expect(TEST_HOME.startsWith(tmpdir())).toBe(true);
    expect(homedir()).toBe(TEST_HOME);
    expect(TEST_HOME).not.toBe(userInfo().homedir);
    await resetTestHome();
    serverFile = join(TEST_HOME, "fake-auth-server.json");
    writeServer({ clock: 0, seq: 0, grants: {}, logins: [], revokeOnRelogin: true, log: [] });
    process.env.FAKE_CLAUDE_SERVER = serverFile;
    originalPath = process.env.PATH ?? "";
    process.env.PATH = `${FAKE_BIN}:${originalPath}`;
    process.env.CLAUDEX_DISABLE_AUTO_UPDATE = "1";
    for (const key of SESSION_ENV) delete process.env[key];
    if (mode === "file") process.env.CLAUDEX_FORCE_FILE_CREDENTIALS = "1";
    else delete process.env.CLAUDEX_FORCE_FILE_CREDENTIALS;
    running = [];

    spyOn(prompts, "select").mockImplementation((async () => "claude-oauth") as never);
    // "Save this session as the new account?" — the user is adding a
    // different account, so never import the current one.
    spyOn(prompts, "confirm").mockImplementation((async () => false) as never);
    spyOn(prompts, "input").mockImplementation((async () => "") as never);
    spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new ExitError(code);
    }) as never);
  });

  afterEach(async () => {
    for (const session of running) await session.stop().catch(() => {});
    process.env.PATH = originalPath;
    delete process.env.FAKE_CLAUDE_SERVER;
    delete process.env.CLAUDEX_FORCE_FILE_CREDENTIALS;
    (prompts.select as unknown as { mockRestore?: () => void }).mockRestore?.();
    (prompts.confirm as unknown as { mockRestore?: () => void }).mockRestore?.();
    (prompts.input as unknown as { mockRestore?: () => void }).mockRestore?.();
    (process.exit as unknown as { mockRestore?: () => void }).mockRestore?.();
  });

  // ---- 1. A running → add B: A and B both work ----

  test("1a add B: a running `A --run` keeps sending requests as A (added from inside it and from another terminal)", async () => {
    await addAccount("a", "A");
    await use("a");
    const runA = await startRun("a");
    expectWorksAs(runA, "A");

    await addAccount("b", "B", runA); // a shell inside A's session
    await addAccount("c", "C"); // an ordinary terminal

    expectWorksAs(runA, "A");
    expectWorksAs(await startRun("b"), "B");
    expectWorksAs(await startRun("c"), "C");
  });

  test("1b add B: alias A still works when started again afterwards", async () => {
    await addAccount("a", "A");
    await use("a");
    await addAccount("b", "B");

    expectWorksAs(await startRun("a"), "A");
    await use("a");
    expectWorksAs(plainSession(), "A");
  });

  test("1c add B: a plain `claude` session on the default account A stays A", async () => {
    await addAccount("a", "A");
    await use("a");
    const plain = plainSession();
    expectWorksAs(plain, "A");

    await addAccount("b", "B");

    expectWorksAs(plain, "A");
  });

  test("1d add an API-key account: a plain `claude` session on the default account A stays A", async () => {
    await addAccount("a", "A");
    await use("a");
    const plain = plainSession();
    const runA = await startRun("a");

    // The creator shared by `add` and the web page.
    await createClaudeApiKeyAccount({ alias: "relay", apiKey: "sk-relay-test", baseUrl: "https://relay.example.com" });

    expectWorksAs(plain, "A");
    expectWorksAs(runA, "A");
  });

  test("1e real-account probe (scripts/verify-claude-staged-login.ts) in a second HOME sharing the Keychain logs in fresh and never uses the first HOME's login", async () => {
    if (mode !== "keychain") return; // the file layout has no shared backend
    const shared = join(mkdtempSync(join(tmpdir(), "claudex-shared-keychain-")), "keychain.json");
    process.env.FAKE_KEYCHAIN_FILE = shared;
    await addAccount("a", "A");
    await use("a"); // the first HOME's global login is A, in the shared backend
    const plainA = plainSession();
    expectWorksAs(plainA, "A");

    const home2 = mkdtempSync(join(tmpdir(), "claudex-probe-home-"));
    const saved = { HOME: process.env.HOME, CLAUDEX_TEST_HOME: process.env.CLAUDEX_TEST_HOME };
    process.env.HOME = home2;
    process.env.CLAUDEX_TEST_HOME = home2;
    try {
      queueLogin("B"); // the dedicated test account
      const account = await stagedLoginProbe();
      expect(account?.emailAddress).toBe(email("B"));
      expectWorksAs(await startRun(PROBE_ALIAS), "B");
    } finally {
      process.env.HOME = saved.HOME;
      process.env.CLAUDEX_TEST_HOME = saved.CLAUDEX_TEST_HOME;
      delete process.env.FAKE_KEYCHAIN_FILE;
    }
    expectWorksAs(plainA, "A");
  });

  test("1f import the current plain login as an alias: default settings unchanged; after rotation and a switch the alias still works", async () => {
    // The user logged in with plain `claude` before ever using claudex-switch.
    queueLogin("A");
    expect(spawnSync("claude", ["auth", "login"], { env: plainSession().env }).status).toBe(0);
    mkdirSync(dirname(SETTINGS_FILE()), { recursive: true });
    writeFileSync(SETTINGS_FILE(), JSON.stringify({ model: "original-model" }));
    const plain = plainSession();

    (prompts.confirm as unknown as { mockImplementation: (f: () => Promise<boolean>) => void })
      .mockImplementation(async () => true); // "Save this session as the new account?"
    await add("imp");

    expect(JSON.parse(readFileSync(SETTINGS_FILE(), "utf-8")).model).toBe("original-model");
    expectWorksAs(plain, "A");

    advanceClock(2 * 3600_000);
    expectWorksAs(plain, "A"); // rotates the global copy
    (prompts.confirm as unknown as { mockImplementation: (f: () => Promise<boolean>) => void })
      .mockImplementation(async () => false);
    await addAccount("b", "B");
    await use("b"); // must fold the rotated global copy back into imp
    expectWorksAs(await startRun("imp"), "A");
  });

  // ---- 2. A running → refresh B: A unaffected ----

  test("2a refresh B: a running `A --run` is unaffected (refreshed from inside it and from another terminal)", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    const runA = await startRun("a");

    await refreshAlias("b", "B", runA);
    await refreshAlias("b", "B");

    expectWorksAs(runA, "A");
    expectWorksAs(await startRun("b"), "B");
  });

  test("2b refresh B: a plain `claude` session on the default account A stays A", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    const plain = plainSession();

    await refreshAlias("b", "B");

    expectWorksAs(plain, "A");
    expectWorksAs(await startRun("b"), "B");
  });

  // ---- 3. A and B running → switch the global account ----

  test("3 A and B running, global default switched back and forth: both sessions keep their identity", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await addAccount("c", "C");
    await use("a");
    const runA = await startRun("a");
    const runB = await startRun("b");

    for (const alias of ["c", "b", "a", "c"]) {
      await use(alias);
      expectWorksAs(runA, "A");
      expectWorksAs(runB, "B");
    }
    // An explicit `use` is the one operation allowed to retarget plain sessions.
    expectWorksAs(plainSession(), "C");
  });

  // ---- 4. refresh B → cancel login ----

  test("4 refresh B cancelled: B keeps its valid grant and the default account is unchanged", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    const runB = await startRun("b");

    await expect(refreshAlias("b", "cancel")).rejects.toThrow(ExitError);
    // Signing in as somebody else is refused the same way.
    await expect(refreshAlias("b", "C")).rejects.toThrow(ExitError);

    expectWorksAs(runB, "B");
    expectWorksAs(await startRun("b"), "B");
    expectWorksAs(plainSession(), "A");
  });

  test("4b refresh B whose login cannot be identified (no or partial account metadata): B keeps its grant", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    const runB = await startRun("b");

    // Somebody else's login with no account metadata at all.
    await expect(refreshAlias("b", { who: "C", omit: "all" })).rejects.toThrow(ExitError);
    // B's own email but the organization missing: cannot prove it is B's org.
    await expect(refreshAlias("b", { who: "B", omit: "org" })).rejects.toThrow(ExitError);

    expectWorksAs(runB, "B");
    expectWorksAs(await startRun("b"), "B");
    expectWorksAs(plainSession(), "A");
  });

  test("4d refresh of a legacy alias with no recorded account commits only after the user confirms", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    rmSync(claudeProfileAccountFile("b")); // aliases imported before account.json existed

    await expect(refreshAlias("b", "C")).rejects.toThrow(ExitError); // user answers no
    // A legacy alias shows no account; what matters is whose grant it sends with.
    expect(request(await startRun("b"))).toMatchObject({ ok: true, tokenAccount: email("B") });
    expectWorksAs(plainSession(), "A");
  });

  test("4c add whose login cannot be identified saves nothing", async () => {
    await addAccount("a", "A");
    await use("a");
    queueLogin({ who: "C", omit: "all" });
    await expect(add("c")).rejects.toThrow(ExitError);
    expect((await loadAliases()).aliases.map((entry) => entry.alias)).toEqual(["a"]);
    expectWorksAs(plainSession(), "A");
  });

  // ---- 5. token rotation → exit → restart ----

  test("5a rotation inside `A --run`, exit, restart: no dead token comes back (--run and plain)", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    const runA = await startRun("a");

    advanceClock(2 * 3600_000); // access token expired → the session rotates
    expectWorksAs(runA, "A");
    await runA.stop(); // exit folds the rotated token back

    expectWorksAs(await startRun("a"), "A");
    await use("a"); // already the default: must not keep a rotated-out copy
    expectWorksAs(plainSession(), "A");
    await use("b");
    await use("a");
    advanceClock(2 * 3600_000);
    expectWorksAs(plainSession(), "A");
  });

  test("5c rotation inside `A --run`, exit, switch the default away: A restarts with the rotated token", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    const runA = await startRun("a");

    advanceClock(2 * 3600_000);
    expectWorksAs(runA, "A");
    await runA.stop();
    await use("b"); // folds the global copy of A (older than the run's) back

    advanceClock(2 * 3600_000);
    expectWorksAs(await startRun("a"), "A");
    await use("a");
    expectWorksAs(plainSession(), "A");
  });

  test("5d rotation inside `A --run` while A is the default: after the run exits, a plain session on A keeps working", async () => {
    await addAccount("a", "A");
    await use("a");
    const plain = plainSession();
    const runA = await startRun("a");

    advanceClock(2 * 3600_000);
    expectWorksAs(runA, "A"); // rotates; the global copy's refresh token is now dead
    await runA.stop();

    advanceClock(2 * 3600_000);
    expectWorksAs(plain, "A"); // re-reads the global store and must find a live token
  });

  test("5b rotation in a plain session, switch away and back, restart: no dead token comes back", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");

    advanceClock(2 * 3600_000);
    expectWorksAs(plainSession(), "A"); // rotates the global copy
    await use("b");
    advanceClock(2 * 3600_000);
    expectWorksAs(await startRun("a"), "A");
    await use("a");
    expectWorksAs(plainSession(), "A");
  });
});

// ---- Codex: the same rules, through a fake `codex` (tests/fixtures/fake-cli/codex) ----

describe("account flows (codex)", () => {
  let serverFile = "";
  let originalPath = "";
  let running: Session[] = [];
  let sessionCount = 0;
  const CODEX = {
    A: { userId: "user-a", accountId: "acct-a", email: "a@example.com" },
    B: { userId: "user-b", accountId: "acct-b", email: "b@example.com" },
    // The same login as A in a second organization.
    A2: { userId: "user-a", accountId: "acct-a2", email: "a@example.com" },
  } as const;
  type CodexWho = keyof typeof CODEX;

  const server = () => JSON.parse(readFileSync(serverFile, "utf-8"));
  const writeServer = (s: unknown) => writeFileAtomicSync(serverFile, JSON.stringify(s, null, 2));
  const advanceClock = (ms: number) => {
    const s = server();
    s.clock += ms;
    writeServer(s);
  };

  const queueCodexLogin = (who: CodexWho | "cancel") => {
    const s = server();
    s.codexLogins.push(who === "cancel" ? who : CODEX[who]);
    writeServer(s);
  };

  async function addCodex(alias: string, who: CodexWho) {
    queueCodexLogin(who);
    await add(alias);
  }

  async function refreshCodex(alias: string, who: CodexWho | "cancel") {
    queueCodexLogin(who);
    await refresh(alias);
  }

  function plainCodex(): Session {
    const env = { ...process.env };
    delete env.CODEX_HOME;
    return { label: "plain codex", env, stop: async () => {} };
  }

  async function startRun(alias: string): Promise<Session> {
    sessionCount += 1;
    const stopFile = join(TEST_HOME, `stop-codex-${sessionCount}`);
    const starts = () => server().log.filter((e: { op: string }) => e.op === "session-start").length;
    const before = starts();
    let env: NodeJS.ProcessEnv = {};
    const done = runAliasSession(alias, [], ((command: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      env = { ...(options.env ?? process.env) };
      return spawn(command, args, { stdio: "ignore", env: { ...env, FAKE_SESSION_STOP: stopFile } });
    }) as never);
    const deadline = Date.now() + 10_000;
    while (starts() === before) {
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

  function expectWorksAs(session: Session, who: CodexWho) {
    const result = spawnSync("codex", ["__request"], { env: session.env, encoding: "utf-8" });
    let parsed: RequestResult;
    try {
      parsed = JSON.parse(result.stdout.trim().split("\n").pop() ?? "");
    } catch {
      parsed = { ok: false, reason: `no response: ${result.stderr}` };
    }
    expect({ session: session.label, ...parsed }).toMatchObject({
      session: session.label,
      ok: true,
      tokenAccount: CODEX[who].email,
      tokenOrg: CODEX[who].accountId,
    });
  }

  beforeEach(async () => {
    expect(TEST_HOME.startsWith(tmpdir())).toBe(true);
    expect(homedir()).toBe(TEST_HOME);
    expect(TEST_HOME).not.toBe(userInfo().homedir);
    await resetTestHome();
    serverFile = join(TEST_HOME, "fake-auth-server.json");
    writeServer({ clock: 0, grants: {}, logins: [], codexGrants: {}, codexLogins: [], log: [] });
    process.env.FAKE_CLAUDE_SERVER = serverFile;
    originalPath = process.env.PATH ?? "";
    process.env.PATH = `${FAKE_BIN}:${originalPath}`;
    process.env.CLAUDEX_DISABLE_AUTO_UPDATE = "1";
    delete process.env.CODEX_HOME;
    running = [];
    spyOn(prompts, "select").mockImplementation((async (options: { message: string }) =>
      options.message.includes("type of account") ? "codex-chatgpt" : undefined) as never);
    spyOn(prompts, "confirm").mockImplementation((async () => false) as never);
    spyOn(prompts, "input").mockImplementation((async (options: { message: string }) =>
      options.message.includes("model") ? "gpt-test" : "") as never);
    spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new ExitError(code);
    }) as never);
  });

  afterEach(async () => {
    for (const session of running) await session.stop().catch(() => {});
    process.env.PATH = originalPath;
    delete process.env.FAKE_CLAUDE_SERVER;
    (prompts.select as unknown as { mockRestore?: () => void }).mockRestore?.();
    (prompts.confirm as unknown as { mockRestore?: () => void }).mockRestore?.();
    (prompts.input as unknown as { mockRestore?: () => void }).mockRestore?.();
    (process.exit as unknown as { mockRestore?: () => void }).mockRestore?.();
  });

  test("codex 1 add B: plain `codex` and `A --run` on the default account A stay A", async () => {
    await addCodex("a", "A");
    await use("a");
    const plain = plainCodex();
    const runA = await startRun("a");
    expectWorksAs(plain, "A");

    await addCodex("b", "B");

    expectWorksAs(plain, "A");
    expectWorksAs(runA, "A");
    expectWorksAs(await startRun("b"), "B");
  });

  test("codex 2 refresh B while A runs (default and private), and refresh A while A runs: every session keeps working as itself", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const plain = plainCodex();
    const runA = await startRun("a");
    const runB = await startRun("b");

    await refreshCodex("b", "B");
    expectWorksAs(runA, "A");
    expectWorksAs(plain, "A");
    expectWorksAs(runB, "B");

    await refreshCodex("a", "A"); // the running A session keeps its own grant
    advanceClock(2 * 3600_000);
    expectWorksAs(runA, "A");
    expectWorksAs(plain, "A");
    await runA.stop();
    expectWorksAs(await startRun("a"), "A");
    expectWorksAs(await startRun("b"), "B");
  });

  test("codex 4 refresh B cancelled or signed in as somebody else: B keeps its grant, default unchanged", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const runB = await startRun("b");

    await expect(refreshCodex("b", "cancel")).rejects.toThrow(ExitError);
    await expect(refreshCodex("b", "A")).rejects.toThrow(ExitError);

    expectWorksAs(runB, "B");
    expectWorksAs(await startRun("b"), "B");
    expectWorksAs(plainCodex(), "A");
  });

  test("codex same-alias processes observe each other's rotated token; a second launch never replaces live auth", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const first = await startRun("b");
    const authPath = join(first.env.CODEX_HOME!, "auth.json");
    advanceClock(2 * 3600_000);
    expectWorksAs(first, "B");
    const rotated = readFileSync(authPath, "utf8");
    const inode = statSync(authPath).ino;
    const second = await startRun("b");
    expect(second.env.CODEX_HOME).toBe(first.env.CODEX_HOME);
    expect(readFileSync(authPath, "utf8")).toBe(rotated);
    expect(statSync(authPath).ino).toBe(inode);
    expectWorksAs(second, "B");
    advanceClock(2 * 3600_000);
    expectWorksAs(second, "B");
    expectWorksAs(first, "B");
  });

  test("codex refresh B publishes the new grant only to B; A snapshot, run home and global bytes stay unchanged", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    const runA = await startRun("a");
    await use("a");
    const runB = await startRun("b");
    const pathsA = [
      codexAccountAuthFile(`${CODEX.A.userId}::${CODEX.A.accountId}`),
      join(runA.env.CODEX_HOME!, "auth.json"),
      join(TEST_HOME, ".codex", "auth.json"),
    ];
    const before = pathsA.map((path) => readFileSync(path, "utf8"));
    const bPath = join(runB.env.CODEX_HOME!, "auth.json");
    const oldB = readFileSync(bPath, "utf8");
    await refreshCodex("b", "B");
    expect(pathsA.map((path) => readFileSync(path, "utf8"))).toEqual(before);
    const savedB = readFileSync(codexAccountAuthFile(`${CODEX.B.userId}::${CODEX.B.accountId}`), "utf8");
    expect(readFileSync(bPath, "utf8")).toBe(savedB);
    expect(savedB).not.toBe(oldB);
    expectWorksAs(runA, "A");
    expectWorksAs(runB, "B");
  });

  test("codex refresh A does not retarget B selected while A's browser login was pending", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const barrier = join(TEST_HOME, "finish-codex-login");
    writeServer({ ...server(), codexLoginBarrier: barrier });
    const pending = refreshCodex("a", "A");
    try {
      const deadline = Date.now() + 5000;
      while (!server().log.some((entry: { op: string }) => entry.op === "login-waiting")) {
        if (Date.now() > deadline) throw new Error("fake login did not reach its barrier");
        await Bun.sleep(10);
      }
      await use("b");
      const pathB = join(TEST_HOME, ".codex", "auth.json");
      const before = readFileSync(pathB, "utf8");
      writeFileSync(barrier, "");
      await pending;
      expect(readFileSync(pathB, "utf8")).toBe(before);
      expectWorksAs(plainCodex(), "B");
    } finally {
      writeFileSync(barrier, "");
      await pending;
    }
  });

  test.each([null, "refresh", "HTTP 403 Forbidden", "authorization service unavailable"])("codex list access-only quota (%s) keeps the running grant and renders quota or usage n/a", async (failure) => {
    await addCodex("b", "B");
    const runB = await startRun("b");
    const authPath = join(runB.env.CODEX_HOME!, "auth.json");
    const before = readFileSync(authPath, "utf8");
    const grants = JSON.stringify(server().codexGrants);
    writeServer({ ...server(), codexQuotaFailure: failure });
    const lines: string[] = [];
    const log = spyOn(console, "log").mockImplementation((...values) => { lines.push(values.join(" ")); });
    try {
      const { list } = await import("../src/commands/list");
      await list({ json: true });
      const row = JSON.parse(lines.join("\n")).accounts[0];
      expect(row.usage?.fiveHourUsedPercent ?? null).toBe(failure ? null : 25);
      lines.length = 0;
      await list();
    } finally {
      log.mockRestore();
    }
    expect(lines.join("\n")).toContain(failure ? "usage n/a" : "75%");
    expect(lines.join("\n")).not.toContain("login expired");
    expect(server().log).toContainEqual({ op: "quota-access-only", cli: "codex", hasAuthFile: false });
    expect(JSON.stringify(server().codexGrants)).toBe(grants);
    expect(readFileSync(authPath, "utf8")).toBe(before);
    expectWorksAs(runB, "B");
  });

  test("codex 3 A running privately while the default switches: A keeps its identity", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("b");
    const runA = await startRun("a");
    for (const alias of ["a", "b", "a", "b"]) {
      await use(alias);
      expectWorksAs(runA, "A");
    }
  });

  test("codex 3b plain `codex` and default `A --run` alive together: rotation on either side keeps both working", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const plain = plainCodex();
    const runA = await startRun("a"); // A is the default: one shared login copy
    expectWorksAs(plain, "A");
    expectWorksAs(runA, "A");

    advanceClock(2 * 3600_000);
    expectWorksAs(runA, "A"); // the session rotates A
    expectWorksAs(plain, "A");
    advanceClock(2 * 3600_000);
    expectWorksAs(plain, "A"); // plain codex rotates A
    expectWorksAs(runA, "A");

    await runA.stop();
    expectWorksAs(plain, "A");
    await use("b"); // folds the latest global copy of A into its snapshot
    await use("a");
    expectWorksAs(plain, "A");
    expectWorksAs(await startRun("a"), "A");
  });

  test("codex 3c `use B` while default `A --run` is alive is refused; --force switches and the session follows, as warned", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const plain = plainCodex();
    const runA = await startRun("a");

    await expect(use("b")).rejects.toThrow(ExitError);
    expectWorksAs(runA, "A");
    expectWorksAs(plain, "A");
    expectWorksAs(await startRun("b"), "B"); // a private run of B is unaffected
    await use("a"); // not a switch: allowed

    await use("b", { force: true });
    expectWorksAs(plain, "B");
    expectWorksAs(runA, "B"); // the session reads ~/.codex, as the warning said
    await runA.stop();

    await use("a"); // no session left on the default: no refusal
    expectWorksAs(plain, "A");
    expectWorksAs(await startRun("b"), "B");

    // A launcher that died without releasing its lease does not block `use`.
    const leases = join(homedir(), ".claudex-switch", "codex-default-sessions");
    mkdirSync(leases, { recursive: true });
    const stale = join(leases, "stale.json");
    writeFileSync(stale, JSON.stringify({ alias: "a", accountKey: "x", pid: 2 ** 22 + 7, startedAt: "", cwd: "" }));
    await use("b");
    expect(existsSync(stale)).toBe(false);
    expectWorksAs(plain, "B");
  });

  test("codex 3d default `a --run` started from inside `b --run` (its CODEX_HOME inherited) works as A", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const runB = await startRun("b"); // private home, exported to its shells
    process.env.CODEX_HOME = runB.env.CODEX_HOME;
    let runA: Session;
    try {
      runA = await startRun("a"); // typed in a shell of the B session
    } finally {
      delete process.env.CODEX_HOME;
    }
    expectWorksAs(runA, "A");
    expectWorksAs(runB, "B");
    expectWorksAs(plainCodex(), "A");
  });

  test("codex 4b refresh A signing in to the organization already saved as A2: both aliases keep their own grants", async () => {
    await addCodex("a", "A");
    await addCodex("a2", "A2");
    await use("a");
    const runA2 = await startRun("a2");

    await expect(refreshCodex("a", "A2")).rejects.toThrow(ExitError);

    expectWorksAs(runA2, "A2");
    expectWorksAs(await startRun("a2"), "A2");
    expectWorksAs(await startRun("a"), "A");
    expectWorksAs(plainCodex(), "A");
  });

  test("codex 5b `list` refreshes quota while `B --run` is running on the same token: the session keeps working", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const runB = await startRun("b");
    advanceClock(2 * 3600_000); // B's access token is due for a refresh

    // The usage refresh `list` runs, with the app-server replaced by the fake
    // codex on a throw-away CODEX_HOME holding the given copy (as Codex does).
    const reader = async (auth: unknown) => {
      const home = mkdtempSync(join(tmpdir(), "codex-usage-"));
      writeFileSync(join(home, "auth.json"), JSON.stringify(auth));
      spawnSync("codex", ["__request"], { env: { ...process.env, CODEX_HOME: home } });
      return { response: {}, refreshedAuth: JSON.parse(readFileSync(join(home, "auth.json"), "utf-8")) };
    };
    const { fetchCodexUsage } = await import("../src/providers/codex/usage");
    const accountKey = `${CODEX.B.userId}::${CODEX.B.accountId}`;
    await fetchCodexUsage(accountKey, false, reader as never);

    expectWorksAs(runB, "B");
    await runB.stop();
    expectWorksAs(await startRun("b"), "B");
  });

  test("codex 5c `list` refreshes the default account's quota: a newer run slot wins over a lagging global copy, a newer global copy wins over the snapshot", async () => {
    const { fetchCodexUsage } = await import("../src/providers/codex/usage");
    const { readAccountAuth, readActiveAuth } = await import("../src/providers/codex/auth");
    const keyA = `${CODEX.A.userId}::${CODEX.A.accountId}`;
    // The quota read returns the copy it was given (no refresh needed).
    const unchanged = async (auth: unknown) => ({ response: {}, refreshedAuth: auth });

    // Global lags: A rotated in its run slot after A became the default.
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("b");
    const runA = await startRun("a"); // private run home
    await use("a");
    advanceClock(2 * 3600_000);
    expectWorksAs(runA, "A"); // rotates in the run slot; ~/.codex keeps the old copy
    await fetchCodexUsage(keyA, true, unchanged as never);
    const runSlot = JSON.parse(readFileSync(join(runA.env.CODEX_HOME!, "auth.json"), "utf-8"));
    expect((await readAccountAuth(keyA))?.last_refresh).toBe(runSlot.last_refresh);
    expect((await readActiveAuth())?.last_refresh).toBe(runSlot.last_refresh);
    expectWorksAs(plainCodex(), "A");
    expectWorksAs(runA, "A");
    await runA.stop();

    // Contrast: plain `codex` rotated the global copy past the snapshot.
    advanceClock(2 * 3600_000);
    expectWorksAs(plainCodex(), "A");
    const global = await readActiveAuth();
    expect(global?.last_refresh).not.toBe(runSlot.last_refresh);
    await fetchCodexUsage(keyA, true, unchanged as never);
    expect((await readAccountAuth(keyA))?.last_refresh).toBe(global?.last_refresh);
    expect((await readActiveAuth())?.last_refresh).toBe(global?.last_refresh);
    expectWorksAs(plainCodex(), "A");
    await use("b");
    await use("a");
    expectWorksAs(plainCodex(), "A");
  });

  test("codex 5d private `A --run` outlives `use a`, rotates, exits: plain `codex` works as A with no further use / list", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("b");
    const runA = await startRun("a"); // not the default: private run home
    await use("a");
    advanceClock(2 * 3600_000);
    expectWorksAs(runA, "A"); // rotates in the run home; ~/.codex keeps the old copy
    await runA.stop();
    expectWorksAs(plainCodex(), "A");
  });

  test("codex 5e private `A --run` exits after plain `codex` refreshed the default copy itself: the global copy is kept", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("b");
    const runA = await startRun("a");
    await use("a"); // global and run home now hold the same version
    advanceClock(2 * 3600_000);
    const plain = plainCodex();
    expectWorksAs(plain, "A"); // plain codex rotates ~/.codex; the run home's copy is now dead
    const { readActiveAuth } = await import("../src/providers/codex/auth");
    const global = await readActiveAuth();
    await runA.stop(); // the run never refreshed: nothing newer to hand over
    expect((await readActiveAuth())?.last_refresh).toBe(global?.last_refresh);
    expectWorksAs(plain, "A");
  });

  test("codex restarting private B after plain Codex rotated B while default uses the newer snapshot", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const runB = await startRun("b");
    const authPath = join(runB.env.CODEX_HOME!, "auth.json");
    const oldAuth = readFileSync(authPath, "utf8");
    await runB.stop();
    await use("b");
    advanceClock(2 * 3600_000);
    expectWorksAs(plainCodex(), "B");
    await use("a");
    const newSnapshot = readFileSync(codexAccountAuthFile(`${CODEX.B.userId}::${CODEX.B.accountId}`), "utf8");
    expect(newSnapshot).not.toBe(oldAuth);
    expect(readFileSync(authPath, "utf8")).toBe(oldAuth);
    const restarted = await startRun("b");
    expectWorksAs(restarted, "B");
    expect(readFileSync(authPath, "utf8")).toBe(newSnapshot);
    expectWorksAs(plainCodex(), "A");
  });

  test("codex startup waiting for its auth lock keeps the rotated token and lock when the previous session exits", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("a");
    const first = await startRun("b");
    const authPath = join(first.env.CODEX_HOME!, "auth.json");
    const { pending, rotated, inode } = await withJsonLock(authPath, async () => {
      const pending = startRun("b");
      await Bun.sleep(100);
      advanceClock(2 * 3600_000);
      expectWorksAs(first, "B");
      await first.stop();
      expect(existsSync(join(TEST_HOME, ".codex", "auth.json.lock"))).toBe(false);
      return { pending, rotated: readFileSync(authPath, "utf8"), inode: statSync(authPath).ino };
    });
    const second = await pending;
    expect(readFileSync(authPath, "utf8")).toBe(rotated);
    expect(statSync(authPath).ino).toBe(inode);
    expectWorksAs(second, "B");
  });

  test("codex 5 rotation inside `A --run` while A became the default, exit, switch away and back: no dead token comes back", async () => {
    await addCodex("a", "A");
    await addCodex("b", "B");
    await use("b");
    const runA = await startRun("a");
    await use("a");

    advanceClock(2 * 3600_000);
    expectWorksAs(runA, "A"); // the session rotates A
    await use("a"); // a rotated copy now exists; `use` must pick it
    await runA.stop();
    await use("b"); // must not fold the global copy over the newer snapshot
    await use("a");

    expectWorksAs(plainCodex(), "A");
    expectWorksAs(await startRun("a"), "A");
  });
});
