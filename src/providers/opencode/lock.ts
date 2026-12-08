import { randomUUID } from "crypto";
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from "fs/promises";
import { join } from "path";

export async function acquireProfileLock(
  lockPath: string,
  resourceName: string,
  timeoutMs = 10_000,
  product = "OpenCode",
): Promise<() => Promise<void>> {
  const timeoutAt = Date.now() + timeoutMs;
  const token = randomUUID();
  while (Date.now() < timeoutAt) {
    try {
      const handle = await open(lockPath, "wx", 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, token, createdAt: Date.now() }));
      await handle.close();
      return async () => {
        try {
          const current = JSON.parse(await readFile(lockPath, "utf8")) as { token?: unknown };
          if (current.token === token) await rm(lockPath, { force: true });
        } catch {
          // If the lock changed or disappeared, leave it alone.
        }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw new Error(`Could not lock this alias's private ${product} ${resourceName}.`);
      }
    }

    try {
      const owner = JSON.parse(await readFile(lockPath, "utf8")) as {
        pid?: unknown;
        token?: unknown;
        createdAt?: unknown;
      };
      if (typeof owner.pid === "number" && Number.isInteger(owner.pid)) {
        try {
          process.kill(owner.pid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") {
            await rm(lockPath, { force: true });
            continue;
          }
        }
      } else {
        const age = Date.now() - (await stat(lockPath)).mtimeMs;
        if (age > 30_000) {
          await rm(lockPath, { force: true });
          continue;
        }
      }
    } catch {
      // Another process may still be writing the lock contents; retry briefly.
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for this alias's private ${product} ${resourceName} lock.`);
}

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
