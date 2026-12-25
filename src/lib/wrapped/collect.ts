import { readdir, readFile, realpath, stat } from "fs/promises";
import { createHash } from "crypto";
import { basename, join } from "path";
import { forEachJsonLine, recentJsonlFiles } from "../jsonl-files";
import { CommittedChange, dedupeCommits, git, repoName, repoNameFromUrl, scanCommittedLines } from "../git-lines";
import {
  CLAUDE_DIR,
  CLAUDE_JSON,
  CLAUDE_PROFILES_DIR,
  CODEX_DIR,
  homeDir,
  OPENCODE_PROFILES_DIR,
  openCodeProfileV2DatabaseFile,
} from "../paths";
import { localDay } from "../activity";
import { coworkConfigDirs, isCoworkFolder } from "../desktop-apps";
import { readHarnessLogs } from "../harness-logs";
import { readUsageLedger } from "../usage-ledger";
import { nativeOpenCodeDatabaseFile, queryWithRetry } from "../../providers/opencode/native";

// Everything `wrapped` reads, gathered once. Only data a new user already has
// on disk counts: each tool's own logs / databases as that tool keeps them, and
// git history. Nothing here needs claudex-switch to have run before; where it
// has, its usage ledger adds the Claude Code usage whose logs are gone.
// Read-only throughout. No credential store is opened; from ~/.claude.json
// (which can also hold account details) only the project paths are kept.
// Prompt text stays in memory: only short repeated phrases reach the report.

export type Tool = "claude" | "codex" | "opencode" | "antigravity" | "cursor" | "codebuddy";
export const TOOLS: Tool[] = ["claude", "codex", "opencode", "antigravity", "cursor", "codebuddy"];

export interface UsageEvent {
  tool: Tool;
  at: number;
  tokens: number;
  /** Tokens re-read from the prompt cache; undefined when the source does not split them out. */
  cacheRead?: number;
  model: string;
  /** null for helper runs (Codex auto-review / spawned agents) that are not a session of their own. */
  session: string | null;
  cwd: string | null;
  /** Set when `tokens` is an estimate, the tool having recorded none: where the true figure probably lies. */
  range?: [low: number, high: number];
  /** Machine the event was recorded on; set when several machines' data are merged. */
  device?: string;
}

export interface PromptEvent {
  tool: Tool;
  at: number;
  cwd: string | null;
  /** What the user typed, as the tool recorded it ("" when it did not, or it came from another machine). */
  text: string;
  device?: string;
}

/** One request from the user and what the agent did before the next one. */
export interface Turn {
  tool: Tool;
  at: number;
  /** Tool calls the agent made. */
  steps: number;
  /** From the request to the agent's last action. */
  durationMs: number;
  device?: string;
}

/** A moment an agent session was working, for concurrency and the agents' clock. */
export interface Ping {
  tool: Tool;
  at: number;
  session: string;
  cwd: string | null;
  device?: string;
}

export interface RepoCommit extends CommittedChange {
  /** Project name of the repo (see repoName). */
  repo: string;
  device?: string;
}

export interface CodexCache {
  tokens: number;
  cacheRead: number;
  /** The same per thread id, so a thread copied to another machine counts once when merging. */
  bySession?: Record<string, [number, number]>;
}

/** A machine whose history is in the data. */
export interface DeviceInfo {
  /** Stable and anonymous: a hash, not the host name. */
  id: string;
  /** What the person calls it; the host name unless they chose another. Stays in the private report. */
  label: string;
  /** Kind of machine ("Mac mini", "MacBook Pro", "Linux", "Windows PC"): the only part a public card names. */
  kind: string;
}

