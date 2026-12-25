import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "child_process";
import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { chineseHint, findRepos, parseWrappedArgs, wrapped } from "../src/commands/wrapped";
import { dedupeCommits, repoNameFromUrl, scanCommittedLines } from "../src/lib/git-lines";
import { analyzeWrapped, localDay, modelName, type WrappedReport } from "../src/lib/wrapped/analyze";
import { collectWrappedData } from "../src/lib/wrapped/collect";
import { renderCardSvg, renderHtml, renderTerminal, wrapText } from "../src/lib/wrapped/cards";
import { buildStory, coverageNotes, fmtNum, personaText, promoOf, shareText } from "../src/lib/wrapped/story";
import { detectLang, parseRegLanguages } from "../src/lib/wrapped/locale";
import { REPO_TEXT, REPO_URL, WRAPPED_COMMAND } from "../src/lib/wrapped/brand";
import { autonomyOf, burstOf, languageOf, phraseOf } from "../src/lib/wrapped/insights";
import { nodeSqliteNeedsFlag, queryRows } from "../src/providers/opencode/native";
import { forEachJsonLine, recentJsonlFiles } from "../src/lib/jsonl-files";
import { zstdCompressSync } from "zlib";
import { existsSync, rmSync } from "fs";
import { stripVTControlCharacters } from "util";
import { OPENCODE_GLOBAL_DATA_DIR } from "../src/lib/paths";
import { resetTestHome, TEST_HOME } from "./helpers";

const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const secs = (ms: number) => Math.floor(ms / 1000);
const REPO = () => join(TEST_HOME, "work", "repo");
const REPO2 = () => join(TEST_HOME, "work", "other");
const UUID1 = "01a2935d-08e5-7f31-a146-33515748d256";
const UUID9 = "01a2935d-08e5-7f31-a146-999999999999";

async function writeLines(path: string, records: unknown[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function git(cwd: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8", env: { ...process.env, ...env } });
}

async function commit(
  repo: string,
  files: Record<string, number>,
  when: number,
  subject = "c",
  email = "me@example.com",
): Promise<void> {
  for (const [path, lines] of Object.entries(files)) {
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), Array.from({ length: lines }, (_, i) => `${subject} ${i}`).join("\n") + "\n");
  }
  git(repo, ["add", "-A"]);
  const date = iso(when);
  git(repo, ["-c", `user.email=${email}`, "-c", "user.name=T", "commit", "-qm", subject], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

async function initRepo(repo: string): Promise<void> {
  await mkdir(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "me@example.com"]);
}

async function writeGitFixtures(): Promise<void> {
  await initRepo(REPO());
  await commit(REPO(), { "src/old.py": 5 }, new Date(2025, 11, 20).getTime(), "last year");
  await commit(REPO(), { "src/a.py": 10, "output/gen.py": 500, "notes.json": 300 }, at(6, 15), "a");
  await commit(REPO(), { "src/big.py": 2500 }, at(6, 14), "one huge file");
  await commit(REPO(), Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`src/bulk${i}.py`, 1900])), at(6, 13), "bulk import");
  await commit(REPO(), { "src/theirs.ts": 7 }, at(6, 15), "not mine", "other@example.com");

  // A change on a feature branch, then copied onto main: counted once.
  git(REPO(), ["checkout", "-q", "-b", "feature"]);
  await commit(REPO(), { "src/c.go": 4 }, at(6, 14, 22), "copy me");
  git(REPO(), ["checkout", "-q", "main"]);
  git(REPO(), ["-c", "user.email=me@example.com", "-c", "user.name=T", "cherry-pick", "feature"]);

  // Kept only under a backup ref: not counted.
  git(REPO(), ["checkout", "-q", "-b", "scratch"]);
  await commit(REPO(), { "src/attic.py": 50 }, at(6, 14), "backup only");
  git(REPO(), ["update-ref", "refs/attic/old", "scratch"]);
  git(REPO(), ["checkout", "-q", "main"]);
  git(REPO(), ["branch", "-q", "-D", "scratch"]);

  // A second repo, known only from Claude Code's project list.
  await initRepo(REPO2());
  await commit(REPO2(), { "lib/x.rs": 3 }, at(6, 15, 9), "other repo");
}

