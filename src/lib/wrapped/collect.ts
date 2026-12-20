import { readdir, readFile, realpath, stat } from "fs/promises";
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
import { nativeOpenCodeDatabaseFile, queryRows } from "../../providers/opencode/native";

// Everything `wrapped` reads, gathered once. Only data a new user already has
// on disk counts: each tool's own logs / databases as that tool keeps them, and
// git history. Nothing here needs claudex-switch to have run before, so
// `npx claudex-wrapped` on a fresh machine sees the same numbers.
// Read-only throughout. No credential store is opened; from ~/.claude.json
// (which can also hold account details) only the project paths are kept.

export type Tool = "claude" | "codex" | "opencode";
export const TOOLS: Tool[] = ["claude", "codex", "opencode"];

export interface UsageEvent {
  tool: Tool;
  at: number;
  tokens: number;
  model: string;
  /** null for helper runs (Codex auto-review / spawned agents) that are not a session of their own. */
  session: string | null;
  cwd: string | null;
}

export interface PromptEvent {
  tool: Tool;
  at: number;
  cwd: string | null;
}

export interface RepoCommit extends CommittedChange {
  /** Project name of the repo (see repoName). */
  repo: string;
}

export interface WrappedData {
  year: number;
  since: number;
  until: number;
  usage: UsageEvent[];
  prompts: PromptEvent[];
  commits: RepoCommit[];
  /** Repos whose history was read. */
  repos: string[];
  /**
   * Working directory → project name: its repo's name, else the folder's name.
   * Directories that are gone and match no repo are absent.
   */
  projectOf: Record<string, string>;
}

type Progress = (message: string) => void;

export function yearRange(year: number): { since: number; until: number } {
  return {
    since: new Date(year, 0, 1).getTime(),
    until: new Date(year + 1, 0, 1).getTime(),
  };
}

export interface CollectOptions {
  progress?: Progress;
  /** More directories whose repos count, besides those the AI tools worked in. */
  extraDirs?: string[];
}

export async function collectWrappedData(year: number, options: CollectOptions = {}): Promise<WrappedData> {
  const progress = options.progress ?? (() => {});
  const { since, until } = yearRange(year);
  const inYear = (at: number) => at >= since && at < until;
  const usage: UsageEvent[] = [];
  const prompts: PromptEvent[] = [];
  const dirs = new Set<string>([process.cwd(), ...(options.extraDirs ?? [])]);
  // Codex records each thread's origin URL, which names the repo of a folder since deleted.
  const originOf = new Map<string, string>();

  progress("Reading Claude Code logs");
  await collectClaude(since, inYear, usage, prompts, dirs).catch(() => {});
  progress("Reading Codex history");
  await collectCodex(since, inYear, usage, prompts, dirs, originOf).catch(() => {});
  progress("Reading OpenCode history");
  await collectOpenCode(since, until, usage, prompts, dirs).catch(() => {});

  progress("Reading git history");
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
  const repos = [...tops].sort(([a], [b]) => a.localeCompare(b));
  const scanned = await Promise.all(repos.map(async ([common, top]) => {
    const changes = await scanCommittedLines(top, since);
    return (changes ?? []).map((change) => ({ ...change, repo: names.get(common)! }));
  }));
  const commits = dedupeCommits(scanned)
    .filter((commit) => commit.day < `${year + 1}`);
  return { year, since, until, usage, prompts, commits, repos: repos.map(([, top]) => top), projectOf };
}