export interface WrappedData {
  year: number;
  since: number;
  until: number;
  usage: UsageEvent[];
  prompts: PromptEvent[];
  turns: Turn[];
  /** Agent activity not already in `usage` (Codex threads counted from its database). */
  pings: Ping[];
  commits: RepoCommit[];
  /** Repos whose history was read. */
  repos: string[];
  warnings: Warning[];
  /**
   * Cache split of Codex threads counted from its database (whose rows carry
   * only a total), read from their rollouts where those still exist.
   */
  codexCache: CodexCache;
  /** Project name → day of the repo's first commit ever. */
  repoBorn: Record<string, string>;
  /** Project name → root commits, used alongside remote identities when merging. */
  repoRoots?: Record<string, string[]>;
  /** Project → hashes of canonical remote identities, never remote URLs or credentials. */
  repoOrigins?: Record<string, string[]>;
  /** Machines merged into this data, this one first; absent for a single machine. */
  devices?: DeviceInfo[];
  /** What merging removed as copies seen on more than one machine. */
  duplicates?: { tokens: number; sessions: number; commits: number; prompts: number };
  /**
   * Working directory → project name: its repo's name, else the folder's name.
   * Directories that are gone and match no repo are absent.
   */
  projectOf: Record<string, string>;
}

type Progress = (message: string) => void;

const TURN_IDLE_MS = 30 * 60_000;

export function yearRange(year: number): { since: number; until: number } {
  return {
    since: new Date(year, 0, 1).getTime(),
    until: new Date(year + 1, 0, 1).getTime(),
  };
}

export interface CollectOptions {
  progress?: Progress;
  /** Language of the progress messages (default: English). */
  lang?: "zh" | "en";
  /** More directories whose repos count, besides those the AI tools worked in. */
  extraDirs?: string[];
}

interface Sink {
  inYear: (at: number) => boolean;
  since: number;
  until: number;
  usage: UsageEvent[];
  prompts: PromptEvent[];
  turns: Turn[];
  pings: Ping[];
  dirs: Set<string>;
  /** Codex records each thread's origin URL, which names the repo of a folder since deleted. */
  originOf: Map<string, string>;
  /** Project names already known: usage from the ledger names its project, not its folder. */
  projectNames: Record<string, string>;
  warnings: Warning[];
  codexCache: CodexCache;
}

/** Sources that exist but could not be read, so their figures are incomplete. */
export const WARNINGS = [
  "codex-db-unreadable", "codex-compressed-unreadable", "opencode-db-unreadable", "antigravity-db-unreadable",
  "cursor-db-unreadable", "cursor-old-sessions", "cursor-app-tokens", "git-missing",
] as const;
export type Warning = (typeof WARNINGS)[number];

