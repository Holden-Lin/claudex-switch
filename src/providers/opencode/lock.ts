import { randomUUID } from "crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "fs/promises";
import { join } from "path";

export { acquireFileLock as acquireProfileLock } from "../../lib/file-lock";

/**
 * Record one running session of an alias. Leases are shared (any number of
 * sessions may run); the launcher's PID keeps its lease live.
 */
export async function acquireSessionLease(directory: string): Promise<() => Promise<void>> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const leasePath = join(directory, `${randomUUID()}.json`);
  await writeFile(leasePath, JSON.stringify({ pid: process.pid, createdAt: Date.now() }), {
    mode: 0o600,
    flag: "wx",
  });
  return async () => {
    await rm(leasePath, { force: true });
  };
}

/** True while a session recorded in `directory` still has a live launcher. */
export async function hasLiveSessionLeases(directory: string): Promise<boolean> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return false;
  }
  let live = false;
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const leasePath = join(directory, name);
    try {
      const owner = JSON.parse(await readFile(leasePath, "utf8")) as { pid?: unknown };
      if (typeof owner.pid === "number" && Number.isInteger(owner.pid) && owner.pid > 0) {
        try {
          process.kill(owner.pid, 0);
          live = true;
          continue;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
            live = true;
            continue;
          }
        }
      }
    } catch {
      // Being written right now, unless it has stayed unreadable.
      try {
        if (Date.now() - (await stat(leasePath)).mtimeMs < 30_000) {
          live = true;
          continue;
        }
      } catch {
        continue;
      }
    }
    // A crashed launcher cannot release its own lease; drop only stale ones.
    await rm(leasePath, { force: true });
  }
  return live;
}