async function writeToolFixtures(): Promise<void> {
  const usage = { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 };
  // One assistant message split over two lines, plus one from last year.
  await writeLines(join(TEST_HOME, ".claude", "projects", "-work-repo", "s1.jsonl"), [
    { type: "assistant", timestamp: iso(at(6, 15)), cwd: join(REPO(), "src"), sessionId: "sess-a", requestId: "r1", message: { id: "m1", model: "claude-opus-5-5-20260101", usage } },
    { type: "assistant", timestamp: iso(at(6, 15)), cwd: join(REPO(), "src"), sessionId: "sess-a", requestId: "r1", message: { id: "m1", model: "claude-opus-5-5-20260101", usage } },
    { type: "assistant", timestamp: iso(new Date(2025, 5, 1).getTime()), cwd: REPO(), sessionId: "sess-a", requestId: "r0", message: { id: "m0", usage } },
  ]);
  // A profile's session in a folder that no longer exists.
  await writeLines(join(TEST_HOME, ".claude-profiles", "p1", "config", "projects", "-gone", "s2.jsonl"), [
    { type: "assistant", timestamp: iso(at(6, 14)), cwd: "/gone/worktree", sessionId: "sess-b", requestId: "r2", message: { id: "m2", model: "claude-sonnet-5-5", usage: { input_tokens: 5 } } },
  ]);
  // A request, three tool calls over five minutes, then the session idles for
  // an hour: one turn of 3 steps. Tool results, commands and injected context
  // are not requests.
  const toolUse = (id: string) => ({ type: "tool_use", id, name: "Bash", input: {} });
  await writeLines(join(TEST_HOME, ".claude", "projects", "-work-repo", "s3.jsonl"), [
    { type: "user", userType: "external", entrypoint: "cli", timestamp: iso(at(6, 15, 10)), sessionId: "sess-c", message: { role: "user", content: "fix the build" } },
    { type: "assistant", timestamp: iso(at(6, 15, 10) + 60_000), sessionId: "sess-c", requestId: "r3", message: { id: "m3", content: [toolUse("t1"), toolUse("t2")], usage: {} } },
    { type: "user", userType: "external", timestamp: iso(at(6, 15, 10) + 90_000), sessionId: "sess-c", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
    { type: "assistant", timestamp: iso(at(6, 15, 10) + 300_000), sessionId: "sess-c", requestId: "r4", message: { id: "m4", content: [toolUse("t3")], usage: {} } },
    { type: "assistant", timestamp: iso(at(6, 15, 11, ) + 300_000), sessionId: "sess-c", requestId: "r5", message: { id: "m5", content: [toolUse("t4")], usage: {} } },
    { type: "user", userType: "external", isMeta: true, timestamp: iso(at(6, 15, 12)), sessionId: "sess-c", message: { role: "user", content: "injected" } },
    { type: "user", userType: "external", timestamp: iso(at(6, 15, 12)), sessionId: "sess-c", message: { role: "user", content: "<command-name>/model</command-name>" } },
  ]);
  await writeLines(join(TEST_HOME, ".claude", "history.jsonl"), [
    { display: "继续", timestamp: at(6, 15, 2), project: REPO() },
    { display: "继续。", timestamp: at(6, 15, 11), project: REPO() },
    { display: "old", timestamp: new Date(2025, 0, 2).getTime(), project: REPO() },
  ]);
  await writeFile(join(TEST_HOME, ".claude.json"), JSON.stringify({ projects: { [REPO2()]: {} } }));

  // Codex: the thread database, a rollout it already covers, and one it lacks.
  const codex = join(TEST_HOME, ".codex");
  await mkdir(codex, { recursive: true });
  const db = new Database(join(codex, "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, cwd TEXT, model TEXT, tokens_used INTEGER, source TEXT, git_origin_url TEXT)");
  const insert = db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  insert.run(UUID1, "/elsewhere/rollout.jsonl", secs(at(6, 15)), REPO(), "gpt-x", 100, "cli", null);
  insert.run("helper", null, secs(at(6, 15)), REPO(), "gpt-x", 50, '{"subagent":"review"}', null);
  insert.run("t3", null, secs(at(6, 14)), "/gone/pa-worktree", "gpt-x", 30, "cli", "git@github.com:me/renamed.git");
  insert.run("t-old", null, secs(new Date(2025, 3, 1).getTime()), REPO(), "gpt-x", 1000, "cli", null);
  db.close();
  const tokenCount = (when: number, total: number) => ({
    timestamp: iso(when), type: "event_msg",
    payload: { type: "token_count", info: { total_token_usage: { total_tokens: total } } },
  });
  const event = (when: number, payload: Record<string, unknown>) => ({ timestamp: iso(when), type: "event_msg", payload });
  const call = (when: number, type: string) => ({ timestamp: iso(when), type: "response_item", payload: { type, name: "shell" } });
  await writeLines(join(codex, "sessions", "2026", "06", "15", `rollout-2026-06-15T12-00-00-${UUID1}.jsonl`), [
    { timestamp: iso(at(6, 15)), type: "session_meta", payload: { id: UUID1, cwd: REPO() } },
    // The user's turn: two tool calls, 2 minutes. The agent-triggered one is not a request.
    event(at(6, 15), { type: "task_started", turn_attribution: { turn_trigger: "user" } }),
    call(at(6, 15), "function_call"),
    call(at(6, 15), "custom_tool_call"),
    { timestamp: iso(at(6, 15)), type: "response_item", payload: { type: "function_call_output", output: "x" } },
    event(at(6, 15), { type: "task_complete", duration_ms: 120_000 }),
    event(at(6, 15), { type: "task_started", turn_attribution: { turn_trigger: "agent" } }),
    call(at(6, 15), "function_call"),
    event(at(6, 15), { type: "task_complete", duration_ms: 5_000 }),
    tokenCount(at(6, 15), 999),
  ]);
  await writeLines(join(codex, "sessions", "2026", "06", "14", `rollout-2026-06-14T12-00-00-${UUID9}.jsonl`), [
    { timestamp: iso(at(6, 14)), type: "session_meta", payload: { id: UUID9, cwd: REPO() } },
    { timestamp: iso(at(6, 14)), type: "turn_context", payload: { model: "gpt-y" } },
    tokenCount(at(6, 14), 20),
    tokenCount(at(6, 14), 20),
    tokenCount(at(6, 14), 70),
  ]);
  await writeLines(join(codex, "history.jsonl"), [{ session_id: UUID1, ts: secs(at(6, 15, 10)), text: "继续!" }]);

  // OpenCode: one prompt and one answer.
  const dbFile = join(OPENCODE_GLOBAL_DATA_DIR(), "opencode.db");
  await mkdir(dirname(dbFile), { recursive: true });
  const oc = new Database(dbFile);
  oc.exec("CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, time_created INTEGER, data TEXT)");
  oc.exec("CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, time_updated INTEGER)");
  const tokens = { input: 10, output: 20, reasoning: 30, cache: { read: 40, write: 50 } };
  const message = oc.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)");
  message.run("a1", "s1", "assistant", at(6, 13), JSON.stringify({ tokens, model: { id: "x/<b>bold", providerID: "x" } }));
  message.run("u1", "s1", "user", at(6, 13, 23), JSON.stringify({}));
  oc.prepare("INSERT INTO session_v2 VALUES (?, ?, ?)").run("s1", REPO(), at(6, 13));
  oc.close();
}

describe("committed lines", () => {
  beforeEach(async () => {
    await resetTestHome();
    await writeGitFixtures();
  });

  test("counts branch commits once, skipping backup refs, other authors, huge files and bulk commits", async () => {
    const changes = await scanCommittedLines(REPO(), new Date(2026, 0, 1).getTime());
    const kept = dedupeCommits([changes!]);
    const bySubjectLines = kept.map((c) => [c.day, c.added]).sort();
    // a (10, generated + JSON skipped), one huge file (0), bulk import (0), copy me (4, once).
    expect(bySubjectLines).toEqual([["2026-06-13", 0], ["2026-06-14", 0], ["2026-06-14", 4], ["2026-06-15", 10]]);
    expect(kept.find((c) => c.added === 4)!.hour).toBe(22);
  });

  test("names repos after their origin", () => {
    expect(repoNameFromUrl("git@github.com:me/renamed.git")).toBe("renamed");
    expect(repoNameFromUrl("https://github.com/me/thing/")).toBe("thing");
  });

  test("finds repos under a folder without descending into them", async () => {
    await mkdir(join(REPO(), "nested", ".git"), { recursive: true });
    expect((await findRepos(join(TEST_HOME, "work"))).sort()).toEqual([REPO2(), REPO()].sort());
  });
});

describe("wrapped report", () => {
  let report: WrappedReport;

  beforeEach(async () => {
    await resetTestHome();
    await writeGitFixtures();
    await writeToolFixtures();
    const cwd = spyOn(process, "cwd").mockReturnValue(TEST_HOME);
    try {
      report = analyzeWrapped(await collectWrappedData(2026), at(12, 20));
    } finally {
      cwd.mockRestore();
    }
  });

  test("sums each tool's tokens once, from the Codex database first", () => {
    // Claude 10 (deduplicated) + 5; Codex 100 + 50 + 30 (database) + 70 (rollout it lacks); OpenCode 150.
    expect(report.tokens.byTool).toEqual({ claude: 15, codex: 250, opencode: 150, antigravity: 0, cursor: 0, codebuddy: 0 });
    expect(report.tokens.total).toBe(415);
    // Codex helper runs are not sessions of their own.
    expect(report.sessions.byTool).toMatchObject({ claude: 2, codex: 3, opencode: 1 });
    expect(report.tokens.topModels[0]).toEqual({ model: "gpt-x", tool: "codex", tokens: 180 });
    expect(report.tokens.topModels.map((m) => m.model)).toContain("claude-opus-5-5");
  });

  test("counts prompts from each tool's history", () => {
    expect(report.prompts.byTool).toMatchObject({ claude: 2, codex: 1, opencode: 1 });
    expect(report.prompts.lateNight).toBe(1);
    expect(report.prompts.byHour[23]).toBe(1);
  });

  test("counts code in every repo the tools worked in", () => {
    expect(report.code).toMatchObject({ commits: 5, added: 17, repos: 2 });
    expect(report.code.byMonth[5]).toEqual({ commits: 5, added: 17, deleted: 0 });
    expect(report.coverage.git).toMatchObject({ from: "2026-06-13", to: "2026-06-15", repos: 2 });
  });

  test("attributes tokens to repos, naming gone folders by their Codex origin", () => {
    const projects = Object.fromEntries(report.projects.map((p) => [p.name, p]));
    expect(projects.repo).toEqual({ name: "repo", tokens: 380, commits: 4, added: 14 });
    expect(projects.other).toEqual({ name: "other", tokens: 0, commits: 1, added: 3 });
    expect(projects.renamed!.tokens).toBe(30);
    expect(projects.worktree).toBeUndefined();
  });

  test("finds the active days, streak and peaks", () => {
    expect(report.activeDays).toBe(3);
    expect(report.longestStreak).toEqual({ days: 3, from: "2026-06-13", to: "2026-06-15" });
    expect(report.tokens.peakDay!.day).toBe("2026-06-15");
    expect(report.code.peakDay).toEqual({ day: "2026-06-15", added: 13 });
  });

  test("says where each tool's history starts", () => {
    expect(report.coverage.claude).toEqual({ from: "2026-06-14", to: "2026-06-15", days: 2 });
    const notes = coverageNotes(report);
    expect(notes[0]).toContain("30 days");
    expect(notes.join(" ")).toContain("the other tools' history on this machine starts: Codex Jun 14, OpenCode Jun 13.");
  });

  test("collects each request's steps and time, from Claude transcripts and Codex rollouts", async () => {
    const cwd = spyOn(process, "cwd").mockReturnValue(TEST_HOME);
    let turns;
    try {
      turns = (await collectWrappedData(2026)).turns;
    } finally {
      cwd.mockRestore();
    }
    expect(turns.map((t) => [t.tool, t.steps, t.durationMs]).sort()).toEqual([
      ["claude", 3, 300_000],
      ["codex", 2, 120_000],
    ]);
  });

  test("finds the phrase of the year and the language mix in what the user typed", () => {
    expect(report.insights.phrases.top).toEqual([{ text: "继续", count: 3 }]);
    expect(report.insights.phrases.languages.zh).toBe(3);
    expect(new Date(report.insights.phrases.latestAt!).getHours()).toBe(2);
  });

  test("finds new projects, the busiest day and a persona", () => {
    expect(report.insights.moments.newProjects).toEqual(["other"]);
    expect(report.insights.moments.biggestCodeDay).toEqual({ day: "2026-06-15", added: 13, repo: "repo" });
    expect(report.insights.concurrency).toBeNull();
    expect(report.insights.autonomy).toBeNull();
    // A quarter of the prompts were sent after midnight.
    expect(report.insights.persona).toBe("midnight-hacker");
  });

  test("tells the story only with cards its data supports", () => {
    const ids = buildStory(report, "zh").map((c) => c.id);
    expect(ids).toEqual(["cover", "months", "tools", "models", "project", "phrases", "moments", "persona"]);
    const empty = analyzeWrapped({
      year: 2026, since: 0, until: 0, usage: [], prompts: [], turns: [], pings: [], commits: [], repos: [],
      repoBorn: {}, projectOf: {}, warnings: [], codexCache: { tokens: 0, cacheRead: 0 },
    }, at(12, 20));
    expect(buildStory(empty, "en").map((c) => c.id)).toEqual(["cover", "persona"]);
    expect(promoOf(empty, "en").kind).toBe("general");
    // A machine with no history gets a starting line, not "0 active days".
    expect(personaText(empty, "en").title).toBe("Just Getting Started");
  });

  test("renders standalone cards with escaped names that can be hidden", () => {
    const html = renderHtml(report, "zh");
    expect(html).toContain("你的 AI 编程年度报告");
    expect(html).toContain("&lt;b&gt;bold");
    expect(html).not.toContain("<b>bold");
    // No external resource: no tag loads one (script bodies hold the card kit's own strings).
    const markup = html.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>");
    expect(markup).not.toMatch(/<(script|link|img|image)[^>]+(src|href)=/);
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html.match(/<\/script>/g)!.length).toBe(2);
    expect(html).toContain('data-anon="项目 A"');
    // One jump button per slide (the share card and the closing page included); hovering one never shows a project name.
    const jumps = /<div class="progress">([\s\S]*?)<\/div>/.exec(html)![1]!;
    expect(jumps.match(/<button /g)!.length).toBe(buildStory(report, "zh").length + 2);
    for (const project of report.projects) expect(jumps).not.toContain(project.name);
    expect(html).toContain("Claudex-Switch-Wrapped-2026");
    // Every card is its own SVG with an explicit size, so it saves as a PNG on its own.
    const cards = buildStory(report, "en");
    cards.forEach((card, index) => {
      const svg = renderCardSvg(card, index, cards.length, "en", 2026);
      expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1350" width="1080" height="1350"');
      // Any one shared image names the brand and the command to get your own.
      expect(svg).toContain(">Claudex Switch<");
      expect(svg).toContain("2026 Wrapped");
      expect(svg).toContain(WRAPPED_COMMAND);
    });
    expect(renderCardSvg(cards[0]!, 0, cards.length, "en", 2026)).toContain("Your year of coding with AI.");
    const terminal = renderTerminal(report, "en").join("\n");
    expect(terminal).toContain("Your phrase of the year: “继续”");
    expect(terminal).toContain("The Midnight Hacker");
    // Every card is listed under the number printed on it, the cover included.
    const numbers = renderTerminal(report, "zh").map((line) => /^\s+(\d+)  /.exec(stripVTControlCharacters(line))?.[1]).filter(Boolean).map(Number);
    expect(numbers).toEqual(buildStory(report, "zh").map((_, i) => i + 1));
  });

  test("shows progress in the report's language", async () => {
    for (const [lang, start] of [["zh", "正在读取 "], ["en", "Reading "]] as const) {
      const lines: string[] = [];
      await collectWrappedData(2026, { lang, progress: (line) => lines.push(line) });
      expect(lines).toHaveLength(5);
      expect(lines.every((line) => line.startsWith(start))).toBe(true);
    }
  });

  test("share text has the year's figures and the command, never a project name", () => {
    for (const lang of ["zh", "en"] as const) {
      const text = shareText(report, lang);
      expect(text).toContain(WRAPPED_COMMAND);
      expect(text).toContain(REPO_TEXT);
      for (const project of report.projects) expect(text).not.toContain(project.name);
    }
    expect(shareText(report, "en")).toContain("My coding personality: The Midnight Hacker");
    expect(shareText(report, "zh")).toContain("我的年度称号是「深夜黑客」");
  });

  test("recommends the part of Claudex Switch that fits the tools used", () => {
    const withDays = (days: Record<"claude" | "codex" | "opencode", number>): WrappedReport => ({
      ...report,
      coverage: {
        ...report.coverage,
        claude: { ...report.coverage.claude, days: days.claude },
        codex: { ...report.coverage.codex, days: days.codex },
        opencode: { ...report.coverage.opencode, days: days.opencode },
      },
    });
    const multi = promoOf(withDays({ claude: 3, codex: 40, opencode: 0 }), "zh");
    expect(multi.kind).toBe("multi-tool");
    expect(multi.title).toBe("今年，你使用了 2 种 AI 编程工具。");
    expect(multi.lines[0]).toBe("Codex、Claude Code，何必分别管理？");
    const single = promoOf(withDays({ claude: 0, codex: 216, opencode: 0 }), "zh");
    expect(single.kind).toBe("single-tool");
    expect(single.title).toBe("今年，Codex 陪你写了 216 天代码。");
    // A light single-tool year gets the general pitch, not a heavy-user one.
    expect(promoOf(withDays({ claude: 5, codex: 0, opencode: 0 }), "en").kind).toBe("general");
  });
});