export async function collectWrappedData(year: number, options: CollectOptions = {}): Promise<WrappedData> {
  const progress = options.progress ?? (() => {});
  const { since, until } = yearRange(year);
  const sink: Sink = {
    inYear: (at: number) => at >= since && at < until,
    since,
    until,
    usage: [],
    prompts: [],
    turns: [],
    pings: [],
    dirs: new Set<string>([process.cwd(), ...(options.extraDirs ?? [])]),
    originOf: new Map(),
    projectNames: {},
    warnings: [],
    codexCache: { tokens: 0, cacheRead: 0, bySession: {} },
  };

  const reading = (zh: string, en: string) => progress(options.lang === "zh" ? `正在读取 ${zh}` : `Reading ${en}`);
  reading("Claude Code 日志", "Claude Code logs");
  await collectClaude(sink).catch(() => {});
  reading("Codex 记录", "Codex history");
  await collectCodex(sink).catch(() => {});
  reading("OpenCode 记录", "OpenCode history");
  await collectOpenCode(sink).catch(() => {});
  reading("Antigravity、Cursor、CodeBuddy 记录", "Antigravity, Cursor and CodeBuddy history");
  await readHarnessLogs(since, {
    usage: (event) => {
      if (!sink.inYear(event.at)) return;
      if (event.cwd) sink.dirs.add(event.cwd);
      sink.usage.push(event);
    },
    prompt: (event) => {
      if (!sink.inYear(event.at)) return;
      if (event.cwd) sink.dirs.add(event.cwd);
      sink.prompts.push(event);
    },
    turn: (turn) => { if (sink.inYear(turn.at)) sink.turns.push(turn); },
    ping: (ping) => {
      if (!sink.inYear(ping.at)) return;
      if (ping.cwd) sink.dirs.add(ping.cwd);
      sink.pings.push(ping);
    },
    warn: (warning) => warn(sink, warning),
  });

  reading("git 提交历史", "git history");
  if ((await git(["--version"])) === null) warn(sink, "git-missing");
  const { projectOf, tops, names } = await nameProjects(sink.dirs, sink.originOf);
  Object.assign(projectOf, sink.projectNames);
  const repos = [...tops].sort(([a], [b]) => a.localeCompare(b));
  const repoBorn: Record<string, string> = {};
  const repoRoots: Record<string, string[]> = {};
  const repoOrigins: Record<string, string[]> = {};
  const scanned = await Promise.all(repos.map(async ([common, top]) => {
    const name = names.get(common)!;
    const origin = await git(["-C", top, "config", "--get", "remote.origin.url"]);
    const identity = origin ? repoIdentity(origin.trim()) : null;
    if (identity) repoOrigins[name] = [...new Set([...(repoOrigins[name] ?? []), identity])];
    const roots = (await git(["-C", top, "log", "--max-parents=0", "--branches", "--remotes", "--format=%H %ad", "--date=short"]))
      ?.trim().split("\n").filter(Boolean).map((line) => line.split(" ")) ?? [];
    const born = roots.map(([, day]) => day!).filter(Boolean).sort()[0];
    if (born && (!repoBorn[name] || born < repoBorn[name]!)) repoBorn[name] = born;
    repoRoots[name] = [...new Set([...(repoRoots[name] ?? []), ...roots.map(([hash]) => hash!)])].sort();
    const changes = await scanCommittedLines(top, since);
    return (changes ?? []).map((change) => ({ ...change, repo: name }));
  }));
  const commits = dedupeCommits(scanned)
    .filter((commit) => commit.day < `${year + 1}`);
  return {
    year, since, until,
    usage: sink.usage, prompts: sink.prompts, turns: sink.turns, pings: sink.pings, warnings: sink.warnings, codexCache: sink.codexCache,
    commits, repos: repos.map(([, top]) => top), repoBorn, repoRoots, repoOrigins, projectOf,
  };
}

/** Working directory → project name, and the repos (common dir → a checkout, and → name) behind them. */
export async function nameProjects(dirs: Iterable<string>, originOf = new Map<string, string>()) {
  const projectOf: Record<string, string> = {};
  const commonOf: Record<string, string> = {};
  const tops = new Map<string, string>();
  await Promise.all([...dirs].map(async (dir) => {
    if (!(await stat(dir).catch(() => null))?.isDirectory()) return;
    // The home folder is named by the user's login: keep it out of a shared report.
    projectOf[dir] = dir === homeDir() ? "~" : basename(dir);
    const out = await git(["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"]);
    const [common, top] = out?.trim().split("\n") ?? [];
    if (!common || !top) return;
    if (!tops.has(common)) tops.set(common, top);
    commonOf[dir] = common;
  }));
  // Worktrees and clones of one repo all go by the repo's name.
  const names = new Map<string, string>();
  await Promise.all([...tops].map(async ([common, top]) => names.set(common, await repoName(top))));
  for (const [dir, common] of Object.entries(commonOf)) projectOf[dir] = names.get(common)!;
  for (const [dir, url] of originOf) {
    const name = repoNameFromUrl(url);
    if (name && !projectOf[dir]) projectOf[dir] = name;
  }
  return { projectOf, tops, names };
}

/** Each warning once, however many places hit it. */
function warn(sink: Sink, warning: Warning): void {
  if (!sink.warnings.includes(warning)) sink.warnings.push(warning);
}

