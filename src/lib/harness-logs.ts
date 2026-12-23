import { readdir, readFile, stat } from "fs/promises";
import { basename, dirname, join } from "path";
import { fileURLToPath } from "url";
import { queryWithRetry } from "../providers/opencode/native";
import { forEachJsonLine, recentJsonlFiles } from "./jsonl-files";
import { CLAUDE_PROFILES_DIR, CLAUDEX_DIR, homeDir } from "./paths";
import type { PromptEvent, Turn, UsageEvent } from "./wrapped/collect";

// Local history of the other CLIs an alias can start: Antigravity (agy),
// Cursor and CodeBuddy. One reader each, shared by the yearly report and the
// 30-day trend. Read-only; login files beside the history are never opened.
// The formats are the tools' own and undocumented, so anything that does not
// look as expected is skipped.

export interface HarnessSink {
  usage: (event: UsageEvent) => void;
  prompt?: (event: PromptEvent) => void;
  turn?: (turn: Turn) => void;
  /** A source that exists but has no usable figures. */
  warn?: (warning: "antigravity-db-unreadable" | "cursor-old-sessions") => void;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const TURN_IDLE_MS = 30 * 60_000;

/** `<root>/<each entry>/<rest>` */
async function under(root: string, ...rest: string[]): Promise<string[]> {
  return (await readdir(root).catch(() => [] as string[])).map((name) => join(root, name, ...rest));
}

const cliProxyDir = () => join(CLAUDEX_DIR(), "cliproxyapi");

export async function readHarnessLogs(since: number, sink: HarnessSink): Promise<void> {
  await Promise.all([
    readAntigravity(since, sink).catch(() => sink.warn?.("antigravity-db-unreadable")),
    readCursor(since, sink).catch(() => {}),
    readCodeBuddy(since, sink).catch(() => {}),
  ]);
}

// ------------------------------------------------------------- Antigravity

type Proto = Map<number, number | Buffer>;

/** Top-level fields of a protobuf message, the first of each; stops where the bytes stop making sense. */
export function protoFields(bytes: Buffer): Proto {
  const fields: Proto = new Map();
  let i = 0;
  const varint = (): number => {
    let value = 0;
    let scale = 1;
    while (i < bytes.length) {
      const byte = bytes[i++]!;
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
    return NaN;
  };
  while (i < bytes.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!(field > 0)) break;
    let value: number | Buffer;
    if (wire === 0) value = varint();
    else if (wire === 1 || wire === 5) { value = 0; i += wire === 1 ? 8 : 4; }
    else if (wire === 2) {
      const length = varint();
      value = bytes.subarray(i, i + length);
      i += length;
    } else break;
    if (Number.isNaN(value) || !(i <= bytes.length)) break;
    if (!fields.has(field)) fields.set(field, value);
  }
  return fields;
}

const sub = (fields: Proto, id: number): Proto => {
  const value = fields.get(id);
  return Buffer.isBuffer(value) ? protoFields(value) : new Map();
};
const int = (fields: Proto, id: number): number => num(fields.get(id));
const string = (fields: Proto, id: number): string => {
  const value = fields.get(id);
  return Buffer.isBuffer(value) ? value.toString("utf-8") : "";
};
/** google.protobuf.Timestamp, in ms. */
const time = (fields: Proto): number => int(fields, 1) * 1000 + Math.floor(int(fields, 2) / 1e6);

// Step types that are not a tool call: user message, model answer, error,
// compaction, ephemeral message, history, artifacts, system message.
const USER_STEP = 14;
const COMPACTION_STEP = 23;
const NOT_A_TOOL = new Set([USER_STEP, 15, 17, COMPACTION_STEP, 90, 98, 99, 101]);

// One query, one process, per conversation. Of most steps only the first
// field (its time) is needed, not the possibly long rest.
const CONVERSATION_SQL = `SELECT 0 AS kind, idx, 0 AS type, hex(data) AS data FROM gen_metadata
  UNION ALL SELECT 1, idx, step_type, hex(CASE WHEN step_type = ${COMPACTION_STEP} THEN metadata ELSE substr(metadata, 1, 32) END) FROM steps
  ORDER BY 1, 2`;

async function readAntigravity(since: number, sink: HarnessSink): Promise<void> {
  // agy's own directory, and the private one each alias runs in.
  const roots = [join(homeDir(), ".gemini", "antigravity-cli"), ...await under(CLAUDE_PROFILES_DIR(), "agy-native", "antigravity-cli")];
  const seen = new Set<string>();
  for (const root of roots) {
    const files: string[] = [];
    for (const name of await readdir(join(root, "conversations")).catch(() => [] as string[])) {
      if (!name.endsWith(".db")) continue;
      const file = join(root, "conversations", name);
      // Recent writes can still be in the -wal file alone.
      const times = await Promise.all([file, `${file}-wal`].map((f) => stat(f).then((s) => s.mtimeMs, () => 0)));
      if (Math.max(...times) >= since) files.push(file);
    }

    // Conversations a person typed in; the others are `agy -p` runs by scripts.
    const typed = new Set<string>();
    await forEachJsonLine(join(root, "history.jsonl"), '"timestamp"', (record) => {
      if (typeof record?.conversationId === "string") typed.add(record.conversationId);
      const at = num(record?.timestamp);
      if (at < since || record.type === "slash_command") return;
      sink.prompt?.({
        tool: "antigravity", at, cwd: typeof record.workspace === "string" && record.workspace ? record.workspace : null,
        text: typeof record.display === "string" ? record.display : "",
      });
    });
    if (!files.length) continue;

    const about = new Map<string, { cwd: string | null; helper: boolean }>();
    for (const row of await queryWithRetry(join(root, "conversation_summaries.db"),
      "SELECT conversation_id AS id, workspace_uris AS uris, parent_conversation_id AS parent FROM conversation_summaries") ?? []) {
      let cwd: string | null = null;
      try {
        cwd = fileURLToPath(JSON.parse(String(row.uris))[0]);
      } catch {}
      about.set(String(row.id), { cwd, helper: !!row.parent });
    }

    const count = (file: string, rows: Record<string, unknown>[] | null): void => {
      const id = basename(file, ".db");
      if (rows === null) return sink.warn?.("antigravity-db-unreadable");
      const { cwd, helper } = about.get(id) ?? { cwd: null, helper: false };
      const add = (at: number, model: string, usage: Proto, fallbackKey: string) => {
        const cacheRead = int(usage, 5);
        const tokens = int(usage, 2) + int(usage, 3) + int(usage, 4) + cacheRead;
        const key = string(usage, 11) || `${id}:${fallbackKey}`;
        if (tokens <= 0 || !(at >= since) || seen.has(key)) return;
        seen.add(key);
        sink.usage({ tool: "antigravity", at, tokens, cacheRead, model, session: helper ? null : id, cwd });
      };

      const stepAt = new Map<number, number>();
      let turn: Turn | null = null;
      const closeTurn = () => {
        if (turn) sink.turn?.(turn);
        turn = null;
      };
      const compactions: Array<{ at: number; usage: Proto; idx: number }> = [];
      for (const row of rows) {
        if (row.kind !== 1) continue;
        const idx = Number(row.idx);
        const type = Number(row.type);
        const meta = protoFields(Buffer.from(String(row.data ?? ""), "hex"));
        const at = time(sub(meta, 1));
        if (!at) continue;
        stepAt.set(idx, at);
        if (type === COMPACTION_STEP) compactions.push({ at, usage: sub(meta, 9), idx });
        if (type === USER_STEP) {
          closeTurn();
          if (typed.has(id) && !helper && at >= since) turn = { tool: "antigravity", at, steps: 0, durationMs: 0 };
        } else if (turn) {
          const t: Turn = turn;
          if (at - (t.at + t.durationMs) > TURN_IDLE_MS) closeTurn();
          else {
            t.durationMs = Math.max(t.durationMs, at - t.at);
            if (!NOT_A_TOOL.has(type)) t.steps++;
          }
        }
      }
      closeTurn();

      let at = Math.min(...stepAt.values());
      let model = "unknown";
      for (const row of rows) {
        if (row.kind !== 0) continue;
        const record = protoFields(Buffer.from(String(row.data ?? ""), "hex"));
        // The steps this model call produced (packed): it happened when the first of them did.
        const steps = record.get(2);
        const first = Buffer.isBuffer(steps) ? firstVarint(steps) : steps;
        at = (first === undefined ? undefined : stepAt.get(first)) ?? at;
        const call = sub(record, 1);
        // "-control" is the arm of an experiment, not another model.
        model = string(call, 19).replace(/-control$/, "") || model;
        add(at, model, sub(call, 4), `g${row.idx}`);
      }
      // Summing up a long conversation is a model call of its own, recorded on the step only.
      for (const c of compactions) add(c.at, model, c.usage, `s${c.idx}`);
    };
    // Read eight at a time, counted in a fixed order so a copied call always goes to the same conversation.
    files.sort();
    for (let i = 0; i < files.length; i += 8) {
      const batch = files.slice(i, i + 8);
      const read = await Promise.all(batch.map((file) => queryWithRetry(file, CONVERSATION_SQL)));
      batch.forEach((file, k) => count(file, read[k]!));
    }
  }
}

function firstVarint(bytes: Buffer): number | undefined {
  let value = 0;
  let scale = 1;
  for (const byte of bytes) {
    value += (byte & 127) * scale;
    if (byte < 128) return value;
    scale *= 128;
  }
  return undefined;
}

// ------------------------------------------------------------------ Cursor

/** Where the Cursor CLI (`cursor-agent`, also installed as `grok`) keeps its data. */
const cursorHome = () => process.env.GROK_HOME?.trim() || join(homeDir(), ".grok");

async function readCursor(since: number, sink: HarnessSink): Promise<void> {
  const json = async (file: string): Promise<any> => {
    try {
      return JSON.parse(await readFile(file, "utf-8"));
    } catch {
      return null;
    }
  };
  // Sessions started by scripts (`cursor-agent -p`).
  const headless = new Set<string>();
  await Promise.all((await under(join(cursorHome(), "agent-host", "sessions"))).map(async (dir) => {
    const id = basename(dir);
    if (await stat(join(dir, "grok-headless")).catch(() => null)) headless.add(id);
    const file = join(dir, "usage.json");
    const info = await stat(file).catch(() => null);
    if (!info || info.mtimeMs < since) return;
    const [record, meta] = await Promise.all([json(file), json(join(dir, "meta.json"))]);
    const cwd = typeof meta?.workspacePaths?.[0] === "string" ? meta.workspacePaths[0] : null;
    for (const turn of Array.isArray(record?.turns) ? record.turns : []) {
      const at = Date.parse(turn?.endedAt);
      if (!(at >= since)) continue;
      for (const [model, u] of Object.entries<any>(turn.modelUsage ?? {})) {
        // Input includes what came from the cache; output includes reasoning.
        const tokens = num(u?.inputTokens) + num(u?.outputTokens) + num(u?.cacheCreationTokens);
        if (tokens > 0) sink.usage({ tool: "cursor", at, tokens, cacheRead: num(u?.cachedReadTokens), model, session: id, cwd });
      }
    }
  }));

  // One folder per working directory, named by its URL-encoded path.
  for (const file of await recentJsonlFiles([join(cursorHome(), "sessions")], since)) {
    if (basename(file) !== "prompt_history.jsonl") continue;
    let cwd: string | null = null;
    try {
      cwd = decodeURIComponent(basename(dirname(file)));
    } catch {}
    await forEachJsonLine(file, '"prompt"', (record) => {
      const at = Date.parse(record?.timestamp);
      if (!(at >= since) || headless.has(record.session_id) || record.is_bash) return;
      sink.prompt?.({ tool: "cursor", at, cwd, text: typeof record.prompt === "string" ? record.prompt : "" });
    });
  }

  // Before that, the CLI kept chats without any token count.
  const chats = [join(homeDir(), ".cursor", "chats"), ...await under(cliProxyDir(), "cursor-native", "chats")];
  for (const chat of (await Promise.all((await Promise.all(chats.map((dir) => under(dir)))).flat().map((dir) => under(dir)))).flat()) {
    const info = await stat(join(chat, "store.db")).catch(() => null);
    if (info && info.mtimeMs >= since) return sink.warn?.("cursor-old-sessions");
  }
}

// --------------------------------------------------------------- CodeBuddy

async function readCodeBuddy(since: number, sink: HarnessSink): Promise<void> {
  // The CLI's own directory, each WorkBuddy alias's, and the WorkBuddy desktop
  // apps', which run the same agent and write the same logs.
  const dirs = [
    process.env.CODEBUDDY_CONFIG_DIR?.trim() || join(homeDir(), ".codebuddy"),
    join(homeDir(), ".codebuddy"), join(homeDir(), ".workbuddy"), join(homeDir(), ".workbuddy-ai"),
    ...await under(cliProxyDir(), "codebuddy-native"),
  ];
  const seen = new Set<string>();
  for (const file of await recentJsonlFiles(dirs.map((dir) => join(dir, "projects")), since)) {
    let turn: Turn | null = null;
    const closeTurn = () => {
      if (turn) sink.turn?.(turn);
      turn = null;
    };
    await forEachJsonLine(file, ['"usage"', '"role":"user"', '"type":"function_call"'], (record) => {
      const at = num(record?.timestamp);
      if (at < since) return;
      const cwd = typeof record.cwd === "string" && record.cwd ? record.cwd : null;
      const extra = record.providerData ?? {};
      if (record.type === "message" && record.role === "user") {
        const text = codeBuddyHumanText(record);
        if (text === null) return;
        closeTurn();
        turn = { tool: "codebuddy", at, steps: 0, durationMs: 0 };
        sink.prompt?.({ tool: "codebuddy", at, cwd, text });
        return;
      }
      if (turn) {
        const t: Turn = turn;
        if (at - (t.at + t.durationMs) > TURN_IDLE_MS) closeTurn();
        else {
          t.durationMs = Math.max(t.durationMs, at - t.at);
          if (record.type === "function_call") t.steps++;
        }
      }
      // Input includes what came from the cache. The usage sits on one record per answer.
      const usage = extra.usage;
      const tokens = num(usage?.inputTokens) + num(usage?.outputTokens);
      const key = String(extra.messageId ?? record.id);
      if (tokens <= 0 || seen.has(key)) return;
      seen.add(key);
      sink.usage({
        tool: "codebuddy", at, tokens, cacheRead: num(record.message?.usage?.cache_read_input_tokens),
        model: typeof extra.model === "string" && extra.model ? extra.model : "unknown",
        session: typeof record.sessionId === "string" ? record.sessionId : basename(file, ".jsonl"), cwd,
      });
    });
    closeTurn();
  }
}

/** What the person typed; null for context and command output the CLI adds as a user message. */
function codeBuddyHumanText(record: any): string | null {
  if (record.providerData?.skipRun || !Array.isArray(record.content)) return null;
  const text = record.content.filter((b: any) => b?.type === "input_text").map((b: any) => b.text).join("\n");
  // The desktop app wraps the request, after blocks of its own context.
  const typed = (/<user_query>([\s\S]*)<\/user_query>/.exec(text)?.[1] ?? text).trim();
  return typed && !typed.startsWith("<") ? typed : null;
}
