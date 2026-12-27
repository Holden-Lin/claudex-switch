import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "fs";
import { writeFileAtomicSync } from "./fixtures/atomic-json.mjs";
import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";
import * as browser from "../src/lib/browser";
import { CODEX_AUTH_FILE, CODEX_CONFIG_FILE } from "../src/lib/paths";
import * as isolatedHome from "../src/providers/codex/isolated-home";
import { runIsolatedCodexLogin } from "../src/providers/codex/login";
import { resetTestHome, TEST_HOME } from "./helpers";

// Runs the fake `codex` (tests/fixtures/fake-cli/codex) as a real child process.
const ACCOUNT = { userId: "user-1", accountId: "acct-1", email: "dev@example.com" };
const AUTH_URL = "https://auth.openai.com/oauth/authorize?state=fake";

describe("isolated Codex login", () => {
  let originalPath: string;
  let serverFile: string;
  let homes: string[];
  let opened: ReturnType<typeof spyOn>;
  let prepare: ReturnType<typeof spyOn>;
  let log: ReturnType<typeof spyOn>;

  const server = () => JSON.parse(readFileSync(serverFile, "utf-8"));
  const start = (state: object) => writeFileAtomicSync(serverFile, JSON.stringify({ log: [], ...state }));
  const normalWindows = () => server().log.filter((entry: { op: string }) => entry.op === "normal-window").length;

  beforeEach(async () => {
    await resetTestHome();
    serverFile = join(TEST_HOME, "fake-auth-server.json");
    process.env.FAKE_CLAUDE_SERVER = serverFile;
    originalPath = process.env.PATH ?? "";
    process.env.PATH = `${join(import.meta.dir, "fixtures", "fake-cli")}:${originalPath}`;
    await mkdir(dirname(CODEX_AUTH_FILE()), { recursive: true });
    await writeFile(CODEX_CONFIG_FILE(), 'model = "gpt-5.4"\n');
    await writeFile(CODEX_AUTH_FILE(), "existing-global-auth");
    homes = [];
    const original = isolatedHome.prepareIsolatedCodexHome;
    prepare = spyOn(isolatedHome, "prepareIsolatedCodexHome").mockImplementation(async (...args) => {
      const home = await original(...args);
      homes.push(home);
      return home;
    });
    opened = spyOn(browser, "openExternalUrl").mockReturnValue(true);
    log = spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const mocked of [prepare, opened, log]) mocked.mockRestore();
    process.env.PATH = originalPath;
    delete process.env.FAKE_CLAUDE_SERVER;
    // Whatever happened: the global login is untouched, no credential copy is left.
    expect(await readFile(CODEX_AUTH_FILE(), "utf-8")).toBe("existing-global-auth");
    expect(homes.length).toBe(1);
    expect(homes.map((home) => existsSync(home))).toEqual([false]);
  });

  test("signs in through a private window, never through a window Codex opens itself", async () => {
    start({ codexLogins: [ACCOUNT] });
    const result = await runIsolatedCodexLogin();
    expect(result.exitCode).toBe(0);
    expect(result.auth?.tokens?.account_id).toBe("acct-1");
    expect(opened.mock.calls).toEqual([[AUTH_URL, true]]);
    expect(normalWindows()).toBe(0);
    // The page is also printed, for when no window appears.
    expect(log.mock.calls.flat().join("\n")).toContain(AUTH_URL);
  });

  test("a login the user does not complete returns no credential and is not retried elsewhere", async () => {
    start({ codexLogins: ["cancel", ACCOUNT] });
    expect(await runIsolatedCodexLogin()).toEqual({ exitCode: 1, auth: null });
    expect(normalWindows()).toBe(0);
  });

  test("Ctrl-C while the page is open ends the login", async () => {
    start({ codexLogins: ["hang"] });
    const pending = runIsolatedCodexLogin();
    while (!opened.mock.calls.length) await Bun.sleep(10);
    process.emit("SIGINT");
    expect(await pending).toEqual({ exitCode: 130, auth: null });
  });

  test("the home is removed only after the App Server and what it started are gone", async () => {
    // Ignores SIGTERM for 1.5 s and keeps writing into its home meanwhile.
    process.env.PATH = `${join(import.meta.dir, "fixtures", "lingering-codex")}:${process.env.PATH}`;
    const pidsFile = join(TEST_HOME, "lingering-pids.json");
    process.env.LINGERING_PIDS_FILE = pidsFile;
    try {
      expect(await runIsolatedCodexLogin()).toEqual({ exitCode: 1, auth: null });
      await Bun.sleep(300);
      expect(homes.map((home) => existsSync(home))).toEqual([false]);
      const alive = (JSON.parse(readFileSync(pidsFile, "utf-8")) as number[]).filter((pid) => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      });
      expect(alive).toEqual([]);
    } finally {
      delete process.env.LINGERING_PIDS_FILE;
    }
  });

  test("a Codex without App Server login can still sign in, and says the window may not be private", async () => {
    start({ codexLogins: [ACCOUNT], codexAppServer: "unsupported" });
    const result = await runIsolatedCodexLogin();
    expect(result.exitCode).toBe(0);
    expect(result.auth?.tokens?.account_id).toBe("acct-1");
    expect(log.mock.calls.flat().join("\n")).toContain("normal browser window");
  });
});
