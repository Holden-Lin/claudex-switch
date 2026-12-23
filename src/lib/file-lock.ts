import { randomUUID } from "crypto";
import { open, readFile, rm, stat } from "fs/promises";

const ABANDONED_MS = 30_000;

/**
 * Remove a lock whose owner is gone, unless it has changed hands since.
 *
 * Seeing a dead owner is not enough: it may have released the lock and exited
 * after the caller read its PID, and the lock at this path is then the next
 * owner's. So `stillAbandoned` must read the lock again and find the same dead
 * owner. The marker file lets one process at a time do that check and removal;
 * without it a second one could delete the lock taken right after the first.
 */
export async function removeAbandonedLock(
  lockPath: string,
  stillAbandoned: () => Promise<boolean>,
): Promise<boolean> {
  const marker = `${lockPath}.reclaim`;
  try {
    await (await open(marker, "wx", 0o600)).close();
  } catch {
    // Held for a few file operations only, so an old marker is a crash's.
    const age = await stat(marker).then((s) => Date.now() - s.mtimeMs, () => 0);
    if (age > ABANDONED_MS) await rm(marker, { force: true });
    return false;
  }
  try {
    if (!(await stillAbandoned())) return false;
    await rm(lockPath, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  } finally {
    await rm(marker, { force: true });
  }
}

export async function acquireFileLock(
  lockPath: string,
  resourceName: string,
  timeoutMs = 10_000,
  product = "OpenCode",
): Promise<() => Promise<void>> {
  const timeoutAt = Date.now() + timeoutMs;
  const token = randomUUID();
  let ownerPid: number | undefined;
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
        ownerPid = owner.pid;
        try {
          process.kill(owner.pid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") {
            const same = async () => (JSON.parse(await readFile(lockPath, "utf8")) as { token?: unknown }).token === owner.token;
            if (await removeAbandonedLock(lockPath, same)) continue;
          }
        }
      } else if (await isOldWithoutOwner(lockPath)) {
        if (await removeAbandonedLock(lockPath, () => isOldWithoutOwner(lockPath))) continue;
      }
    } catch {
      // Another process may still be writing the owner. An old empty lock
      // instead means its writer crashed before recording a PID.
      if (await isOldWithoutOwner(lockPath)) {
        await removeAbandonedLock(lockPath, () => isOldWithoutOwner(lockPath));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for this alias's private ${product} ${resourceName} lock${ownerPid ? ` (PID ${ownerPid})` : ""}; exit the owning operation, then retry.`);
}

/** An old lock file that names no owner: its writer crashed before recording one. */
async function isOldWithoutOwner(lockPath: string): Promise<boolean> {
  try {
    if (Date.now() - (await stat(lockPath)).mtimeMs <= ABANDONED_MS) return false;
    const text = await readFile(lockPath, "utf8");
    try {
      return !Number.isInteger((JSON.parse(text) as { pid?: unknown }).pid);
    } catch {
      return true;
    }
  } catch {
    return false;
  }
}
