import { readFile, writeFile, access, rename, unlink, stat, mkdir, realpath, chmod } from "fs/promises";
import { chmodSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "fs";
import { dirname, join, basename } from "path";
import { randomUUID } from "crypto";
import { assertTestWriteTarget } from "./home-guard";
import { acquireFileLock } from "./file-lock";

export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function readJson<T>(path: string, fallback: T, strict = false): Promise<T> {
  try {
    const content = await readFile(path, "utf-8");
    return JSON.parse(content) as T;
  } catch (error) {
    if (strict && (error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error(`Cannot read JSON store ${path}. The file was not changed. Restore a known-good backup before retrying.`, { cause: error });
    }
    return fallback;
  }
}

export async function writeJson(path: string, data: unknown): Promise<void> {
  await writeJsonAtomic(path, data);
}

/** Write JSON with restricted file permissions (0o600) for sensitive data */
export async function writeJsonSecure(path: string, data: unknown): Promise<void> {
  await writeJsonAtomic(path, data, 0o600);
}

/** Atomically replace a text file so a concurrent reader never sees a partial write. */
export async function writeTextAtomic(path: string, text: string, mode?: number): Promise<void> {
  assertTestWriteTarget(path);
  // Follow existing store symlinks so private profile settings keep sharing
  // their intended target when the directory entry is replaced atomically.
  path = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return path;
    throw error;
  });
  assertTestWriteTarget(path);
  const existingMode = mode ?? await stat(path).then((s) => s.mode & 0o777).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return 0o600;
    throw error;
  });
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, text, { mode: existingMode, flag: "wx" });
    await chmod(temporary, existingMode);
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

/** Synchronous twin of writeTextAtomic for the sync command's report files. */
export function writeTextAtomicSync(path: string, text: string, mode?: number): void {
  assertTestWriteTarget(path);
  let target = path;
  try {
    target = realpathSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  assertTestWriteTarget(target);
  const existingMode = mode ?? (() => {
    try {
      return statSync(target).mode & 0o777;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0o600;
      throw error;
    }
  })();
  const temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, text, { mode: existingMode, flag: "wx" });
    chmodSync(temporary, existingMode);
    renameSync(temporary, target);
  } finally {
    try {
      unlinkSync(temporary);
    } catch {}
  }
}

async function writeJsonAtomic(path: string, data: unknown, mode?: number): Promise<void> {
  await writeTextAtomic(path, JSON.stringify(data, null, 2), mode);
}

export async function withJsonLock<T>(path: string, action: () => Promise<T>): Promise<T> {
  assertTestWriteTarget(path);
  await mkdir(dirname(path), { recursive: true });
  const release = await acquireFileLock(`${path}.lock`, path, 10_000, "JSON store");
  try {
    return await action();
  } finally {
    await release();
  }
}
