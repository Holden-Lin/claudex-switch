import { readdir, readFile, stat } from "fs/promises";
import { basename, dirname, join } from "path";
import { fileURLToPath } from "url";
import { queryRows, queryWithRetry } from "../providers/opencode/native";
import { forEachJsonLine, recentJsonlFiles } from "./jsonl-files";
import { CLAUDE_PROFILES_DIR, CLAUDEX_DIR, homeDir } from "./paths";
import { appDataDir } from "./desktop-apps";
import type { Ping, PromptEvent, Turn, UsageEvent, Warning } from "./wrapped/collect";

// Local history of the other tools an alias can start, as a CLI or as its
// desktop app: Antigravity (agy), Cursor and CodeBuddy. One reader each, shared by the yearly report and the
// 30-day trend. Read-only; login files beside the history are never opened.
// The formats are the tools' own and undocumented, so anything that does not
// look as expected is skipped.

export interface HarnessSink {
  usage: (event: UsageEvent) => void;
  prompt?: (event: PromptEvent) => void;
  turn?: (turn: Turn) => void;
  /** A moment a session was active that has no token count. */
  ping?: (ping: Ping) => void;
  /** A source that exists but has no usable figures. */
  warn?: (warning: Warning) => void;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const TURN_IDLE_MS = 30 * 60_000;

/** `<root>/<each entry>/<rest>` */
async function under(root: string, ...rest: string[]): Promise<string[]> {
  return (await readdir(root).catch(() => [] as string[])).map((name) => join(root, name, ...rest));
}

/**
 * Usage a tool did not record, worked out from what it did: `tokens` is the
 * likely figure and the true one is probably within `spread` times of it.
 */
const estimate = (tokens: number, spread: number): Pick<UsageEvent, "tokens" | "range"> =>
  ({ tokens: Math.round(tokens), range: [Math.round(tokens / spread), Math.round(tokens * spread)] });

const cliProxyDir = () => join(CLAUDEX_DIR(), "cliproxyapi");

export async function readHarnessLogs(since: number, sink: HarnessSink): Promise<void> {
  await Promise.all([
    readAntigravity(since, sink)
      .catch((): Sample[] => { sink.warn?.("antigravity-db-unreadable"); return []; })
      .then((samples) => readAntigravityApp(since, sink, samples)).catch(() => {}),
    readCursor(since, sink).catch(() => {}),
    readCursorApp(since, sink).catch(() => sink.warn?.("cursor-db-unreadable")),
    readCodeBuddy(since, sink).catch(() => {}),
  ]);
}

// ------------------------------------------------------------- Antigravity

type Proto = Map<number, number | Buffer>;

/** Top-level fields of a protobuf message, the first of each. */
export function protoFields(bytes: Buffer): Proto {
  const fields: Proto = new Map();
  for (const [field, value] of protoEntries(bytes)) if (!fields.has(field)) fields.set(field, value);
  return fields;
}

/** Every top-level field in order; stops where the bytes stop making sense. */
function protoEntries(bytes: Buffer): Array<[number, number | Buffer]> {
  const entries: Array<[number, number | Buffer]> = [];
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
    entries.push([field, value]);
  }
  return entries;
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

/** A conversation's steps and the tokens it took. */
type Sample = [steps: number, tokens: number];

/** Returns what each conversation took, for estimating the app's. */
async function readAntigravity(since: number, sink: HarnessSink): Promise<Sample[]> {
  const samples: Sample[] = [];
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
      let spent = 0;
      const add = (at: number, model: string, usage: Proto, fallbackKey: string) => {
        const cacheRead = int(usage, 5);
        const tokens = int(usage, 2) + int(usage, 3) + int(usage, 4) + cacheRead;
        spent += tokens;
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
      samples.push([rows.filter((row) => row.kind === 1).length, spent]);
    };
    // Read eight at a time, counted in a fixed order so a copied call always goes to the same conversation.
    files.sort();
    for (let i = 0; i < files.length; i += 8) {
      const batch = files.slice(i, i + 8);
      const read = await Promise.all(batch.map((file) => queryWithRetry(file, CONVERSATION_SQL)));
      batch.forEach((file, k) => count(file, read[k]!));
    }
  }
  return samples;
}