describe("story helpers", () => {
  test("formats counts per language", () => {
    expect(fmtNum(2_918_062, "zh")).toBe("292 万");
    expect(fmtNum(46_405_631_667, "zh")).toBe("464 亿");
    expect(fmtNum(46_405_631_667, "en")).toBe("46.4B");
  });

  test("wraps CJK anywhere, Latin at spaces, and keeps a short quote whole", () => {
    expect(wrapText("你今年说得最多的是「继续」", 12.2)).toEqual(["你今年说得最多的是", "「继续」"]);
    // Punctuation never starts a line, after a Latin word either.
    for (const line of wrapText("一个 prediction_arbitrage，吃掉了你 23% 的 AI 算力", 12)) expect(line).not.toMatch(/^[，。]/);
    const lines = wrapText("One prompt from you and many steps", 6);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe("One prompt from you and many steps");
  });

  test("keeps only short typed phrases", () => {
    expect(phraseOf("  继续。 ")).toBe("继续");
    expect(phraseOf("Continue!")).toBe("continue");
    expect(phraseOf("/model sonnet")).toBeNull();
    expect(phraseOf("[Pasted text #1 +20 lines]")).toBeNull();
    expect(phraseOf("这是一条很长很长的任务说明，不算口头禅")).toBeNull();
    expect(languageOf("こんにちは")).toBe("ja");
    expect(languageOf("继续")).toBe("zh");
    expect(languageOf("go on")).toBe("en");
  });

  test("measures autonomy only with enough requests, by median and P90", () => {
    const turn = (steps: number) => ({ tool: "claude" as const, at: 0, steps, durationMs: steps * 1000 });
    const data = { turns: Array.from({ length: 19 }, (_, i) => turn(i)) } as never;
    expect(autonomyOf(data)).toBeNull();
    const enough = { turns: Array.from({ length: 21 }, (_, i) => turn(i)) } as never;
    expect(autonomyOf(enough)).toMatchObject({ turns: 21, stepsMedian: 10, stepsP90: 18, longestMs: 20_000 });
  });

  test("calls a jump of at least 2x over a real base a burst", () => {
    const months = (values: number[]) => values.map((added) => ({ added }));
    expect(burstOf(months([0, 500, 4000, 0]), 3)).toBeNull();
    expect(burstOf(months([2000, 3000, 12000, 13000]), 3)).toEqual({ month: 2, ratio: 4, before: 3000, after: 12000 });
  });
});