async function claudeConfigDirs(): Promise<string[]> {
  const dirs = [CLAUDE_DIR(), ...await coworkConfigDirs()];
  const override = process.env.CLAUDE_CONFIG_DIR?.trim();
  if (override) dirs.push(override);
  return readdir(CLAUDE_PROFILES_DIR())
    .then((profiles) => [...dirs, ...profiles.map((p) => join(CLAUDE_PROFILES_DIR(), p, "config"))])
    .catch(() => dirs);
}

async function uniqueExisting(paths: string[]): Promise<string[]> {
  const real = await Promise.all(paths.map((p) => realpath(p).catch(() => null)));
  return [...new Set(real.filter((p): p is string => p !== null))];
}

/** Text the user typed in a Claude Code user record, or null for tool results, commands and injected context. */
function claudeHumanText(record: any): string | null {
  if (record?.type !== "user" || record.isMeta || record.isSidechain || record.userType !== "external") return null;
  // Non-interactive runs (`claude -p`, SDK) are scripts, not a person typing.
  if (typeof record.entrypoint === "string" && record.entrypoint.startsWith("sdk")) return null;
  const content = record.message?.content;
  let text: string | null = null;
  if (typeof content === "string") text = content;
  else if (Array.isArray(content)) {
    if (content.some((block: any) => block?.type === "tool_result")) return null;
    text = content.filter((block: any) => block?.type === "text").map((block: any) => block.text).join("\n");
  }
  if (!text || !text.trim()) return null;
  const trimmed = text.trimStart();
  if (trimmed.startsWith("<") || trimmed.startsWith("Caveat:") || trimmed.startsWith("[Request interrupted")) return null;
  return text;
}

/** Claude Code's session logs changed since `since`, in every config dir. */
export async function claudeLogFiles(since: number): Promise<string[]> {
  return recentJsonlFiles((await claudeConfigDirs()).map((d) => join(d, "projects")), since);
}

/** One assistant message's identity, the same in every copy of the log. */
export type ClaudeUsage = UsageEvent & { key: string; session: string };

/** A prompt as the session log has it, with the app it was typed in ("cli", "claude-desktop", "local-agent" for Cowork…). */
export type ClaudePrompt = PromptEvent & { session: string; entrypoint: string };

/** Every message's usage (once) and every user turn in these logs. Shared by the report and the usage ledger. */
export async function readClaudeLogs(
  files: string[], onUsage: (event: ClaudeUsage) => void, onTurn: (turn: Turn) => void, onPrompt?: (prompt: ClaudePrompt) => void,
): Promise<void> {
  const cwdOf = (record: any): string | null => (typeof record.cwd === "string" && !isCoworkFolder(record.cwd) ? record.cwd : null);
  // One assistant message is written as several lines sharing its usage.
  const seen = new Set<string>();
  for (const file of files) {
    let turn: Turn | null = null;
    const closeTurn = () => {
      if (turn) onTurn(turn);
      turn = null;
    };
    // Tool results are "user" records too; their (often huge) lines are skipped unparsed.
    await forEachJsonLine(file, ['"usage"', '"type":"user"'], (record) => {
      const at = Date.parse(record?.timestamp);
      if (record?.type === "user") {
        const text = claudeHumanText(record);
        if (text === null) return;
        if (Number.isFinite(at)) onPrompt?.({ tool: "claude", at, cwd: cwdOf(record), text, session: String(record.sessionId), entrypoint: String(record.entrypoint ?? "cli") });
        closeTurn();
        turn = { tool: "claude", at, steps: 0, durationMs: 0 };
        return;
      }
      const message = record?.message;
      const u = message?.usage;
      if (record?.type !== "assistant" || !u || !Number.isFinite(at)) return;
      if (turn && !record.isSidechain) {
        const t: Turn = turn;
        // A session left open and picked up hours later is not one long run.
        if (at - (t.at + t.durationMs) > TURN_IDLE_MS) {
          closeTurn();
        } else {
          if (Array.isArray(message.content)) t.steps += message.content.filter((b: any) => b?.type === "tool_use").length;
          t.durationMs = Math.max(t.durationMs, at - t.at);
        }
      }
      const key = createHash("sha256").update(`${message.id}:${record.requestId}`).digest("base64url").slice(0, 12);
      if (seen.has(key)) return;
      seen.add(key);
      const cacheRead = num(u.cache_read_input_tokens);
      const tokens = num(u.input_tokens) + num(u.output_tokens) + num(u.cache_creation_input_tokens) + cacheRead;
      if (tokens <= 0) return;
      onUsage({
        tool: "claude",
        at,
        tokens,
        cacheRead,
        model: typeof message.model === "string" && !message.model.startsWith("<") ? message.model : "unknown",
        session: typeof record.sessionId === "string" ? record.sessionId : file,
        cwd: cwdOf(record),
        key,
      });
    }, (line) => !(line.includes('"type":"user"') && line.includes('"tool_use_id"')));
    closeTurn();
  }
}