// Tokens grow a little faster than steps, as each model call re-reads a longer
// conversation: tokens = scale × steps ^ power. Checked on 557 agy
// conversations of one machine, whose tokens are known: fitted on some and
// tried on the others of 20 steps or more, single ones came out at 0.7–1.3
// times the truth and their sum at 0.99.
const TYPICAL = { scale: 5500, power: 1.39, spread: 2 };
const OWN_SPREAD = 1.5;
const LONGEST_KNOWN = 600;

/** The estimate for a conversation of so many steps, from the person's own agy conversations when there are enough. */
export function tokensBySteps(samples: Sample[]): (steps: number) => { tokens: number; spread: number } {
  const known = samples.filter(([steps, tokens]) => steps >= 10 && tokens > 0).map(([s, t]) => [Math.log(s), Math.log(t)] as const);
  let { scale, power, spread } = TYPICAL;
  if (known.length >= 20) {
    const mean = (k: 0 | 1) => known.reduce((sum, p) => sum + p[k], 0) / known.length;
    const [mx, my] = [mean(0), mean(1)];
    const width = known.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
    const slope = width ? known.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / width : 0;
    // Another slope than this means the samples say little about length.
    if (slope >= 1 && slope <= 2) [scale, power, spread] = [Math.exp(my - slope * mx), slope, OWN_SPREAD];
  }
  // Beyond the longest conversations seen, in proportion.
  return (steps) => ({ tokens: scale * Math.min(steps, LONGEST_KNOWN) ** power * Math.max(1, steps / LONGEST_KNOWN), spread });
}

/**
 * The desktop app encrypts its conversations (`conversations/<id>.pb`). Its
 * index beside them is plain: per conversation its folder and when it was
 * created, last written to by the user and last changed, and how many steps it
 * took, from which its tokens are estimated.
 */
