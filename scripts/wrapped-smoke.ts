// Runs the packaged Wrapped CLI (packages/claudex-wrapped/cli.js) under plain
// Node against a small made-up history, and checks the numbers it reports.
// CI runs it on Linux, macOS and Windows with several Node versions, so path
// handling, SQLite access, zstd logs and git all meet real platforms.
//   bun run build:wrapped && bun scripts/wrapped-smoke.ts
// Set SMOKE_NODE to pick the node binary (default: `node` on PATH).
import { Database } from "bun:sqlite";
import { execFileSync, spawnSync } from "child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { pathToFileURL } from "url";
import * as zlib from "zlib";
import { appDataDir } from "../src/lib/desktop-apps";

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

// Antigravity: one model call of 330 tokens, as protobuf in a conversation database.
const agy = join(home, ".gemini", "antigravity-cli");
mkdirSync(join(agy, "conversations"), { recursive: true });
const field = (id: number, bytes: Uint8Array | string) => Buffer.concat([Buffer.from([id * 8 + 2, Buffer.from(bytes).length]), Buffer.from(bytes)]);
const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) | 128, ...varint(Math.floor(n / 128))]);
const int = (id: number, n: number) => Buffer.from([id * 8, ...varint(n)]);
const conversation = new Database(join(agy, "conversations", "a1.db"));
conversation.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, metadata BLOB); CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)");
conversation.prepare("INSERT INTO steps VALUES (0, 15, ?)").run(field(1, int(1, Math.floor(at / 1000))));
conversation.prepare("INSERT INTO gen_metadata VALUES (0, ?)").run(Buffer.concat([field(2, Buffer.from([0])), field(1, Buffer.concat([field(4, Buffer.concat([int(2, 20), int(3, 10), int(5, 300)])), field(19, "gemini-x")]))]));
conversation.close();

// Cursor editor: one answer of 70 tokens in the app's own database.
process.env.HOME = home;
const cursorUser = join(appDataDir("Cursor"), "User");
write(join(cursorUser, "workspaceStorage", "ws", "workspace.json"), JSON.stringify({ folder: pathToFileURL(repo).href }));
mkdirSync(join(cursorUser, "globalStorage"), { recursive: true });
const cursor = new Database(join(cursorUser, "globalStorage", "state.vscdb"));
cursor.exec("CREATE TABLE ItemTable (key TEXT UNIQUE, value BLOB); CREATE TABLE cursorDiskKV (key TEXT UNIQUE, value BLOB)");
cursor.prepare("INSERT INTO ItemTable VALUES (?, ?)").run("composer.composerHeaders", JSON.stringify({ allComposers: [{ composerId: "e1", workspaceIdentifier: { id: "ws" } }] }));
cursor.prepare("INSERT INTO cursorDiskKV VALUES (?, ?)").run("composerData:e1", JSON.stringify({ createdAt: at }));
cursor.prepare("INSERT INTO cursorDiskKV VALUES (?, ?)").run("bubbleId:e1:a", JSON.stringify({ type: 2, createdAt: iso, tokenCount: { inputTokens: 60, outputTokens: 10 } }));
cursor.close();