function claudeConfigDirs(): Promise<string[]> {
  const dirs = [CLAUDE_DIR()];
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

async function collectClaude(
  since: number,
  inYear: (at: number) => boolean,
  usage: UsageEvent[],
  prompts: PromptEvent[],
  dirs: Set<string>,
): Promise<void> {
  const configDirs = await claudeConfigDirs();

  // Transcripts: Claude Code deletes them after cleanupPeriodDays (30 by default).
  // One assistant message is written as several lines sharing its usage.
  const seen = new Set<string>();
  const files = await recentJsonlFiles(configDirs.map((d) => join(d, "projects")), since);
  for (const file of files) {
    await forEachJsonLine(file, '"usage"', (record) => {
      const message = record?.message;
      const u = message?.usage;
      const at = Date.parse(record?.timestamp);
      if (record?.type !== "assistant" || !u || !inYear(at)) return;
      const key = `${message.id}:${record.requestId}`;
      if (seen.has(key)) return;
      seen.add(key);
      const tokens = num(u.input_tokens) + num(u.output_tokens) +
        num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
      if (tokens <= 0) return;
      const cwd = typeof record.cwd === "string" ? record.cwd : null;
      if (cwd) dirs.add(cwd);
      usage.push({
        tool: "claude",
        at,
        tokens,
        model: typeof message.model === "string" && !message.model.startsWith("<") ? message.model : "unknown",
        session: typeof record.sessionId === "string" ? record.sessionId : file,
        cwd,
      });
    });
  }

  // Prompt history: what the user typed, kept separately from transcripts.
  for (const file of await uniqueExisting(configDirs.map((d) => join(d, "history.jsonl")))) {
    await forEachJsonLine(file, '"timestamp"', (record) => {
      const at = num(record?.timestamp);
      if (!inYear(at)) return;
      const cwd = typeof record.project === "string" ? record.project : null;
      if (cwd) dirs.add(cwd);
      prompts.push({ tool: "claude", at, cwd });
    });
  }

  // Every project directory Claude Code was ever opened in (keys only).
  for (const file of await uniqueExisting([CLAUDE_JSON(), ...configDirs.map((d) => join(d, ".claude.json"))])) {
    try {
      const projects = JSON.parse(await readFile(file, "utf-8"))?.projects;
      if (projects && typeof projects === "object") for (const dir of Object.keys(projects)) dirs.add(dir);
    } catch {}
  }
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

async function collectCodex(
  since: number,
  inYear: (at: number) => boolean,
  usage: UsageEvent[],
  prompts: PromptEvent[],
  dirs: Set<string>,
  originOf: Map<string, string>,
): Promise<void> {
  // The thread database keeps every thread with its token total, including
  // threads whose rollout file is gone. Rollout files cover what it lacks
  // (older Codex without the database, or a database we cannot read).
  // Thread ids. The database records the path a thread was written through,
  // which for a private CODEX_HOME differs from the ~/.codex path of the same file.
  const covered = new Set<string>();
  const threadCwd = new Map<string, string>();
  const db = await codexStateDatabase();
  const rows = db ? await queryRows(db,
    `SELECT id, created_at, cwd, model, tokens_used, source, git_origin_url FROM threads
     WHERE created_at >= ${Math.floor(since / 1000)}`) : null;
  for (const row of rows ?? []) {
    if (typeof row.id === "string") covered.add(row.id);
    const cwd = typeof row.cwd === "string" && row.cwd ? row.cwd : null;
    if (cwd && typeof row.id === "string") threadCwd.set(row.id, cwd);
    if (cwd && typeof row.git_origin_url === "string" && row.git_origin_url) originOf.set(cwd, row.git_origin_url);
    const at = num(row.created_at) * 1000;
    const tokens = num(row.tokens_used);
    if (!inYear(at) || tokens <= 0) continue;
    if (cwd) dirs.add(cwd);
    // Sources are "cli", "exec", "vscode"…; helper agents carry a JSON object.
    const helper = typeof row.source === "string" && row.source.startsWith("{");
    usage.push({
      tool: "codex",
      at,
      tokens,
      model: typeof row.model === "string" && row.model ? row.model : "unknown",
      session: helper || typeof row.id !== "string" ? null : row.id,
      cwd,
    });
  }

  const files = await recentJsonlFiles([join(codexHome(), "sessions"), join(codexHome(), "archived_sessions")], since);
  for (const file of files) {
    const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(file)?.[1];
    if (id && covered.has(id)) continue;
    // token_count carries the session's running total (it can repeat after a
    // rate-limit update), so each event contributes only its increase.
    let previous = 0;
    let session: string | null = null;
    let cwd: string | null = null;
    let model = "unknown";
    await forEachJsonLine(file, ['"token_count"', '"turn_context"', '"session_meta"'], (record) => {
      const payload = record?.payload;
      if (record?.type === "session_meta") {
        if (typeof payload?.id === "string") session = payload.id;
        if (typeof payload?.cwd === "string") {
          cwd = payload.cwd;
          dirs.add(payload.cwd);
        }
      } else if (record?.type === "turn_context") {
        if (typeof payload?.model === "string") model = payload.model;
      } else if (payload?.type === "token_count") {
        const total = num(payload?.info?.total_token_usage?.total_tokens);
        if (total <= previous) return;
        const at = Date.parse(record.timestamp);
        if (inYear(at)) usage.push({ tool: "codex", at, tokens: total - previous, model, session: session ?? file, cwd });
        previous = total;
      }
    });
  }

  // Prompt history: one line per message the user sent.
  await forEachJsonLine(join(codexHome(), "history.jsonl"), '"ts"', (record) => {
    const at = num(record?.ts) * 1000;
    if (!inYear(at)) return;
    prompts.push({ tool: "codex", at, cwd: threadCwd.get(record.session_id) ?? null });
  });
}

async function collectOpenCode(
  since: number,
  until: number,
  usage: UsageEvent[],
  prompts: PromptEvent[],
  dirs: Set<string>,
): Promise<void> {
  const dbs = [nativeOpenCodeDatabaseFile()];
  for (const profileId of await readdir(OPENCODE_PROFILES_DIR()).catch(() => [])) {
    dbs.push(openCodeProfileV2DatabaseFile(profileId));
  }
  const seen = new Set<string>();
  for (const db of await uniqueExisting(dbs)) {
    const range = `m.time_created >= ${Math.floor(since)} AND m.time_created < ${Math.floor(until)}`;
    const messages = await queryRows(db,
      `SELECT m.id, m.session_id, m.type, m.time_created AS at, s.directory,
         coalesce(json_extract(m.data, '$.model.id'), json_extract(m.data, '$.modelID')) AS model,
         coalesce(json_extract(m.data, '$.tokens.input'), 0) + coalesce(json_extract(m.data, '$.tokens.output'), 0) +
         coalesce(json_extract(m.data, '$.tokens.reasoning'), 0) + coalesce(json_extract(m.data, '$.tokens.cache.read'), 0) +
         coalesce(json_extract(m.data, '$.tokens.cache.write'), 0) AS tokens
       FROM session_message m LEFT JOIN session_v2 s ON s.id = m.session_id
       WHERE m.type IN ('assistant', 'user') AND ${range}`);
    for (const row of messages ?? []) {
      if (typeof row.id !== "string" || seen.has(row.id)) continue;
      seen.add(row.id);
      const cwd = typeof row.directory === "string" && row.directory ? row.directory : null;
      if (cwd) dirs.add(cwd);
      if (row.type === "user") {
        prompts.push({ tool: "opencode", at: num(row.at), cwd });
      } else if (num(row.tokens) > 0) {
        usage.push({
          tool: "opencode",
          at: num(row.at),
          tokens: num(row.tokens),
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
