import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawn } from "child_process";
import { randomUUID } from "crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { open, readFile, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { resetTestHome, TEST_HOME } from "./helpers";
import { CODEX_CONFIG_FILE, cliProxyAPIEnvFile, cliProxyAPIProfileDir } from "../src/lib/paths";
import {
  activateCodexOfficialProvider,
  repairCodexStringifiedArrays,
} from "../src/providers/codex/config";
import {
  initializeManagedCLIProxyAPI,
  updateManagedCLIProxyAPISetup,
} from "../src/providers/cliproxyapi/managed";
import { writeReport } from "../src/commands/sync-check";
import { writeTextAtomicSync } from "../src/lib/fs";
import { installConsoleRefreshPlugin } from "../src/providers/opencode/console-proxy";

const FIXTURE_AGY = resolve(import.meta.dir, "fixtures", "fake-cli", "agy");

async function inodeOf(path: string): Promise<number> {
  const { stat } = await import("fs/promises");
  return (await stat(path)).ino;
}

describe("atomic state writes", () => {
  let originalPath: string;
  let originalTestHome: string;
  let originalXDGData: string | undefined;
  let originalXDGConfig: string | undefined;
  let originalXDGState: string | undefined;
  let originalXDGCache: string | undefined;
  let originalConfig: string | undefined;

  beforeEach(async () => {
    await resetTestHome();
    originalPath = process.env.PATH ?? "";
    originalTestHome = process.env.CLAUDEX_TEST_HOME ?? "";
    originalXDGData = process.env.XDG_DATA_HOME;
    originalXDGConfig = process.env.XDG_CONFIG_HOME;
    originalXDGState = process.env.XDG_STATE_HOME;
    originalXDGCache = process.env.XDG_CACHE_HOME;
    originalConfig = process.env.OPENCODE_CONFIG_CONTENT;
  });

  afterEach(() => {
    process.env.PATH = originalPath;
    process.env.CLAUDEX_TEST_HOME = originalTestHome;
    for (const [key, value] of [
      ["XDG_DATA_HOME", originalXDGData],
      ["XDG_CONFIG_HOME", originalXDGConfig],
      ["XDG_STATE_HOME", originalXDGState],
      ["XDG_CACHE_HOME", originalXDGCache],
      ["OPENCODE_CONFIG_CONTENT", originalConfig],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test(
    "fake CLI server state is never observed half-written while processes update it",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "claudex-halfread-"));
      const serverFile = join(dir, "server.json");
      const big = {
        clock: 0,
        seq: 0,
        grants: {},
        logins: [],
        log: Array.from({ length: 40_000 }, (_, i) => ({
          at: i,
          op: "old-entry",
          pad: "x".repeat(60),
        })),
      };
      writeFileSync(serverFile, JSON.stringify(big, null, 2));
      const env = {
        ...process.env,
        HOME: dir,
        CLAUDEX_TEST_HOME: dir,
        FAKE_AGY_SERVER: serverFile,
      };
      const readerScript = `const fs=require("fs");const f=process.argv[1];const end=Date.now()+1800;let e=0,r=0,z=0;while(Date.now()<end){try{const t=fs.readFileSync(f,"utf8");if(!t)z++;JSON.parse(t)}catch(x){e++}r++}fs.writeFileSync(f+".r"+process.pid,JSON.stringify({e,z,r}))`;
      // Node's fs.writeFileSync truncates in place (the same non-atomic write
      // the fixtures used); Bun on macOS happened to hide the window.
      const readers = Array.from({ length: 3 }, () =>
        spawn("node", ["-e", readerScript, serverFile], { stdio: "ignore" }),
      );
      try {
        const end = Date.now() + 1500;
        while (Date.now() < end) {
          await Promise.all(
            Array.from({ length: 4 }, () =>
              new Promise<void>((resolveRun) => {
                const child = spawn("node", [FIXTURE_AGY, "__request"], {
                  env,
                  stdio: "ignore",
                });
                child.on("exit", () => resolveRun());
              }),
            ),
          );
        }
        await Promise.all(readers.map((child) => new Promise<void>((resolveExit) => child.on("exit", () => resolveExit()))));
        let errors = 0;
        let zeros = 0;
        let reads = 0;
        for (const child of readers) {
          const resultFile = `${serverFile}.r${child.pid}`;
          if (!existsSync(resultFile)) continue;
          const result = JSON.parse(readFileSync(resultFile, "utf8")) as { e: number; z: number; r: number };
          errors += result.e;
          zeros += result.z;
          reads += result.r;
        }
        expect(reads).toBeGreaterThan(100);
        expect({ errors, zeros }).toEqual({ errors: 0, zeros: 0 });
      } finally {
        readers.forEach((child) => child.kill("SIGKILL"));
        rmSync(dir, { recursive: true, force: true });
      }
    },
    15_000,
  );

  test("Codex config rewrite replaces the file atomically", async () => {
    const { mkdir } = await import("fs/promises");
    const { dirname } = await import("path");
    await mkdir(dirname(CODEX_CONFIG_FILE()), { recursive: true });
    await writeFile(CODEX_CONFIG_FILE(), 'model = "gpt-5.4"\n');
    const beforeInode = await inodeOf(CODEX_CONFIG_FILE());
    const reader = await open(CODEX_CONFIG_FILE(), "r");
    try {
      await activateCodexOfficialProvider("gpt-5.5");
      expect(await inodeOf(CODEX_CONFIG_FILE())).not.toBe(beforeInode);
      expect(await reader.readFile({ encoding: "utf8" })).toContain('model = "gpt-5.4"');
      expect(await readFile(CODEX_CONFIG_FILE(), "utf8")).toContain('model = "gpt-5.5"');
    } finally {
      await reader.close();
    }
  });

  test("Codex config array repair replaces the file atomically", async () => {
    const { mkdir } = await import("fs/promises");
    const { dirname } = await import("path");
    await mkdir(dirname(CODEX_CONFIG_FILE()), { recursive: true });
    await writeFile(CODEX_CONFIG_FILE(), 'notify = "[\\"/bin/check\\", \\"turn-ended\\"]"\n');
    const beforeInode = await inodeOf(CODEX_CONFIG_FILE());
    const reader = await open(CODEX_CONFIG_FILE(), "r");
    try {
      expect(await repairCodexStringifiedArrays()).toBe(true);
      expect(await inodeOf(CODEX_CONFIG_FILE())).not.toBe(beforeInode);
      expect(await reader.readFile({ encoding: "utf8" })).toContain('notify = "[\\"/bin/check\\", \\"turn-ended\\"]"');
      expect(await readFile(CODEX_CONFIG_FILE(), "utf8")).toContain('notify = ["/bin/check", "turn-ended"]');
    } finally {
      await reader.close();
    }
  });

  test("managed CLIProxyAPI env update replaces the file atomically", async () => {
    const profileId = randomUUID();
    try {
      await initializeManagedCLIProxyAPI(profileId, { upstream: "codex" });
      const envFile = cliProxyAPIEnvFile(profileId);
      const beforeInode = await inodeOf(envFile);
      const reader = await open(envFile, "r");
      try {
        await updateManagedCLIProxyAPISetup(profileId, { upstreamKey: "updated-upstream-key" });
        expect(await inodeOf(envFile)).not.toBe(beforeInode);
        expect(await reader.readFile({ encoding: "utf8" })).not.toContain("updated-upstream-key");
        expect(await readFile(envFile, "utf8")).toContain("updated-upstream-key");
      } finally {
        await reader.close();
      }
    } finally {
      rmSync(cliProxyAPIProfileDir(profileId), { recursive: true, force: true });
    }
  });

  test("sync-check latest report replaces the file atomically", async () => {
    const dir = mkdtempSync(join(tmpdir(), "claudex-sync-atomic-"));
    const env = { ...process.env, CLAUDEX_SYNC_STATE_DIR: dir };
    try {
      const first = {
        at: "2026-12-17T04:00Z",
        sources: {},
        cli: [],
        models: [],
        newFamilies: [],
        escalations: [] as string[],
      };
      const second = { ...first, at: "2026-12-17T05:00Z", escalations: ["second-report"] };
      const path = writeReport(first, env);
      const beforeInode = await inodeOf(path);
      const reader = await open(path, "r");
      try {
        writeReport(second, env);
        expect(await inodeOf(path)).not.toBe(beforeInode);
        expect(JSON.parse(await reader.readFile({ encoding: "utf8" })).at).toBe(first.at);
        expect(JSON.parse(await readFile(path, "utf8")).escalations).toEqual(["second-report"]);
      } finally {
        await reader.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("writeTextAtomicSync preserves the existing file mode under a restrictive umask", async () => {
    const dir = mkdtempSync(join(tmpdir(), "claudex-sync-atomic-"));
    const file = join(dir, "report.json");
    const previousUmask = process.umask(0o022);
    try {
      writeFileSync(file, "old");
      const { chmod, stat } = await import("fs/promises");
      await chmod(file, 0o660);
      writeTextAtomicSync(file, "new");
      expect((await stat(file)).mode & 0o777).toBe(0o660);
      expect(readFileSync(file, "utf8")).toBe("new");
    } finally {
      process.umask(previousUmask);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("OpenCode console refresh plugin files are replaced atomically", async () => {
    const profileId = randomUUID();
    const env = { ...process.env, OPENCODE_CONFIG_CONTENT: "{}" };
    const dir = join(TEST_HOME, ".claudex-switch", "opencode", "profiles", profileId, "v2-runtime", "console-refresh-plugin");
    try {
      await installConsoleRefreshPlugin(env, profileId, "credential-one");
      const file = join(dir, "server.mjs");
      const beforeInode = await inodeOf(file);
      const reader = await open(file, "r");
      try {
        await installConsoleRefreshPlugin(env, profileId, "credential-two");
        expect(await inodeOf(file)).not.toBe(beforeInode);
        expect(await reader.readFile({ encoding: "utf8" })).toContain("credential-one");
        expect(await readFile(file, "utf8")).toContain("credential-two");
      } finally {
        await reader.close();
      }
    } finally {
      rmSync(join(TEST_HOME, ".claudex-switch"), { recursive: true, force: true });
    }
  });
});