async function collectClaude(sink: Sink): Promise<void> {
  const configDirs = await claudeConfigDirs();

  // Transcripts: Claude Code deletes them after cleanupPeriodDays (30 by default).
  const keys = new Set<string>();
  const turnsAt = new Set<number>();
  const loggedDays = new Set<string>();
  const appPrompts: ClaudePrompt[] = [];
  await readClaudeLogs(await claudeLogFiles(sink.since), ({ key, ...event }) => {
    if (!sink.inYear(event.at)) return;
    keys.add(key);
    loggedDays.add(localDay(event.at));
    if (event.cwd) sink.dirs.add(event.cwd);
    sink.usage.push(event);
  }, (turn) => {
    if (!sink.inYear(turn.at)) return;
    turnsAt.add(turn.at);
    sink.turns.push(turn);
  }, (prompt) => { if (prompt.entrypoint !== "cli" && sink.inYear(prompt.at)) appPrompts.push(prompt); });

  // What claudex-switch noted down from logs that have been deleted since.
  const ledger = await readUsageLedger(sink.since, sink.until);
  for (const row of ledger.usage) {
    if (keys.has(row.key)) continue;
    const { key: _key, project, ...event } = row;
    const cwd = project === null ? null : `@ledger:${project}`;
    if (cwd) sink.projectNames[cwd] = project!;
    loggedDays.add(localDay(event.at));
    sink.usage.push({ tool: "claude", ...event, cwd });
  }
  for (const turn of ledger.turns) if (!turnsAt.has(turn.at)) sink.turns.push({ tool: "claude", ...turn });

  // Older still: Claude Code's own statistics, for days with no log left.
  for (const file of await uniqueExisting(configDirs.map((d) => join(d, "stats-cache.json")))) {
    try {
      for (const event of claudeStatsUsage(JSON.parse(await readFile(file, "utf-8")))) {
        if (sink.inYear(event.at) && !loggedDays.has(localDay(event.at))) sink.usage.push(event);
      }
    } catch {}
  }

  // Prompt history: what the user typed, kept separately from transcripts.
  const inHistory = new Set<string>();
  for (const file of await uniqueExisting(configDirs.map((d) => join(d, "history.jsonl")))) {
    await forEachJsonLine(file, '"timestamp"', (record) => {
      if (typeof record?.sessionId === "string") inHistory.add(record.sessionId);
      const at = num(record?.timestamp);
      if (!sink.inYear(at)) return;
      const cwd = typeof record.project === "string" ? record.project : null;
      if (cwd) sink.dirs.add(cwd);
      sink.prompts.push({ tool: "claude", at, cwd, text: typeof record.display === "string" ? record.display : "" });
    });
  }

  // The Claude desktop app writes no prompt history: its prompts are in the session logs alone.
  for (const { session, entrypoint: _entrypoint, ...prompt } of appPrompts) {
    if (inHistory.has(session)) continue;
    if (prompt.cwd) sink.dirs.add(prompt.cwd);
    sink.prompts.push(prompt);
  }

  // Every project directory Claude Code was ever opened in (keys only).
  for (const file of await uniqueExisting([CLAUDE_JSON(), ...configDirs.map((d) => join(d, ".claude.json"))])) {
    try {
      const projects = JSON.parse(await readFile(file, "utf-8"))?.projects;
      if (projects && typeof projects === "object") for (const dir of Object.keys(projects)) sink.dirs.add(dir);
    } catch {}
  }
}

