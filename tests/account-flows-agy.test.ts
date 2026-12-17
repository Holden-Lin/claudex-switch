// Business-level account flows for Antigravity (AGENTS.md "Account invariants").
//
// Two ways to use an Antigravity alias, two separate logins:
// - native: `<alias> --run` starts `agy` on the alias's private file token
//   (tests/fixtures/fake-cli/agy plays agy and Google's authorization server);
// - proxy: `<alias> --run --cliproxy claudecode` starts Claude Code against the
//   alias's managed CLIProxyAPI (tests/fixtures/fake-cliproxyapi answers with
//   the account of the login it holds).
// Accounts are added through the production creator behind `add` /
// first-use `--cliproxy` (createCLIProxyClaudeAlias); sessions start through
// runAliasSession. Tests assert only which account a session sends requests
// as and whether it still can, never which files or commands were touched.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn, spawnSync } from "child_process";
import { readdirSync, readFileSync, writeFileSync } from "fs";
import { writeFileAtomicSync } from "./fixtures/atomic-json.mjs";
import { homedir, tmpdir, userInfo } from "os";
import { join } from "path";
import * as prompts from "@inquirer/prompts";
import { refresh } from "../src/commands/refresh";
import { use } from "../src/commands/use";
import { runAliasSession } from "../src/commands/run";
import { createCLIProxyClaudeAlias } from "../src/commands/cliproxy";
import { purgeAccount } from "../src/accounts/purge";
import { readState } from "../src/providers/claude/profiles";
import { ANTIGRAVITY_CATALOG, stopManagedCLIProxyAPI } from "../src/providers/cliproxyapi/managed";
import { CLAUDE_PROFILES_DIR, claudeProfileDataFile } from "../src/lib/paths";
import { TEST_HOME, resetTestHome } from "./helpers";

const FAKE_BIN = join(import.meta.dir, "fixtures", "fake-cli");
const PROXY_BINARY = join(import.meta.dir, "fixtures", "fake-cliproxyapi");
const options = { resolveBinary: async () => PROXY_BINARY, confirmRisk: async () => true };
const SETTLE_MS = ANTIGRAVITY_CATALOG.settleMs;

type Who = "A" | "B" | "C" | "P";
const email = (who: Who) => `${who.toLowerCase()}@example.com`;
type Login = Who | "cancel" | "quit" | { who: Who; noIdentity: true };

interface RequestResult {
  ok: boolean;
  reason?: string;
  tokenAccount?: string;
}
interface Session {
  label: string;
  request: () => Promise<RequestResult>;
  stop: () => Promise<void>;
}

