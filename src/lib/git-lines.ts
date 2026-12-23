import { execFile } from "child_process";
import { stat } from "fs/promises";
import { basename, dirname } from "path";
import { promisify } from "util";

// Source lines the user committed, shared by the `list` trend and `wrapped`.
// What counts:
// - commits on local and remote-tracking branches (plus a detached HEAD), not
//   `--all`: backup refs (refs/attic, refs/archive, refs/original, stash, tags
//   kept for old history) held 30-50% extra copies of rewritten history;
// - one commit once, by hash and by content (same subject and same per-file
//   line counts), so a rebased or cherry-picked copy on another branch is not
//   counted twice;
// - source files only, skipping machine-written paths and any single file that
//   gains more than MAX_FILE_LINES_PER_COMMIT lines in one commit (a copied,
//   vendored or generated file, not something a person wrote that day), and
//   the lines of any commit that adds or deletes more than
//   MAX_LINES_PER_COMMIT in total (a bulk import or copy of many small files;
//   on real repos a handful of these made up 40% of a year's lines).

const GIT_TIMEOUT_MS = 60_000;
const execFileAsync = promisify(execFile);

// Git pathspecs: only source files are diffed. Letting git skip large JSON /
// HTML / data files is what keeps `git log --numstat` fast (9s → 0.6s on a
// repo with committed agent journals).
export const CODE_EXTENSIONS = [
  "py", "ts", "tsx", "js", "jsx", "mjs", "cjs", "go", "rs", "sh", "swift", "java", "kt",
  "c", "cc", "cpp", "h", "hpp", "cs", "rb", "php", "lua", "sql", "css", "scss", "vue",
  "svelte", "dart", "zig",
];
// Source-looking files that machines write: build output, vendored code, and
// agent / script output directories.
export const GENERATED_PATH =
  /(\.min\.(js|css)$|(^|\/)(node_modules|dist|build|vendor|\.venv|output|outputs|data|state|journals|logs|fixtures|snapshots|generated)\/)/;
export const MAX_FILE_LINES_PER_COMMIT = 2000;
export const MAX_LINES_PER_COMMIT = 10_000;

export interface CommittedChange {
  hash: string;
  /** Subject plus per-file line counts: equal for a rebased or cherry-picked copy. */
  contentKey: string;
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  /** Local hour, 0-23. */
  hour: number;
  /** Author time, epoch ms: lets a machine in another time zone place the commit on its own day. */
  at: number;
  added: number;
  deleted: number;
  /** Paths whose lines were counted. */
  files: string[];
  /** Model id from a `Co-Authored-By: Claude …` line. */
  claudeModel?: string;
}

/** "Claude Opus 5.5 <noreply@…>" → "claude-opus-5-5", as Claude Code's own logs name it. */
export function claudeModelOf(coAuthors: string): string | undefined {
  const match = /\bClaude (Opus|Sonnet|Haiku|Fable) (\d+(?:\.\d+)?)/i.exec(coAuthors);
  return match ? `claude-${match[1]!.toLowerCase()}-${match[2]!.replace(".", "-")}` : undefined;
}

export async function git(args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      maxBuffer: 512 * 1024 * 1024,
      timeout: GIT_TIMEOUT_MS,
      // `--date=format-local` must use the time zone this process files tokens under.
      env: { ...process.env, TZ: process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone },
    });
    return stdout;
  } catch {
    return null;
  }
}

/** A repo's name: its origin's repository name, else its main checkout's folder name. */
export async function repoName(top: string): Promise<string> {
  const url = (await git(["-C", top, "config", "--get", "remote.origin.url"]))?.trim();
  const fromUrl = url ? repoNameFromUrl(url) : null;
  if (fromUrl) return fromUrl;
  const common = (await git(["-C", top, "rev-parse", "--path-format=absolute", "--git-common-dir"]))?.trim();
  if (common && basename(common) === ".git") return basename(dirname(common));
  return basename(top);
}

/** git@host:owner/name.git, https://host/owner/name(.git) → name */
export function repoNameFromUrl(url: string): string | null {
  const name = url.trim().replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:]/).pop();
  return name || null;
}