/**
 * Usage per day and model from Claude Code's `stats-cache.json`. The file has
 * each model's full total (cache included) but per day only input + output, so
 * the total is spread over the days in that proportion: right per model, an
 * estimate per day. No session, hour of day or project is known.
 */
export function claudeStatsUsage(stats: any): UsageEvent[] {
  const daily = (Array.isArray(stats?.dailyModelTokens) ? stats.dailyModelTokens : [])
    .filter((d: any) => /^\d{4}-\d{2}-\d{2}$/.test(d?.date) && d.tokensByModel && typeof d.tokensByModel === "object");
  const sums = new Map<string, number>();
  for (const day of daily) for (const [model, n] of Object.entries(day.tokensByModel)) sums.set(model, (sums.get(model) ?? 0) + num(n));
  // Two machines' own files must not look like copies of one another when merged; a synced copy must.
  const offset = parseInt(createHash("sha256").update(String(stats?.firstSessionDate)).digest("hex").slice(0, 8), 16) % 3_600_000;
  const events: UsageEvent[] = [];
  for (const day of daily) {
    for (const [model, n] of Object.entries(day.tokensByModel)) {
      const u = stats.modelUsage?.[model];
      const share = num(n) / (sums.get(model) || 1);
      const cacheRead = num(u?.cacheReadInputTokens);
      const total = num(u?.inputTokens) + num(u?.outputTokens) + num(u?.cacheCreationInputTokens) + cacheRead;
      if (total * share < 1) continue;
      events.push({
        tool: "claude", at: new Date(`${day.date}T12:00:00`).getTime() + offset, tokens: Math.round(total * share),
        cacheRead: Math.round(cacheRead * share), model, session: null, cwd: null,
      });
    }
  }
  return events;
}

function codexHome(): string {
  return process.env.CODEX_HOME?.trim() || CODEX_DIR();
}

/** Codex's thread database (`state_<n>.sqlite`), newest schema first. */
async function codexStateDatabase(): Promise<string | null> {
  const names = await readdir(codexHome()).catch(() => [] as string[]);
  const versions = names
    .map((name) => /^state_(\d+)\.sqlite$/.exec(name))
    .filter((m): m is RegExpExecArray => m !== null)
    .sort((a, b) => Number(b[1]) - Number(a[1]));
  return versions[0] ? join(codexHome(), versions[0][0]) : null;
}

