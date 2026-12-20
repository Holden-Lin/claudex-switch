import { createReadStream } from "fs";
import { readdir, realpath, stat } from "fs/promises";
import { join } from "path";
import { createInterface } from "readline";

/** .jsonl files under `roots` modified since `since`, each once even when reached through symlinks. */
export async function recentJsonlFiles(roots: string[], since: number): Promise<string[]> {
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
        if (!info || !entry.name.endsWith(".jsonl")) return;
        if (info.mtimeMs >= since) files.add(await realpath(path));
      } else if (entry.name.endsWith(".jsonl")) {
        const info = await stat(path).catch(() => null);
        if (info && info.mtimeMs >= since) files.add(path);
      }
    }));
  };
  await Promise.all(roots.map(walk));
  return [...files];
}

/** Calls `onLine` for each line containing `marker`, streaming so large logs never sit in memory whole. */
export async function forEachJsonLine(
  file: string,
  marker: string | string[],
  onLine: (record: any) => void,
  /** Optional check on the raw line, to skip large lines without parsing them. */
  accept?: (line: string) => boolean,
): Promise<void> {
  const markers = Array.isArray(marker) ? marker : [marker];
  const lines = createInterface({ input: createReadStream(file, { encoding: "utf-8" }), crlfDelay: Infinity });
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
  }
}