const env = { ...process.env, GROK_HOME: "", CODEBUDDY_CONFIG_DIR: "", HOME: home, USERPROFILE: home, CODEX_HOME: "", CLAUDE_CONFIG_DIR: "", XDG_DATA_HOME: join(home, ".local", "share") };
const run = (args: string[], runEnv = env) => {
  const result = spawnSync(node, [cli, "--no-open", ...args], { env: runEnv, encoding: "utf-8", timeout: 300_000 });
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
  check("antigravity tokens match what was readable", report.tokens.byTool.antigravity === (warnings.includes("antigravity-db-unreadable") ? 0 : 330), report.tokens.byTool.antigravity);
  check("cursor editor tokens match what was readable", report.tokens.byTool.cursor === (warnings.includes("cursor-db-unreadable") ? 0 : 70), report.tokens.byTool.cursor);
  const [major, minor] = version.slice(1).split(".").map(Number) as [number, number];
  if (major > 22 || (major === 22 && minor >= 15)) check("Node 22.15+ reads everything", warnings.length === 0, warnings);
  check("git lines", report.code.added === 7, report.code.added);
  check("project named after the repo", report.projects.some((p: { name: string }) => p.name === "demo"), report.projects.map((p: { name: string }) => p.name));
  const out = join(home, "report.html");
  run(["--out", out, "--lang", "en"]);
  const html = readFileSync(out, "utf-8");
  check("report page written with the brand", html.includes("Claudex Switch") && html.includes("npx @claudex-switch/wrapped"), html.length);

  // Git Bash sets LANG=en_US.UTF-8 whatever language Windows is in. Only on CI: this edits the registry.
  if (process.platform === "win32" && process.env.GITHUB_ACTIONS) {
    execFileSync("reg", ["add", "HKCU\\Control Panel\\Desktop", "/v", "PreferredUILanguages", "/t", "REG_MULTI_SZ", "/d", "zh-CN\\0en-US", "/f"]);
    run(["--out", out], { ...env, LANG: "en_US.UTF-8", LC_ALL: "", LC_MESSAGES: "" });
    const lang = /<html lang="([^"]+)"/.exec(readFileSync(out, "utf-8"))?.[1];
    check("follows the Windows display language", lang === "zh-CN", lang);
  }

  // The page's card kit runs as plain script.
  const block = html.split("<script>\n").find((b) => b.includes("function WrappedKit")) ?? "";
  const kit = new Function(`${block.slice(0, block.indexOf("\n(() => {"))}\nreturn WrappedKit(qrcode);`)();
  const svg = kit.render({ v: 1, year: 2026, lang: "ja", template: "starter", theme: "festive", ratio: "9:16", nick: "smoke", title: "", qr: true, stats: [{ id: "days", value: 3 }] });
  check("page kit renders a card", svg.startsWith("<svg") && svg.includes("@smoke"), svg.length);

  // Cards as images, with whatever browser this machine has.
  const cards = join(home, "cards");
  run(["--png", cards, "--lang", "zh"]);
  const summary = JSON.parse(readFileSync(join(cards, "summary.json"), "utf-8"));
  const first = summary.cards[0].file as string;
  check("share text written", readFileSync(join(cards, "share.txt"), "utf-8").includes("https://holden-lin.github.io/claudex-switch/wrapped/"), summary.shareText.length);
  if (summary.renderer) {
    const png = readFileSync(first);
    const ok = png.subarray(1, 4).toString() === "PNG" && png.readUInt32BE(16) === 1080 && png.readUInt32BE(20) === 1350;
    check(`card rendered as PNG by ${summary.renderer}`, ok, { file: first, bytes: png.length });
  } else {
    check("no renderer: card kept as SVG", first.endsWith(".svg") && existsSync(first), first);
  }

  // A second machine holding a copy of the same history: merged, every copy counted once.
  const other = mkdtempSync(join(tmpdir(), "wrapped-smoke-other-"));
  cpSync(home, other, { recursive: true });
  const exportFile = join(home, "other.wrapped");
  run(["--export", exportFile], { ...env, HOME: other, USERPROFILE: other, XDG_DATA_HOME: join(other, ".local", "share") });
  const merged = JSON.parse(run(["--json", "--import", exportFile]));
  check("merge keeps totals for copied history", merged.tokens.total === report.tokens.total && merged.code.added === report.code.added, { before: report.tokens.total, after: merged.tokens.total });
  check("merge names two machines", merged.devices?.length === 2 && merged.multi.duplicates.sessions > 0, merged.multi?.duplicates);
  // The command --host runs on the other machine, run here through sh with the bundle on stdin.
  if (process.platform !== "win32") {
    const { remotePlan } = await import("../src/lib/wrapped/remote");
    const { parseExport } = await import("../src/lib/wrapped/devices");
    const plan = await remotePlan(new Date().getFullYear(), "0.0.0", cli);
    const remote = spawnSync("/bin/sh", ["-c", plan.command], { input: plan.stdin!, env: { ...env, HOME: other, PATH: `${dirname(spawnSync(node, ["-p", "process.execPath"], { encoding: "utf-8" }).stdout.trim())}:${process.env.PATH}` }, maxBuffer: 64 * 1024 * 1024 });
    let parsed: { usage: unknown[] } | null = null;
    try { parsed = parseExport(remote.stdout); } catch {}
    check("remote command runs the piped bundle", remote.status === 0 && !!parsed && parsed.usage.length > 0, { status: remote.status, err: remote.stderr.toString().split("\n").filter((l) => /rror/.test(l)).slice(0, 2) });
  }
  try { rmSync(other, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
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