async function collectCodex(sink: Sink): Promise<void> {
  // The thread database keeps every thread with its token total, including
  // threads whose rollout file is gone. Rollout files add what it lacks:
  // tokens of threads it does not list (older Codex, unreadable database),
  // and for every thread its turns and activity times.
  // Thread ids, not paths: the database records the path a thread was written
  // through, which for a private CODEX_HOME differs from the ~/.codex path.
  const covered = new Set<string>();
  const helperThreads = new Set<string>();
  const threadCwd = new Map<string, string>();
  const db = await codexStateDatabase();
  const rows = db ? await queryWithRetry(db,
    `SELECT id, created_at, cwd, model, tokens_used, source, git_origin_url FROM threads
     WHERE created_at >= ${Math.floor(sink.since / 1000)}`) : null;
  if (db && rows === null) warn(sink, "codex-db-unreadable");
  for (const row of rows ?? []) {
    if (typeof row.id !== "string") continue;
    covered.add(row.id);
    const cwd = typeof row.cwd === "string" && row.cwd ? row.cwd : null;
    if (cwd) threadCwd.set(row.id, cwd);
    if (cwd && typeof row.git_origin_url === "string" && row.git_origin_url) sink.originOf.set(cwd, row.git_origin_url);
    // Sources are "cli", "exec", "vscode"…; helper agents carry a JSON object.
    const helper = typeof row.source === "string" && row.source.startsWith("{");
    if (helper) helperThreads.add(row.id);
    const at = num(row.created_at) * 1000;
    const tokens = num(row.tokens_used);
    if (!sink.inYear(at) || tokens <= 0) continue;
    if (cwd) sink.dirs.add(cwd);
    sink.usage.push({
      tool: "codex",
      at,
      tokens,
      model: typeof row.model === "string" && row.model ? row.model : "unknown",
      session: helper ? null : row.id,
      cwd,
    });
  }

  const files = await recentJsonlFiles([join(codexHome(), "sessions"), join(codexHome(), "archived_sessions")], sink.since, true);
  // A rollout caught mid-compression exists both plain and as .zst: read it once.
  const seenIds = new Set<string>();
  for (const file of files.sort()) {
    const fileId = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/.exec(file)?.[1];
    if (fileId && seenIds.has(fileId)) continue;
    if (fileId) seenIds.add(fileId);
    const countTokens = !(fileId && covered.has(fileId));
    // token_count carries the session's running total (it can repeat after a
    // rate-limit update), so each event contributes only its increase.
    let previous = 0;
    let previousCached = 0;
    let session: string = fileId ?? file;
    let helper = fileId ? helperThreads.has(fileId) : false;
    let cwd: string | null = fileId ? threadCwd.get(fileId) ?? null : null;
    let model = "unknown";
    let turn: Turn | null = null;
    const closeTurn = () => {
      if (turn && sink.inYear(turn.at)) sink.turns.push(turn);
      turn = null;
    };
    const read = await forEachJsonLine(file, [
      '"token_count"', '"turn_context"', '"session_meta"', '"task_started"', '"task_complete"',
      '"function_call"', '"custom_tool_call"',
    ], (record) => {
      const payload = record?.payload;
      const at = Date.parse(record?.timestamp);
      if (record?.type === "session_meta") {
        if (typeof payload?.id === "string") session = payload.id;
        if (payload?.source && typeof payload.source === "object") helper = true;
        if (typeof payload?.cwd === "string") {
          cwd = payload.cwd;
          sink.dirs.add(payload.cwd);
        }
      } else if (record?.type === "turn_context") {
        if (typeof payload?.model === "string") model = payload.model;
      } else if (payload?.type === "task_started") {
        closeTurn();
        // Older rollouts lack the trigger; their interactive turns were all the user's.
        const trigger = payload.turn_attribution?.turn_trigger;
        if (!helper && (trigger === undefined || trigger === "user")) turn = { tool: "codex", at, steps: 0, durationMs: 0 };
      } else if (payload?.type === "task_complete") {
        if (turn) {
          const t: Turn = turn;
          t.durationMs = num(payload.duration_ms) || Math.max(0, at - t.at);
        }
        closeTurn();
      } else if (record?.type === "response_item" && (payload?.type === "function_call" || payload?.type === "custom_tool_call")) {
        if (turn) (turn as Turn).steps++;
      } else if (payload?.type === "token_count") {
        const usage = payload?.info?.total_token_usage;
        const total = num(usage?.total_tokens);
        if (total <= previous) return;
        const cached = num(usage?.cached_input_tokens);
        if (sink.inYear(at)) {
          if (!helper) sink.pings.push({ tool: "codex", at, session, cwd });
          if (countTokens) {
            sink.usage.push({
              tool: "codex", at, tokens: total - previous, cacheRead: Math.max(0, cached - previousCached),
              model, session: helper ? null : session, cwd,
            });
          }
        }
        previous = total;
        previousCached = cached;
      }
    });
    closeTurn();
    if (!read) warn(sink, "codex-compressed-unreadable");
    if (!countTokens) {
      sink.codexCache.tokens += previous;
      sink.codexCache.cacheRead += previousCached;
      sink.codexCache.bySession![fileId!] = [previous, previousCached];
    }
  }

  // Prompt history: one line per message the user sent.
  await forEachJsonLine(join(codexHome(), "history.jsonl"), '"ts"', (record) => {
    const at = num(record?.ts) * 1000;
    if (!sink.inYear(at)) return;
    sink.prompts.push({
      tool: "codex", at, cwd: threadCwd.get(record.session_id) ?? null,
      text: typeof record.text === "string" ? record.text : "",
    });
  });
}

