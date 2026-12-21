// Runs the packaged Wrapped CLI (packages/claudex-wrapped/cli.js) under plain
// Node against a small made-up history, and checks the numbers it reports.
// CI runs it on Linux, macOS and Windows with several Node versions, so path
// handling, SQLite access, zstd logs and git all meet real platforms.
//   bun run build:wrapped && bun scripts/wrapped-smoke.ts
// Set SMOKE_NODE to pick the node binary (default: `node` on PATH).
import { Database } from "bun:sqlite";
import { execFileSync, spawnSync } from "child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import * as zlib from "zlib";

const node = process.env.SMOKE_NODE || "node";
const cli = resolve("packages/claudex-wrapped/cli.js");
const home = mkdtempSync(join(tmpdir(), "wrapped-smoke-"));
const at = Date.now() - 60 * 60_000;
const iso = new Date(at).toISOString();
const repo = join(home, "code", "demo");

const write = (path: string, text: string | Uint8Array) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const lines = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n") + "\n";

// git: one commit of 7 source lines by this repo's user.
mkdirSync(repo, { recursive: true });
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso } });
git("init", "-q", "-b", "main");
git("config", "user.email", "smoke@example.com");
git("config", "user.name", "Smoke");
write(join(repo, "src", "app.ts"), Array.from({ length: 7 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n");
git("add", "-A");
git("commit", "-qm", "init");

// Claude Code: one answer of 150 tokens in the repo.
write(join(home, ".claude", "projects", "-code-demo", "s.jsonl"), lines([
  { type: "user", userType: "external", entrypoint: "cli", timestamp: iso, cwd: repo, sessionId: "c1", message: { role: "user", content: "add the app" } },
  { type: "assistant", timestamp: iso, cwd: repo, sessionId: "c1", requestId: "r1", message: { id: "m1", model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 50 } } },
]));

// Codex: a thread of 1,000 tokens in its database, and a compressed rollout
// of 500 tokens for a thread the database does not list.
const codex = join(home, ".codex");
mkdirSync(codex, { recursive: true });
const db = new Database(join(codex, "state_5.sqlite"));
db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, cwd TEXT, model TEXT, tokens_used INTEGER, source TEXT, git_origin_url TEXT)");
db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("01a2935d-08e5-7f31-a146-000000000001", null, Math.floor(at / 1000), repo, "gpt-x", 1000, "cli", null);
db.close();
const zstId = "01a2935d-08e5-7f31-a146-000000000002";
write(join(codex, "sessions", "2026", "01", "01", `rollout-2026-01-01T00-00-00-${zstId}.jsonl.zst`), zlib.zstdCompressSync(Buffer.from(lines([
  { timestamp: iso, type: "session_meta", payload: { id: zstId, cwd: repo } },
  { timestamp: iso, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 500 } } } },
]))));

const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: "", CLAUDE_CONFIG_DIR: "", XDG_DATA_HOME: join(home, ".local", "share") };
const run = (args: string[]) => {
  const result = spawnSync(node, [cli, "--no-open", ...args], { env, encoding: "utf-8" });
  if (result.status !== 0) throw new Error(`cli exited ${result.status}\n${result.stderr}`);
  return result.stdout;
};

const failures: string[] = [];
const check = (label: string, ok: boolean, detail: unknown) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(detail)}`);
  if (!ok) failures.push(label);
};
try {
  const version = spawnSync(node, ["-v"], { encoding: "utf-8" }).stdout.trim();
  console.log(`node ${version} on ${process.platform}`);
  const report = JSON.parse(run(["--json"]));
  const warnings: string[] = report.warnings;
  check("claude tokens", report.tokens.byTool.claude === 150, report.tokens.byTool.claude);
  // A database or compressed log this Node cannot read must be named, never silently dropped.
  const expectedCodex = (warnings.includes("codex-db-unreadable") ? 0 : 1000) + (warnings.includes("codex-compressed-unreadable") ? 0 : 500);
  check("codex tokens match what was readable", report.tokens.byTool.codex === expectedCodex, { codex: report.tokens.byTool.codex, warnings });
  const [major, minor] = version.slice(1).split(".").map(Number) as [number, number];
  if (major > 22 || (major === 22 && minor >= 15)) check("Node 22.15+ reads everything", warnings.length === 0, warnings);
  check("git lines", report.code.added === 7, report.code.added);
  check("project named after the repo", report.projects.some((p: { name: string }) => p.name === "demo"), report.projects.map((p: { name: string }) => p.name));
  const out = join(home, "report.html");
  run(["--out", out, "--lang", "en"]);
  const html = readFileSync(out, "utf-8");
  check("report page written with the brand", html.includes("Claudex Switch") && html.includes("npx @claudex-switch/wrapped"), html.length);
} finally {
  // Best effort: Windows can still hold a handle on the fixture for a moment.
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    console.log(`(left ${home}: ${err instanceof Error ? err.message : err})`);
  }
}
if (failures.length) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
