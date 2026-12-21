import { createReadStream } from "fs";
import { readdir, realpath, stat } from "fs/promises";
import { join } from "path";
import { createInterface } from "readline";
import * as zlib from "zlib";

/**
 * .jsonl files under `roots` modified since `since`, each once even when reached
 * through symlinks. `compressed` also takes `.jsonl.zst`, the form Codex
 * archives older rollouts in.
 */
export async function recentJsonlFiles(roots: string[], since: number, compressed = false): Promise<string[]> {
  const wanted = (name: string) => name.endsWith(".jsonl") || (compressed && name.endsWith(".jsonl.zst"));
  const files = new Set<string>();
  const seenDirs = new Set<string>();
  const walk = async (dir: string): Promise<void> => {
    let real: string;
    try {
      real = await realpath(dir);
    } catch {
      return;
    }
    // Profiles commonly symlink their projects dir to ~/.claude/projects.
    if (seenDirs.has(real)) return;
    seenDirs.add(real);
    const entries = await readdir(real, { withFileTypes: true }).catch(() => []);
    await Promise.all(entries.map(async (entry) => {
      const path = join(real, entry.name);
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        const info = await stat(path).catch(() => null);
        if (info?.isDirectory()) return walk(path);
        if (!info || !wanted(entry.name)) return;
        if (info.mtimeMs >= since) files.add(await realpath(path));
      } else if (wanted(entry.name)) {
        const info = await stat(path).catch(() => null);
        if (info && info.mtimeMs >= since) files.add(path);
      }
    }));
  };
  await Promise.all(roots.map(walk));
  return [...files];
}

/** Whether this runtime can stream zstd: Node 22.15+ / 23.8+, and Bun. */
export function canReadZstd(): boolean {
  return typeof (zlib as { createZstdDecompress?: unknown }).createZstdDecompress === "function";
}

/**
 * Calls `onLine` for each line containing `marker`, streaming so large logs
 * never sit in memory whole. Returns false when the file is compressed and
 * this runtime cannot decompress it, so callers can say what they missed.
 */
export async function forEachJsonLine(
  file: string,
  marker: string | string[],
  onLine: (record: any) => void,
  /** Optional check on the raw line, to skip large lines without parsing them. */
  accept?: (line: string) => boolean,
): Promise<boolean> {
  const markers = Array.isArray(marker) ? marker : [marker];
  const zst = file.endsWith(".zst");
  if (zst && !canReadZstd()) return false;
  const raw = createReadStream(file);
  const input = zst
    ? raw.pipe((zlib as unknown as { createZstdDecompress: () => NodeJS.ReadWriteStream }).createZstdDecompress())
    : raw;
  input.setEncoding?.("utf-8");
  // A corrupt frame errors the stream; the loop below then ends with what was read.
  raw.on("error", (err) => (input as NodeJS.ReadableStream & { destroy?: (e: Error) => void }).destroy?.(err));
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!markers.some((m) => line.includes(m))) continue;
      if (accept && !accept(line)) continue;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      onLine(record);
    }
  } catch {
    // Unreadable or vanished mid-read: keep what was read.
  } finally {
    // A failed decompressor unpipes but leaves the file open: close everything.
    lines.close();
    raw.destroy();
    if (input !== raw) (input as NodeJS.ReadableStream & { destroy: () => void }).destroy();
  }
  return true;
}