async function collectOpenCode(sink: Sink): Promise<void> {
  const dbs = [nativeOpenCodeDatabaseFile()];
  for (const profileId of await readdir(OPENCODE_PROFILES_DIR()).catch(() => [])) {
    dbs.push(openCodeProfileV2DatabaseFile(profileId));
  }
  const seen = new Set<string>();
  for (const db of await uniqueExisting(dbs)) {
    const tables = await queryWithRetry(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_message'");
    if (tables === null) {
      warn(sink, "opencode-db-unreadable");
      continue;
    }
    if (!tables.length) continue;
    const range = `m.time_created >= ${Math.floor(sink.since)} AND m.time_created < ${Math.floor(sink.until)}`;
    const messages = await queryWithRetry(db,
      `SELECT m.id, m.session_id, m.type, m.time_created AS at, s.directory,
         coalesce(json_extract(m.data, '$.model.id'), json_extract(m.data, '$.modelID')) AS model,
         CASE WHEN m.type = 'user' THEN json_extract(m.data, '$.text') END AS text,
         coalesce(json_extract(m.data, '$.tokens.cache.read'), 0) AS cache_read,
         coalesce(json_extract(m.data, '$.tokens.input'), 0) + coalesce(json_extract(m.data, '$.tokens.output'), 0) +
         coalesce(json_extract(m.data, '$.tokens.reasoning'), 0) + coalesce(json_extract(m.data, '$.tokens.cache.read'), 0) +
         coalesce(json_extract(m.data, '$.tokens.cache.write'), 0) AS tokens
       FROM session_message m LEFT JOIN session_v2 s ON s.id = m.session_id
       WHERE m.type IN ('assistant', 'user') AND ${range}`);
    if (messages === null) warn(sink, "opencode-db-unreadable");
    for (const row of messages ?? []) {
      if (typeof row.id !== "string" || seen.has(row.id)) continue;
      seen.add(row.id);
      const cwd = typeof row.directory === "string" && row.directory ? row.directory : null;
      if (cwd) sink.dirs.add(cwd);
      if (row.type === "user") {
        sink.prompts.push({ tool: "opencode", at: num(row.at), cwd, text: typeof row.text === "string" ? row.text : "" });
      } else if (num(row.tokens) > 0) {
        sink.usage.push({
          tool: "opencode",
          at: num(row.at),
          tokens: num(row.tokens),
          cacheRead: num(row.cache_read),
          model: typeof row.model === "string" && row.model ? basename(row.model) : "unknown",
          session: typeof row.session_id === "string" ? row.session_id : null,
          cwd,
        });
      }
    }
  }
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** HTTPS and SSH forms of the same hosted repository share one opaque identity. */
export function repoIdentity(remote: string): string | null {
  const scp = /^[^/@:]+@([^/:]+):(.+)$/.exec(remote);
  try {
    const url = new URL(scp ? "ssh://" + scp[1] + "/" + scp[2] : remote);
    if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol)) return null;
    const host = url.hostname.toLowerCase();
    let path = url.pathname.replace(/\/$/, "").replace(/\.git$/, "");
    if (host === "github.com") path = path.toLowerCase();
    return createHash("sha256").update(host + (url.port ? ":" + url.port : "") + path).digest("hex");
  } catch { return null; }
}