describe("database reads", () => {
  beforeEach(resetTestHome);

  test("read a WAL database whose writer has exited", async () => {
    const file = join(TEST_HOME, "wal.sqlite");
    const db = new Database(file);
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (7); PRAGMA wal_checkpoint(TRUNCATE);");
    db.close();
    // What a writer leaves behind when it exits cleanly: no -wal / -shm.
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
    expect(existsSync(`${file}-shm`)).toBe(false);
    expect(await queryRows(file, "SELECT n FROM t")).toEqual([{ n: 7 }]);
  });
});

describe("wrapped command", () => {
  afterEach(() => {
    process.exitCode = 0;
  });

  test("follows the system language when the terminal's LANG is only a default", () => {
    const chineseMac = () => ["zh-Hans-JP", "ja-JP"];
    expect(detectLang({ LANG: "en_US.UTF-8" }, chineseMac)).toBe("zh");
    expect(detectLang({ LC_ALL: "C.UTF-8" }, chineseMac)).toBe("zh");
    expect(detectLang({ LANG: "en_US.UTF-8" }, () => ["fr-FR", "ja-JP"])).toBe("ja");
    expect(detectLang({ LC_ALL: "en_US.UTF-8" }, chineseMac)).toBe("en");
    expect(detectLang({ LANG: "zh_CN.UTF-8" }, () => ["en-US"])).toBe("zh");
    expect(detectLang({ LANG: "fr_FR.UTF-8" }, () => [])).toBe("en");
    expect(detectLang({ LANG: "en_US.UTF-8" }, () => [])).toBe("en");
  });

  test("reads the Windows display languages from reg query output", () => {
    const out = (value: string) => `\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    PreferredUILanguages    REG_MULTI_SZ    ${value}\r\n\r\n`;
    expect(parseRegLanguages(out("zh-CN\\0en-US"))).toEqual(["zh-CN", "en-US"]);
    expect(parseRegLanguages(out("ja-JP"))).toEqual(["ja-JP"]);
    expect(parseRegLanguages("")).toEqual([]);
  });

  test("names the Chinese version only when English was a guess", () => {
    const now = new Date(2026, 11, 20);
    const hint = (args: string[], lang: "zh" | "en" | "ja") => chineseHint(parseWrappedArgs(args, now, lang), "npx");
    expect(hint([], "en")).toBe("中文版：npx @claudex-switch/wrapped --lang zh");
    expect(chineseHint(parseWrappedArgs([], now, "en"), "installed")).toBe("中文版：claudex-switch wrapped --lang zh");
    expect(hint(["--lang", "en"], "en")).toBeNull();
    expect(hint([], "zh")).toBeNull();
    expect(hint([], "ja")).toBeNull();
    expect(hint(["--json"], "en")).toBeNull();
    expect(hint(["--export", "-"], "en")).toBeNull();
  });

  test("parses its options", () => {
    const now = new Date(2026, 11, 20);
    expect(parseWrappedArgs([], now, "zh")).toMatchObject({ year: 2026, open: true, json: false, scan: [], lang: "zh", shareLang: "zh", imports: [], hosts: [] });
    expect(parseWrappedArgs(["--year", "2025", "--no-open", "--json", "--scan", "/tmp/x", "--out", "/tmp/r.html", "--lang", "en"], now, "zh"))
      .toMatchObject({ year: 2025, open: false, json: true, scan: ["/tmp/x"], out: "/tmp/r.html", lang: "en", shareLang: "en" });
    expect(parseWrappedArgs(["--lang", "ja"], now, "zh")).toMatchObject({ lang: "en", shareLang: "ja" });
    expect(parseWrappedArgs([], now, "ja")).toMatchObject({ lang: "en", shareLang: "ja" });
    expect(parseWrappedArgs(["--png"], now)).toMatchObject({ png: "" });
    expect(parseWrappedArgs(["--png", "/tmp/cards", "--no-open"], now)).toMatchObject({ png: "/tmp/cards", open: false });
    expect(parseWrappedArgs(["--show-projects", "--show-phrase", "--private"], now)).toMatchObject({ showProjects: false, showPhrase: false });
    expect(parseWrappedArgs(["--export", "-"], now)).toMatchObject({ exportTo: "-" });
    expect(() => parseWrappedArgs(["--export", "-", "--png"], now)).toThrow("--export");
    expect(() => parseWrappedArgs(["--host", "-oProxyCommand=evil"], now)).toThrow();
    expect(() => parseWrappedArgs(["--host", "a b"], now)).toThrow("--host");
    expect(() => parseWrappedArgs(["--template", "nope"], now)).toThrow("--template");
    expect(() => parseWrappedArgs(["--ratio", "2:3"], now)).toThrow("--ratio");
    expect(() => parseWrappedArgs(["--lang", "fr"], now)).toThrow("--lang");
    expect(() => parseWrappedArgs(["--year", "2027"], now)).toThrow("--year");
    expect(() => parseWrappedArgs(["--bogus"], now)).toThrow("Unknown option");
  });

  test("writes the report and prints the summary", async () => {
    await resetTestHome();
    const out = join(TEST_HOME, "report.html");
    const logs: string[] = [];
    const log = spyOn(console, "log").mockImplementation((...args) => void logs.push(args.join(" ")));
    const stderr: string[] = [];
    const err = spyOn(process.stderr, "write").mockImplementation((chunk) => (stderr.push(String(chunk)), true));
    try {
      await wrapped(["--no-open", "--out", out, "--year", "2026", "--lang", "en"], "npx");
      await wrapped(["--no-open", "--out", out, "--year", "2026", "--lang", "en"], "installed");
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
    const banner = stderr.join("");
    expect(banner).toContain("Claudex Switch · 2026 Wrapped");
    expect(banner).toContain("Generated locally from your coding history.");
    const [npx, installed] = logs.join("\n").split("Your 2026 Wrapped is ready!").slice(1);
    // The npx run points to the main project; an installed user is only shown the share command.
    expect(npx).toContain(REPO_URL);
    expect(installed).not.toContain(REPO_URL);
    expect(installed).toContain(WRAPPED_COMMAND);
    expect(await readFile(out, "utf-8")).toContain("<!DOCTYPE html>");
    expect(await readFile(out, "utf-8")).toContain('class="card active"');
  });
});

test("local helpers", () => {
  expect(modelName("claude-opus-5-5-20260101")).toBe("claude-opus-5-5");
  expect(localDay(at(6, 15, 0))).toBe("2026-06-15");
});

describe("portability", () => {
  test("reads Codex's compressed rollouts, once per thread", async () => {
    await resetTestHome();
    const dir = join(TEST_HOME, "logs");
    const body = JSON.stringify({ type: "event_msg", payload: { type: "token_count" } }) + "\n";
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "a.jsonl.zst"), zstdCompressSync(Buffer.from(body)));
    await writeFile(join(dir, "b.jsonl"), body);
    expect((await recentJsonlFiles([dir], 0)).map((f) => f.split(/[\\/]/).pop())).toEqual(["b.jsonl"]);
    const both = (await recentJsonlFiles([dir], 0, true)).map((f) => f.split(/[\\/]/).pop()).sort();
    expect(both).toEqual(["a.jsonl.zst", "b.jsonl"]);
    const seen: unknown[] = [];
    expect(await forEachJsonLine(join(dir, "a.jsonl.zst"), '"token_count"', (r) => seen.push(r))).toBe(true);
    expect(seen).toHaveLength(1);
    // A corrupt archive yields nothing and leaves no file open behind it.
    await writeFile(join(dir, "bad.jsonl.zst"), Buffer.alloc(1 << 20, 7));
    const { readdirSync } = await import("fs");
    const fds = () => (existsSync("/dev/fd") ? readdirSync("/dev/fd").length : 0);
    const before = fds();
    for (let i = 0; i < 20; i++) expect(await forEachJsonLine(join(dir, "bad.jsonl.zst"), "x", () => {})).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(fds() - before).toBeLessThan(5);
  });

  test("counts a compressed Codex rollout the database does not list", async () => {
    await resetTestHome();
    const id = "01a2935d-08e5-7f31-a146-000000000077";
    const rollout = [
      { timestamp: iso(at(6, 15)), type: "session_meta", payload: { id, cwd: REPO() } },
      { timestamp: iso(at(6, 15)), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 500 } } } },
    ].map((r) => JSON.stringify(r)).join("\n") + "\n";
    const file = join(TEST_HOME, ".codex", "sessions", "2026", "06", "15", `rollout-2026-06-15T12-00-00-${id}`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.jsonl.zst`, zstdCompressSync(Buffer.from(rollout)));
    // Caught mid-compression: the plain copy is the same thread and counts once.
    await writeFile(`${file}.jsonl`, rollout);
    const report = analyzeWrapped(await collectWrappedData(2026, {}), at(12, 20));
    expect(report.tokens.byTool.codex).toBe(500);
    expect(report.warnings).toEqual([]);
    rmSync(`${file}.jsonl`);
    expect(analyzeWrapped(await collectWrappedData(2026, {}), at(12, 20)).tokens.byTool.codex).toBe(500);
  });

  test("names a missing git instead of reporting zero lines silently", async () => {
    await resetTestHome();
    const path = process.env.PATH;
    process.env.PATH = join(TEST_HOME, "no-bin");
    try {
      const data = await collectWrappedData(2026, {});
      expect(data.warnings).toEqual(["git-missing"]);
    } finally {
      process.env.PATH = path;
    }
  });

  test("says once per problem how to fix it", () => {
    const base = analyzeWrapped({
      year: 2026, since: 0, until: 0, usage: [], prompts: [], turns: [], pings: [], commits: [], repos: [],
      repoBorn: {}, projectOf: {}, warnings: ["opencode-db-unreadable", "opencode-db-unreadable", "git-missing"], codexCache: { tokens: 0, cacheRead: 0 },
    }, at(12, 20));
    const notes = coverageNotes(base, "zh");
    expect(notes.filter((n) => n.includes("OpenCode"))).toHaveLength(1);
    expect(notes.join("\n")).toContain("Node 22.13");
    expect(notes.join("\n")).toContain("没找到 git");
  });

  test("passes --experimental-sqlite only to the Node versions that need it", () => {
    expect(nodeSqliteNeedsFlag("22.12.0")).toBe(true);
    expect(nodeSqliteNeedsFlag("22.5.1")).toBe(true);
    expect(nodeSqliteNeedsFlag("23.3.0")).toBe(true);
    expect(nodeSqliteNeedsFlag("22.13.0")).toBe(false);
    expect(nodeSqliteNeedsFlag("24.1.0")).toBe(false);
    // Older Node has no node:sqlite at all and rejects the flag.
    expect(nodeSqliteNeedsFlag("20.18.0")).toBe(false);
  });
});
