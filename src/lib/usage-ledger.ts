import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { basename, join } from "path";
import { gunzipSync, gzipSync } from "zlib";
import { acquireFileLock } from "./file-lock";
import { USAGE_LEDGER_DIR } from "./paths";
import { claudeLogFiles, nameProjects, readClaudeLogs } from "./wrapped/collect";

// Claude Code deletes its session logs after 30 days by default, and with them
// the only record of what they used; Codex and OpenCode keep theirs in a
// database. The background refresher behind `list` notes each message's figures
// here once a day, so the year's report survives the clean-up without keeping
// gigabytes of logs. Figures, ids and project names only: no prompt, no
// conversation, no path. One gzipped JSON-lines file per month.
//
// This file is the ledger's only writer, and it only ever adds: a row is never
// dropped because its log is gone.

const CAPTURE_INTERVAL_MS = 24 * 60 * 60_000;
// Logs are picked by modification time: look back a little past the last capture.
const OVERLAP_MS = 60 * 60_000;

export interface LedgerUsage {
  key: string;
  at: number;
  tokens: number;
  cacheRead: number;
  model: string;
  session: string;
  project: string | null;
}

export interface LedgerTurn {
  at: number;
  steps: number;
  durationMs: number;
}

/** ["u", at, key, tokens, cacheRead, model, session, project] or ["t", at, steps, durationMs] */
type Row = ["u", number, string, number, number, string, string, string | null] | ["t", number, number, number];

const rowId = (row: Row) => (row[0] === "u" ? `u${row[2]}` : `t${row[1]}`);
const monthOf = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthFile = (month: string) => join(USAGE_LEDGER_DIR(), `${month}.jsonl.gz`);
const stateFile = () => join(USAGE_LEDGER_DIR(), "state.json");

function isRow(row: any): row is Row {
  if (!Array.isArray(row) || !Number.isFinite(row[1])) return false;
  return row[0] === "t"
    ? Number.isFinite(row[2]) && Number.isFinite(row[3])
    : row[0] === "u" && typeof row[2] === "string" && Number.isFinite(row[3]) && Number.isFinite(row[4]) && typeof row[5] === "string" && typeof row[6] === "string";
}

/** A month's rows; none when it has no file. Throws when the file is damaged. */
async function readMonth(month: string): Promise<Row[]> {
  let bytes: Buffer;
  try {
    bytes = await readFile(monthFile(month));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  return gunzipSync(bytes).toString("utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter(isRow);
}

async function replaceFile(path: string, content: Buffer | string): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, content, { mode: 0o600 });
  await rename(tmp, path);
}

/** Notes down usage from logs changed since the last capture. False when that was less than a day ago. */
export async function captureUsage(now = Date.now()): Promise<boolean> {
  const due = async () => {
    const last = await readFile(stateFile(), "utf-8").then((text) => Number(JSON.parse(text).capturedAt) || 0).catch(() => 0);
    return { last, due: now - last >= CAPTURE_INTERVAL_MS };
  };
  if (!(await due()).due) return false;
  await mkdir(USAGE_LEDGER_DIR(), { recursive: true, mode: 0o700 });
  const release = await acquireFileLock(join(USAGE_LEDGER_DIR(), ".lock"), "usage ledger", 1000, "Claude Code");
  try {
    const state = await due();
    if (!state.due) return false;

    const usage: Array<LedgerUsage & { cwd: string | null }> = [];
    const turns: LedgerTurn[] = [];
    await readClaudeLogs(await claudeLogFiles(Math.max(0, state.last - OVERLAP_MS)),
      (e) => usage.push({ key: e.key, at: e.at, tokens: e.tokens, cacheRead: e.cacheRead ?? 0, model: e.model, session: basename(e.session), project: null, cwd: e.cwd }),
      (t) => { if (Number.isFinite(t.at)) turns.push(t); });
    // Named now, while the folder still exists: worktrees are gone long before the year is.
    const { projectOf } = await nameProjects(new Set(usage.flatMap((u) => u.cwd ?? [])));

    const byMonth = new Map<string, Row[]>();
    const add = (row: Row) => {
      const month = monthOf(row[1]);
      const rows = byMonth.get(month);
      if (rows) rows.push(row); else byMonth.set(month, [row]);
    };
    for (const u of usage) add(["u", u.at, u.key, u.tokens, u.cacheRead, u.model, u.session, u.cwd ? projectOf[u.cwd] ?? null : null]);
    for (const t of turns) add(["t", t.at, t.steps, t.durationMs]);

    for (const [month, rows] of byMonth) {
      let kept: Row[];
      try {
        kept = await readMonth(month);
      } catch {
        // Never overwrite what cannot be read: set it aside and start the month again.
        await rename(monthFile(month), `${monthFile(month)}.damaged-${now}`);
        kept = [];
      }
      const all = new Map(kept.map((row) => [rowId(row), row]));
      let changed = false;
      for (const row of rows) {
        const id = rowId(row);
        const old = all.get(id);
        // A turn still running at the last capture has grown since; a message never changes.
        if (old && !(row[0] === "t" && old[0] === "t" && (row[2] > old[2] || row[3] > old[3]))) continue;
        all.set(id, row);
        changed = true;
      }
      if (!changed) continue;
      const text = [...all.values()].sort((a, b) => a[1] - b[1]).map((row) => JSON.stringify(row)).join("\n") + "\n";
      await replaceFile(monthFile(month), gzipSync(text));
    }
    // Last, so a capture that failed half-way is repeated in full.
    await replaceFile(stateFile(), JSON.stringify({ version: 1, capturedAt: now }));
    return true;
  } finally {
    await release();
  }
}

/** The ledger's rows with `since` <= time < `until`. A missing or damaged month reads as empty. */
export async function readUsageLedger(since: number, until: number): Promise<{ usage: LedgerUsage[]; turns: LedgerTurn[] }> {
  const usage: LedgerUsage[] = [];
  const turns: LedgerTurn[] = [];
  for (let d = new Date(new Date(since).getFullYear(), new Date(since).getMonth(), 1); d.getTime() < until; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    for (const row of await readMonth(monthOf(d.getTime())).catch(() => [] as Row[])) {
      if (row[1] < since || row[1] >= until) continue;
      if (row[0] === "u") usage.push({ at: row[1], key: row[2], tokens: row[3], cacheRead: row[4], model: row[5], session: row[6], project: row[7] ?? null });
      else turns.push({ at: row[1], steps: row[2], durationMs: row[3] });
    }
  }
  return { usage, turns };
}