class ExitError extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`);
  }
}

describe("Antigravity account flows", () => {
  let serverFile = "";
  let originalPath = "";
  let running: Session[] = [];
  let sessionCount = 0;

  const server = () => JSON.parse(readFileSync(serverFile, "utf-8"));
  const writeServer = (s: unknown) => writeFileAtomicSync(serverFile, JSON.stringify(s, null, 2));
  const queueLogin = (...items: Login[]) => {
    const s = server();
    s.logins.push(...items.map((item) =>
      typeof item === "object" ? { email: email(item.who), noIdentity: true }
        : item === "cancel" || item === "quit" ? item : { email: email(item) }));
    writeServer(s);
  };
  const advanceClock = (ms: number) => {
    const s = server();
    s.clock += ms;
    writeServer(s);
  };
  const sessionStarts = () => server().log.filter((e: { op: string }) => e.op === "session-start").length;

  // `add <alias>` → Antigravity (also first use of `--cliproxy`): creates the
  // alias with its proxy login; the proxy signs in as `who`.
  async function addAccount(alias: string, who: Who) {
    process.env.CLAUDEX_FAKE_AUTH_EMAIL = email(who);
    try {
      await createCLIProxyClaudeAlias(alias, "antigravity", options);
    } finally {
      delete process.env.CLAUDEX_FAKE_AUTH_EMAIL;
    }
  }

  // What `add` tells the user next: run `<alias> --run` and sign in through agy.
  async function addNativeAccount(alias: string, who: Who) {
    await addAccount(alias, who);
    queueLogin(who);
    await (await startNative(alias)).stop();
  }

  async function refreshNative(alias: string, login: Login) {
    queueLogin(login);
    await refresh(alias);
  }

  async function refreshProxy(alias: string, who: Who | "cancel") {
    if (who === "cancel") process.env.CLAUDEX_FAKE_LOGIN_EXIT = "1";
    else process.env.CLAUDEX_FAKE_AUTH_EMAIL = email(who);
    try {
      await refresh(alias, { cliproxy: true });
    } finally {
      delete process.env.CLAUDEX_FAKE_LOGIN_EXIT;
      delete process.env.CLAUDEX_FAKE_AUTH_EMAIL;
    }
  }

  function agyRequest(args: string[], env: NodeJS.ProcessEnv): RequestResult {
    const result = spawnSync("agy", [...args, "__request"], { env, encoding: "utf-8" });
    try {
      return JSON.parse(result.stdout.trim().split("\n").pop() ?? "");
    } catch {
      return { ok: false, reason: `no response: ${result.stderr}` };
    }
  }

  // `claudex-switch <alias> --run` (native agy), kept running until stop().
  async function startNative(alias: string): Promise<Session> {
    sessionCount += 1;
    const stopFile = join(TEST_HOME, `stop-session-${sessionCount}`);
    const before = sessionStarts();
    let launch = { args: [] as string[], env: {} as NodeJS.ProcessEnv };
    const done = runAliasSession(alias, [], ((command: string, args: string[], spawnOptions: { env?: NodeJS.ProcessEnv }) => {
      launch = { args, env: { ...(spawnOptions.env ?? process.env) } };
      return spawn(command, args, { stdio: "ignore", env: { ...launch.env, FAKE_SESSION_STOP: stopFile } });
    }) as never);
    const deadline = Date.now() + 10_000;
    while (sessionStarts() === before) {
      if (Date.now() > deadline) throw new Error(`${alias} --run did not start`);
      await Bun.sleep(10);
    }
    const session: Session = {
      label: `${alias} --run`,
      request: async () => agyRequest(launch.args, launch.env),
      stop: async () => {
        writeFileSync(stopFile, "");
        await done;
      },
    };
    running.push(session);
    return session;
  }

  // `agy` started in an ordinary terminal: the user's own global agy login.
  function plainAgyEnv(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    delete env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE;
    return env;
  }
  function plainAgy(): Session {
    return { label: "plain agy", request: async () => agyRequest([], plainAgyEnv()), stop: async () => {} };
  }
  function plainAgyLogin(who: Who) {
    queueLogin(who);
    expect(spawnSync("agy", [], { env: plainAgyEnv() }).status).toBe(0);
  }

  // `claudex-switch <alias> --run --cliproxy claudecode`, kept running until
  // stop(). A request is what Claude Code sends: to the base URL and key of
  // the settings it was launched with.
  async function startProxy(alias: string): Promise<Session> {
    let release!: () => void;
    let settings: { env: Record<string, string> } | undefined;
    const done = runAliasSession(alias, ["--cliproxy", "claudecode"], ((_command: string, args: string[]) => {
      settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1]!, "utf-8"));
      const proc = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      release = () => proc.kill("SIGTERM");
      return proc;
    }) as never);
    const deadline = Date.now() + 15_000;
    while (!settings) {
      if (Date.now() > deadline) throw new Error(`${alias} --run --cliproxy did not start`);
      await Bun.sleep(10);
    }
    const { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: key } = settings.env;
    const session: Session = {
      label: `${alias} --run --cliproxy claudecode`,
      request: async () => {
        try {
          const response = await fetch(`${baseUrl}/v1beta/models/claude-opus-5-5-high:streamGenerateContent`, {
            method: "POST",
            headers: { authorization: `Bearer ${key}` },
          });
          const text = await response.text();
          const account = text.match(/ACCOUNT:(\S+)/)?.[1];
          return account ? { ok: true, tokenAccount: account } : { ok: false, reason: `${response.status} ${text}` };
        } catch (err) {
          return { ok: false, reason: String(err) };
        }
      },
      stop: async () => {
        release();
        await done;
      },
    };
    running.push(session);
    return session;
  }

  async function expectWorksAs(session: Session, who: Who) {
    expect({ session: session.label, ...(await session.request()) }).toMatchObject({
      session: session.label,
      ok: true,
      tokenAccount: email(who),
    });
  }

  function localProfiles() {
    let names: string[] = [];
    try {
      names = readdirSync(CLAUDE_PROFILES_DIR());
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      try {
        const data = JSON.parse(readFileSync(claudeProfileDataFile(name), "utf-8"));
        return data.type === "local-cliproxyapi" ? [data] : [];
      } catch {
        return [];
      }
    });
  }

  beforeEach(async () => {
    // Never run these against a real home or a real agy login.
    expect(TEST_HOME.startsWith(tmpdir())).toBe(true);
    expect(homedir()).toBe(TEST_HOME);
    expect(TEST_HOME).not.toBe(userInfo().homedir);
    await resetTestHome();
    serverFile = join(TEST_HOME, "fake-agy-server.json");
    writeServer({ clock: 0, seq: 0, grants: {}, logins: [], log: [] });
    process.env.FAKE_AGY_SERVER = serverFile;
    originalPath = process.env.PATH ?? "";
    process.env.PATH = `${FAKE_BIN}:${originalPath}`;
    process.env.CLAUDEX_DISABLE_AUTO_UPDATE = "1";
    delete process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE;
    ANTIGRAVITY_CATALOG.settleMs = 0;
    running = [];
    // "Save a login whose account cannot be confirmed?" — no.
    spyOn(prompts, "confirm").mockImplementation((async () => false) as never);
    spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new ExitError(code);
    }) as never);
  });

  afterEach(async () => {
    for (const session of running) await session.stop().catch(() => {});
    for (const data of localProfiles()) await stopManagedCLIProxyAPI(data).catch(() => {});
    process.env.PATH = originalPath;
    delete process.env.FAKE_AGY_SERVER;
    ANTIGRAVITY_CATALOG.settleMs = SETTLE_MS;
    (prompts.confirm as unknown as { mockRestore?: () => void }).mockRestore?.();
    (process.exit as unknown as { mockRestore?: () => void }).mockRestore?.();
    await resetTestHome();
  });

  // ---- native agy (`<alias> --run`) ----

  test("native 1 add B: a running `A --run` and the user's plain agy keep their accounts; B works", async () => {
    plainAgyLogin("P"); // the user's own agy login
    const plain = plainAgy();
    await addNativeAccount("a", "A");
    const runA = await startNative("a");
    await expectWorksAs(runA, "A");

    await addNativeAccount("b", "B");

    await expectWorksAs(runA, "A");
    await expectWorksAs(await startNative("b"), "B");
    await expectWorksAs(plain, "P");
  });

  test("native 2 refresh B: a running `A --run` and a running `B --run` keep working; B restarts as B", async () => {
    await addNativeAccount("a", "A");
    await addNativeAccount("b", "B");
    const runA = await startNative("a");
    const runB = await startNative("b");

    await refreshNative("b", "B");

    await expectWorksAs(runA, "A");
    await expectWorksAs(runB, "B");
    await expectWorksAs(await startNative("b"), "B");
    await expectWorksAs(await startNative("a"), "A");
  });

  test("native 3 A and B running, global default switched back and forth: both keep their account", async () => {
    plainAgyLogin("P");
    await addNativeAccount("a", "A");
    await addNativeAccount("b", "B");
    await addNativeAccount("c", "C");
    const runA = await startNative("a");
    const runB = await startNative("b");

    for (const alias of ["c", "b", "a", "c"]) {
      await use(alias);
      await expectWorksAs(runA, "A");
      await expectWorksAs(runB, "B");
    }
    // `use` switches Claude Code's default, never the user's own agy login.
    await expectWorksAs(plainAgy(), "P");
  });

  test("native 4a refresh B cancelled or quit without signing in: B keeps its login, the default is unchanged, and nothing reports success", async () => {
    await addNativeAccount("a", "A");
    await addNativeAccount("b", "B");
    await use("a");
    const defaultBefore = (await readState()).active;
    const runB = await startNative("b");
    const out = spyOn(console, "log");
    const seen = out.mock.calls.length; // the spy may already exist with other files' output
    try {
      await expect(refreshNative("b", "cancel")).rejects.toThrow(ExitError);
      await expect(refreshNative("b", "quit")).rejects.toThrow(ExitError);
      expect(out.mock.calls.slice(seen).flat().join("\n")).not.toContain("is ready");
    } finally {
      out.mockRestore();
    }

    await expectWorksAs(runB, "B");
    await expectWorksAs(await startNative("b"), "B");
    expect((await readState()).active).toBe(defaultBefore);
  });

  test("native 4b refresh B signed in as someone else, or with a login that names no account: B keeps its login", async () => {
    await addNativeAccount("a", "A");
    await addNativeAccount("b", "B");
    await use("a");
    const defaultBefore = (await readState()).active;
    const runB = await startNative("b");

    await expect(refreshNative("b", "C")).rejects.toThrow(ExitError);
    // A login that names no account cannot be checked; the user declines.
    await expect(refreshNative("b", { who: "C", noIdentity: true })).rejects.toThrow(ExitError);

    await expectWorksAs(runB, "B");
    await expectWorksAs(await startNative("b"), "B");
    expect((await readState()).active).toBe(defaultBefore);
  });

  test("native 5 rotation inside `A --run`, exit, restart; then refresh A: no rotated-out token comes back", async () => {
    await addNativeAccount("a", "A");
    await addNativeAccount("b", "B");
    const runA = await startNative("a");

    advanceClock(2 * 3600_000); // access token expired → the session rotates
    await expectWorksAs(runA, "A");
    await runA.stop();
    advanceClock(2 * 3600_000);
    await expectWorksAs(await startNative("a"), "A");

    await refreshNative("a", "A");
    advanceClock(2 * 3600_000);
    await expectWorksAs(await startNative("a"), "A");
  });

  test("native purge B while `B --run` is running is refused and B keeps working", async () => {
    await addNativeAccount("a", "A");
    await addNativeAccount("b", "B");
    const runB = await startNative("b");

    await expect(purgeAccount("b")).rejects.toThrow();

    await expectWorksAs(runB, "B");
    await runB.stop();
    await purgeAccount("b"); // allowed once the session has ended
    await expectWorksAs(await startNative("a"), "A");
  });

  // ---- Claude Code through the alias's proxy (`--run --cliproxy claudecode`) ----

  test("proxy 1+2 add B and refresh B while `A --cliproxy` runs: A keeps A, B works as B", async () => {
    await addAccount("a", "A");
    const runA = await startProxy("a");
    await expectWorksAs(runA, "A");

    await addAccount("b", "B");
    await refreshProxy("b", "B");

    await expectWorksAs(runA, "A");
    await expectWorksAs(await startProxy("b"), "B");
  });

  test("proxy 3 A and B running, global default switched back and forth: both keep their account", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await addAccount("c", "C");
    const runA = await startProxy("a");
    const runB = await startProxy("b");

    for (const alias of ["c", "a", "c"]) {
      await use(alias);
      await expectWorksAs(runA, "A");
      await expectWorksAs(runB, "B");
    }
  });

  test("proxy 4 refresh B cancelled or signed in as someone else: B keeps its login and the default is unchanged", async () => {
    await addAccount("a", "A");
    await addAccount("b", "B");
    await use("a");
    const defaultBefore = (await readState()).active;

    await expect(refreshProxy("b", "cancel")).rejects.toThrow(ExitError);
    await expect(refreshProxy("b", "C")).rejects.toThrow(ExitError);

    await expectWorksAs(await startProxy("b"), "B");
    expect((await readState()).active).toBe(defaultBefore);
  });
});
