import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "fs";
import { join } from "path";
import { acquireFileLock } from "../src/lib/file-lock";
import { withLock } from "../src/providers/cliproxyapi/managed";
import { assertIsolatedHome, resetTestHome, TEST_HOME } from "./helpers";

// PIDs that never exist, so "is it alive" is decided by the stub below alone.
const GONE = 2_000_000_001;
const NEXT = 2_000_000_002;
const realKill = process.kill;

/**
 * The race: a waiter reads the lock while GONE holds it. Before the waiter
 * looks GONE up, GONE releases the lock and exits, and NEXT takes the lock.
 */
function whenGoneIsLookedUp(handOver: () => void): void {
  let done = false;
  process.kill = ((pid: number, signal?: string | number) => {
    if (pid === NEXT) return true;
    if (pid === GONE) {
      if (!done) handOver();
      done = true;
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    }
    return realKill.call(process, pid, signal as NodeJS.Signals);
  }) as typeof process.kill;
}

describe("taking over the lock of a process that is gone", () => {
  beforeEach(async () => { assertIsolatedHome(TEST_HOME); await resetTestHome(); mkdirSync(TEST_HOME, { recursive: true }); });
  afterEach(() => { process.kill = realKill; });

  const file = () => join(TEST_HOME, "store.json.lock");
  const own = (pid: number, token: string) => JSON.stringify({ pid, token, createdAt: Date.now() });

  test("file lock: never removes the lock the next process has just taken", async () => {
    writeFileSync(file(), own(GONE, "gone"));
    whenGoneIsLookedUp(() => { rmSync(file()); writeFileSync(file(), own(NEXT, "next")); });
    await expect(acquireFileLock(file(), "store", 300)).rejects.toThrow("Timed out");
    expect(JSON.parse(readFileSync(file(), "utf8")).token).toBe("next");
  });

  test("file lock: a lock left by a crashed process is taken over", async () => {
    writeFileSync(file(), own(GONE, "gone"));
    whenGoneIsLookedUp(() => {});
    const release = await acquireFileLock(file(), "store", 1_000);
    expect(JSON.parse(readFileSync(file(), "utf8")).pid).toBe(process.pid);
    await release();
    expect(existsSync(file())).toBe(false);
    expect(existsSync(`${file()}.reclaim`)).toBe(false);
  });

  test("file lock: an old empty lock is taken over, also past a leftover reclaim marker", async () => {
    const old = new Date(Date.now() - 60_000);
    for (const path of [file(), `${file()}.reclaim`]) {
      writeFileSync(path, "");
      utimesSync(path, old, old);
    }
    await (await acquireFileLock(file(), "store", 1_000))();
    expect(existsSync(file())).toBe(false);
    expect(existsSync(`${file()}.reclaim`)).toBe(false);
  });

  const dir = () => join(TEST_HOME, "proxy.lock");
  const ownDir = (pid: number, token: string) => {
    mkdirSync(dir(), { recursive: true });
    writeFileSync(join(dir(), "owner.json"), own(pid, token));
  };

  test("proxy lock: never removes the lock the next process has just taken", async () => {
    ownDir(GONE, "gone");
    whenGoneIsLookedUp(() => { rmSync(dir(), { recursive: true }); ownDir(NEXT, "next"); });
    let ran = false;
    await expect(withLock(dir(), async () => { ran = true; }, 300)).rejects.toThrow("Timed out");
    expect(ran).toBe(false);
    expect(JSON.parse(readFileSync(join(dir(), "owner.json"), "utf8")).token).toBe("next");
  });

  test("proxy lock: a lock left by a crashed process is taken over", async () => {
    ownDir(GONE, "gone");
    whenGoneIsLookedUp(() => {});
    expect(await withLock(dir(), async () => "ran", 1_000)).toBe("ran");
    expect(existsSync(dir())).toBe(false);
    expect(existsSync(`${dir()}.reclaim`)).toBe(false);
  });
});