async function readAntigravityApp(since: number, sink: HarnessSink, samples: Sample[]): Promise<void> {
  const index = await readFile(join(homeDir(), ".gemini", "antigravity", "agyhub_summaries_proto.pb")).catch(() => null);
  if (!index) return;
  const tokensOf = tokensBySteps(samples);
  for (const [field, entry] of protoEntries(index)) {
    if (field !== 1 || !Buffer.isBuffer(entry)) continue;
    const record = protoFields(entry);
    const session = string(record, 1);
    const about = sub(record, 2);
    if (!session || !int(about, 2)) continue;
    let cwd: string | null = null;
    try {
      cwd = fileURLToPath(string(sub(about, 9), 1));
    } catch {}
    const times = [...new Set([time(sub(about, 7)), time(sub(about, 10)), time(sub(about, 3))])].filter(Boolean);
    const { tokens, spread } = tokensOf(int(about, 2));
    for (const at of times) {
      if (at < since) continue;
      sink.ping?.({ tool: "antigravity", at, session, cwd });
      sink.usage({ tool: "antigravity", at, ...estimate(tokens / times.length, spread), model: "unknown", session, cwd });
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

/** The folder of each editor conversation. */
async function cursorFolders(user: string, database: string): Promise<Map<string, string>> {
  const folders = new Map<string, string>();
  const folderOf = async (workspace: string): Promise<string | null> => {
    try {
      return fileURLToPath(JSON.parse(await readFile(join(workspace, "workspace.json"), "utf-8")).folder);
    } catch {
      return null;
    }
  };
  const list = (rows: Record<string, unknown>[] | null): any[] => {
    try {
      const all = JSON.parse(String(rows?.[0]?.value)).allComposers;
      return Array.isArray(all) ? all : [];
    } catch {
      return [];
    }
  };
  // Cursor keeps the list per workspace, and in later versions one for all of them.
  const query = (key: string) => `SELECT CAST(value AS TEXT) AS value FROM ItemTable WHERE key = '${key}'`;
  const byId = new Map<string, string>();
  const workspaces = await under(join(user, "workspaceStorage"));
  for (let i = 0; i < workspaces.length; i += 8) {
    await Promise.all(workspaces.slice(i, i + 8).map(async (workspace) => {
      const folder = await folderOf(workspace);
      if (!folder) return;
      byId.set(basename(workspace), folder);
      const file = join(workspace, "state.vscdb");
      if (!await stat(file).catch(() => null)) return;
      for (const c of list(await queryRows(file, query("composer.composerData")))) folders.set(c?.composerId, folder);
    }));
  }
  for (const c of list(await queryRows(database, query("composer.composerHeaders")))) {
    const folder = byId.get(c?.workspaceIdentifier?.id);
    if (folder) folders.set(c.composerId, folder);
  }
  return folders;
}

const PING_MS = 5 * 60_000;
// What Cursor sends before a conversation has said anything.
const FIRST_CONTEXT = 20_000;
const CURSOR_SPREAD = 1.3;

/**
 * The Cursor editor: conversations ("composers") and their messages
 * ("bubbles") as JSON in one key-value table.
 *
 * Of each request only the last model call's input is on record (what the
 * context had grown to) with the request's whole output. The calls before it,
 * one per round of tools, each read the context as well, and are what the other
 * tools' figures mostly consist of. Their number is on record too, and their
 * input lay between the context at the end of the request before and at the end
 * of this one, so they are estimated at the middle. Checked on 1,068 Claude
 * Code requests, whose calls are all known, with all but each last one hidden:
 * the last calls alone are 7% of the total, with the estimate it is 95%.
 */
async function readCursorApp(since: number, sink: HarnessSink): Promise<void> {
  const user = join(appDataDir("Cursor"), "User");
  const database = join(user, "globalStorage", "state.vscdb");
  const times = await Promise.all([database, `${database}-wal`].map((f) => stat(f).then((s) => s.mtimeMs, () => 0)));
  if (!times[0] || Math.max(...times) < since) return;
  // Figures and flags only; of what the person typed, enough to tell a short phrase.
  // The key range reads just the messages of the conversations in question.
  const rows = await queryWithRetry(database, `
    WITH raw AS (
      SELECT substr(key, 14) AS id, CASE WHEN json_valid(value) THEN value END AS v
      FROM cursorDiskKV WHERE key >= 'composerData:' AND key < 'composerData;'
    ), c AS (
      SELECT id, json_extract(v, '$.createdAt') AS created, json_extract(v, '$.lastUpdatedAt') AS updated,
        json_extract(v, '$.modelConfig.modelName') AS model, json_extract(v, '$.subagentInfo.parentComposerId') AS parent
      FROM raw WHERE v IS NOT NULL
    ), b AS (
      SELECT c.id, c.created, c.model, c.parent, m.key AS bubble, CASE WHEN json_valid(m.value) THEN m.value END AS v
      FROM c CROSS JOIN cursorDiskKV m ON m.key >= 'bubbleId:' || c.id || ':' AND m.key < 'bubbleId:' || c.id || ';'
      WHERE c.updated IS NULL OR c.updated >= ${since} OR c.created >= ${since}
    )
    SELECT id, created, model, parent, substr(bubble, 11 + length(id)) AS bubble, json_extract(v, '$.type') AS type, json_extract(v, '$.createdAt') AS at,
      json_extract(v, '$.modelInfo.modelName') AS own, json_extract(v, '$.workspaceUris[0]') AS uri,
      json_extract(v, '$.tokenCount.inputTokens') AS input, json_extract(v, '$.tokenCount.outputTokens') AS output,
      json_extract(v, '$.toolFormerData.name') IS NOT NULL AS tool, json_extract(v, '$.toolFormerData.modelCallId') AS call,
      CASE WHEN json_extract(v, '$.type') = 1 THEN substr(json_extract(v, '$.text'), 1, 200) END AS text
    FROM b WHERE v IS NOT NULL`);
  if (rows === null) return sink.warn?.("cursor-db-unreadable");
  if (!rows.length) return;

  // The order of the messages, and how full the context was when last used.
  const about = new Map<string, { order: Map<string, number>; context: number }>();
  for (const row of await queryWithRetry(database, `
    WITH raw AS (
      SELECT substr(key, 14) AS id, CASE WHEN json_valid(value) THEN value END AS v
      FROM cursorDiskKV WHERE key >= 'composerData:' AND key < 'composerData;'
    )
    SELECT id, json_extract(v, '$.fullConversationHeadersOnly') AS headers, json_extract(v, '$.contextTokensUsed') AS context FROM raw
    WHERE v IS NOT NULL AND coalesce(json_extract(v, '$.lastUpdatedAt'), ${since}) >= ${since}`) ?? []) {
    const order = new Map<string, number>();
    try {
      (JSON.parse(String(row.headers)) as any[]).forEach((h, i) => order.set(h?.bubbleId, i));
    } catch {}
    about.set(String(row.id), { order, context: num(row.context) });
  }

  interface Message { at: number; dated: boolean; row: Record<string, unknown> }
  const sessions = new Map<string, Message[]>();
  for (const row of rows) {
    // Messages of 2025 and before can lack a time of their own: they get their conversation's.
    const own = Date.parse(String(row.at));
    const at = Number.isFinite(own) ? own : num(row.created);
    if (!(at > 0)) continue;
    const id = String(row.id);
    const messages = sessions.get(id);
    if (messages) messages.push({ at, dated: Number.isFinite(own), row });
    else sessions.set(id, [{ at, dated: Number.isFinite(own), row }]);
  }
  if (!sessions.size) return;

  const folders = await cursorFolders(user, database);
  let uncounted = false;
  for (const [session, messages] of sessions) {
    if (!messages.some((m) => m.at >= since)) continue;
    const { order, context } = about.get(session) ?? { order: new Map<string, number>(), context: 0 };
    const place = (m: Message) => order.get(String(m.row.bubble)) ?? Infinity;
    messages.sort((a, b) => (place(a) === place(b) ? a.at - b.at || Number(a.row.type) - Number(b.row.type) : place(a) - place(b)));
    let cwd = folders.get(session) ?? null;
    if (!cwd) {
      try {
        cwd = fileURLToPath(String(messages.find((m) => m.row.uri)?.row.uri));
      } catch {}
    }
    const helper = !!messages[0]!.row.parent;
    // "default" is Cursor's Auto: it does not say which model answered.
    const name = (value: unknown) => (typeof value === "string" && value && value !== "default" ? value : null);
    let model = name(messages[0]!.row.model) ?? "unknown";
    let turn: Turn | null = null;
    const closeTurn = () => {
      if (turn) sink.turn?.(turn);
      turn = null;
    };
    let pinged = -Infinity;

    // One request: the model calls it took, and the context at the end of it.
    const known = messages.map((m) => num(m.row.input)).filter(Boolean);
    let before = 0;
    let request: { at: number; tools: Set<unknown>; end: number; answered: boolean } | null = null;
    const closeRequest = () => {
      if (!request) return;
      const { at, tools, answered } = request;
      const end = request.end || before || known[0] || context;
      request = null;
      if (!end) {
        if (at >= since) uncounted = true;
        return;
      }
      const start = Math.min(before || FIRST_CONTEXT, end);
      before = end;
      // The last call is on record, or else estimated like those before it.
      const tokens = tools.size * (start + end) / 2 + (answered ? 0 : end);
      if (at >= since && tokens > 0) sink.usage({ tool: "cursor", at, ...estimate(tokens, CURSOR_SPREAD), model, session: helper ? null : session, cwd });
    };
    for (const { at, dated, row } of messages) {
      if (Number(row.type) === 1) {
        closeRequest();
        closeTurn();
        model = name(row.own) ?? model;
        if (helper || at < since) continue;
        sink.prompt?.({ tool: "cursor", at, cwd, text: typeof row.text === "string" ? row.text : "" });
        if (dated) turn = { tool: "cursor", at, steps: 0, durationMs: 0 };
        continue;
      }
      if (turn && dated) {
        const t: Turn = turn;
        if (at - (t.at + t.durationMs) > TURN_IDLE_MS) closeTurn();
        else {
          t.durationMs = Math.max(t.durationMs, at - t.at);
          if (row.tool) t.steps++;
        }
      }
      model = name(row.own) ?? model;
      request ??= { at, tools: new Set(), end: 0, answered: false };
      request.at = Math.max(request.at, at);
      // Tools called together share their model call's id; older versions did not note it.
      if (row.tool) request.tools.add(row.call || row.bubble);
      const tokens = num(row.input) + num(row.output);
      if (tokens > 0) {
        request.end = num(row.input) || request.end;
        request.answered = true;
        if (at >= since) sink.usage({ tool: "cursor", at, tokens, model, session: helper ? null : session, cwd });
      } else if (!helper && at >= since && at - pinged >= PING_MS) {
        pinged = at;
        sink.ping?.({ tool: "cursor", at, session, cwd });
      }
    }
    closeRequest();
    closeTurn();
  }
  if (uncounted) sink.warn?.("cursor-app-tokens");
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