/** Repo top-levels for the given directories; worktrees of one repo collapse to one. */
export async function resolveRepos(dirs: Iterable<string>): Promise<string[]> {
  const repos = new Map<string, string>();
  await Promise.all([...new Set(dirs)].map(async (dir) => {
    if (!(await stat(dir).catch(() => null))?.isDirectory()) return;
    const out = await git(["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"]);
    const [common, top] = out?.trim().split("\n") ?? [];
    if (common && top && !repos.has(common)) repos.set(common, top);
  }));
  return [...repos.values()].sort();
}

/**
 * Each commit once across repos (forks and copied repos share commits). Pass
 * repos in a fixed order so which copy is kept does not depend on timing.
 */
export function dedupeCommits<T extends CommittedChange>(perRepo: T[][]): T[] {
  const hashes = new Set<string>();
  const contents = new Set<string>();
  const kept: T[] = [];
  for (const changes of perRepo) {
    for (const change of changes) {
      if (hashes.has(change.hash)) continue;
      hashes.add(change.hash);
      if (contents.has(change.contentKey)) continue;
      contents.add(change.contentKey);
      kept.push(change);
    }
  }
  return kept;
}

/**
 * The user's (repo `user.email`) commits since `since`, as counted above.
 * Returns null when the repo has no author email or git fails.
 */
export async function scanCommittedLines(
  top: string,
  since: number,
): Promise<CommittedChange[] | null> {
  const email = (await git(["-C", top, "config", "user.email"]))?.trim();
  if (!email) return null;
  const head = await git(["-C", top, "rev-parse", "--verify", "-q", "HEAD"]);
  const out = await git([
    "-C", top, "log", ...(head ? ["HEAD"] : []), "--branches", "--remotes", "--no-merges",
    `--since=${new Date(since).toISOString()}`,
    "--author", `<${email}>`, "--fixed-strings", "--numstat",
    "--date=format-local:%Y-%m-%d %H", "--format=@%H %ad %at %(trailers:key=Co-Authored-By,valueonly,separator=%x2c)%x1f%s", "--",
    ...CODE_EXTENSIONS.map((ext) => `*.${ext}`),
  ]);
  if (out === null) return null;

  const changes: CommittedChange[] = [];
  let current: { hash: string; day: string; hour: number; at: number; claudeModel?: string; subject: string; files: string[]; counted: string[]; added: number; deleted: number } | null = null;
  const flush = () => {
    if (!current) return;
    if (current.added > MAX_LINES_PER_COMMIT) current.added = 0;
    if (current.deleted > MAX_LINES_PER_COMMIT) current.deleted = 0;
    changes.push({
      hash: current.hash,
      contentKey: `${current.subject}\0${current.files.sort().join("\0")}`,
      day: current.day,
      hour: current.hour,
      at: current.at,
      added: current.added,
      deleted: current.deleted,
      files: current.added || current.deleted ? current.counted : [],
      ...(current.claudeModel ? { claudeModel: current.claudeModel } : {}),
    });
    current = null;
  };
  for (const line of out.split("\n")) {
    if (line.startsWith("@")) {
      flush();
      const match = /^@(\S+) (\d{4}-\d{2}-\d{2}) (\d{2}) (\d+) ([^\x1f]*)\x1f(.*)$/.exec(line);
      if (match) {
        current = { hash: match[1]!, day: match[2]!, hour: Number(match[3]), at: Number(match[4]) * 1000, claudeModel: claudeModelOf(match[5]!), subject: match[6]!, files: [], counted: [], added: 0, deleted: 0 };
      }
      continue;
    }
    if (!current) continue;
    const [addedText, deletedText, path] = line.split("\t");
    if (path === undefined || addedText === "-") continue;
    const added = Number(addedText);
    const deleted = Number(deletedText);
    current.files.push(`${path}\t${addedText}\t${deletedText}`);
    if (GENERATED_PATH.test(path) || added > MAX_FILE_LINES_PER_COMMIT) continue;
    current.counted.push(path);
    current.added += Number.isFinite(added) ? added : 0;
    current.deleted += Number.isFinite(deleted) && deleted <= MAX_FILE_LINES_PER_COMMIT ? deleted : 0;
  }
  flush();
  return changes;
}
