import { beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readdir, readFile, rm, utimes, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { gunzipSync } from "zlib";
import { USAGE_LEDGER_DIR } from "../src/lib/paths";
import { captureUsage, readUsageLedger } from "../src/lib/usage-ledger";
import { analyzeWrapped, claudeEstimateOf, claudeGapsOf } from "../src/lib/wrapped/analyze";
import { claudeStatsUsage, collectWrappedData } from "../src/lib/wrapped/collect";
import { encodeExport, exportData, mergeData, parseExport } from "../src/lib/wrapped/devices";
import { buildStory, coverageNotes } from "../src/lib/wrapped/story";
import { assertIsolatedHome, resetTestHome, TEST_HOME } from "./helpers";

const DAY = 86_400_000;
const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const PROJECT = () => join(TEST_HOME, "work", "secret-client");
const LOG = (name: string) => join(TEST_HOME, ".claude", "projects", "-work", `${name}.jsonl`);
const STATS = () => join(TEST_HOME, ".claude", "stats-cache.json");

const user = (ms: number) => ({ type: "user", userType: "external", timestamp: iso(ms), message: { content: "do the private thing" } });
const reply = (ms: number, id: string, tokens: number) => ({
  type: "assistant", timestamp: iso(ms), cwd: PROJECT(), sessionId: `session-${id[0]}`, requestId: `r-${id}`,
  message: { id, model: "claude-x", content: [{ type: "tool_use" }], usage: { input_tokens: tokens, cache_read_input_tokens: tokens * 9 } },
});

async function log(name: string, records: unknown[], modified: number): Promise<void> {
  await mkdir(dirname(LOG(name)), { recursive: true });
  await writeFile(LOG(name), records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  await utimes(LOG(name), new Date(modified), new Date(modified));
}

const report = async () => analyzeWrapped(await collectWrappedData(2026), at(12, 20));
const claudeTokens = async () => (await report()).tokens.byTool.claude;

describe("usage ledger", () => {
  beforeEach(async () => {
    assertIsolatedHome(TEST_HOME);
    await resetTestHome();
    await mkdir(PROJECT(), { recursive: true });
    await log("a", [user(at(3, 1)), reply(at(3, 1) + 1000, "a1", 1), reply(at(3, 1) + 1000, "a1", 1), reply(at(4, 2), "a2", 2)], at(4, 2));
  });

  test("the year's figures are the same before a capture, after it, and once the logs are gone", async () => {
    const before = await report();
    expect(before.tokens.byTool.claude).toBe(30);
    expect(await captureUsage(at(4, 3))).toBe(true);
    expect(await claudeTokens()).toBe(30);
    await rm(LOG("a"));
    await rm(PROJECT(), { recursive: true });
    const after = await report();
    for (const key of ["tokens", "sessions", "projects", "days"] as const) expect(after[key]).toEqual(before[key]);
    expect(after.insights.autonomy).toEqual(before.insights.autonomy);
  });

  test("captures at most daily, adds what is new and never drops what is gone", async () => {
    await captureUsage(at(4, 3));
    expect(await captureUsage(at(4, 3) + DAY - 1)).toBe(false);
    await rm(LOG("a"));
    await log("b", [user(at(4, 10)), reply(at(4, 10) + 1000, "b1", 5)], at(4, 10));
    expect(await captureUsage(at(4, 11))).toBe(true);
    // The same session goes on after the capture.
    await log("b", [user(at(4, 10)), reply(at(4, 10) + 1000, "b1", 5), reply(at(4, 10) + 2000, "b2", 1)], at(4, 12));
    expect(await captureUsage(at(4, 13))).toBe(true);
    const rows = await readUsageLedger(at(1, 1), at(12, 31));
    expect(rows.usage.map((u) => u.tokens)).toEqual([10, 20, 50, 10]);
    // Two lines of one message are two steps; the second turn grew from one step to two.
    expect(rows.turns.map((t) => t.steps)).toEqual([2, 2]);
    await rm(LOG("b"));
    expect(await claudeTokens()).toBe(90);
  });

  test("holds no prompt and no path", async () => {
    await captureUsage(at(4, 3));
    const files = (await readdir(USAGE_LEDGER_DIR())).filter((f) => f.endsWith(".gz")).sort();
    expect(files).toEqual(["2026-03.jsonl.gz", "2026-04.jsonl.gz"]);
    const text = gunzipSync(await readFile(join(USAGE_LEDGER_DIR(), files[0]!))).toString();
    expect(text).toContain("secret-client");
    expect(text).not.toContain("private thing");
    expect(text).not.toContain("/");
  });

  test("sets a damaged month aside instead of overwriting it", async () => {
    await captureUsage(at(4, 3));
    await writeFile(join(USAGE_LEDGER_DIR(), "2026-04.jsonl.gz"), "broken");
    expect(await claudeTokens()).toBe(30);
    await log("a", [reply(at(4, 5), "a3", 3)], at(4, 5));
    expect(await captureUsage(at(4, 6))).toBe(true);
    const damaged = (await readdir(USAGE_LEDGER_DIR())).find((f) => f.includes("damaged"))!;
    expect(await readFile(join(USAGE_LEDGER_DIR(), damaged), "utf-8")).toBe("broken");
    expect((await readUsageLedger(at(4, 1), at(5, 1))).usage).toHaveLength(1);
  });
});

describe("usage older than any log", () => {
  const stats = {
    firstSessionDate: "2025-12-24T02:33:28.745Z",
    dailyModelTokens: [
      { date: "2025-12-31", tokensByModel: { m: 50 } },
      { date: "2026-02-01", tokensByModel: { m: 30 } },
      { date: "2026-04-02", tokensByModel: { m: 20 } },
    ],
    modelUsage: { m: { inputTokens: 40, outputTokens: 60, cacheReadInputTokens: 800, cacheCreationInputTokens: 100 } },
  };

  beforeEach(async () => {
    await resetTestHome();
    await mkdir(dirname(STATS()), { recursive: true });
  });

  test("spreads each model's total over its days, and fills only days without logs", async () => {
    expect(claudeStatsUsage(stats).map((u) => [u.tokens, u.cacheRead])).toEqual([[500, 400], [300, 240], [200, 160]]);
    await log("a", [reply(at(4, 2), "a1", 1)], at(4, 2));
    await writeFile(STATS(), JSON.stringify(stats));
    // 2025 is another year; 2 April has its log.
    const filled = await report();
    expect(filled.tokens.byTool.claude).toBe(310);
    expect(filled.sessions.byTool.claude).toBe(1);
    for (const broken of ["{", "null", '{"dailyModelTokens":[{"date":"x"},null]}']) {
      await writeFile(STATS(), broken);
      expect(await claudeTokens()).toBe(10);
    }
  });

  test("a synced copy on another machine counts once, another machine's own file adds up", async () => {
    const here = { id: "aaaaaaaa", label: "a", kind: "Mac" };
    const there = { id: "bbbbbbbb", label: "b", kind: "Mac mini" };
    await writeFile(STATS(), JSON.stringify(stats));
    const local = await collectWrappedData(2026);
    const merged = async (other: unknown) => {
      await writeFile(STATS(), JSON.stringify(other));
      const copy = parseExport(encodeExport(exportData(await collectWrappedData(2026), there)));
      return mergeData(local, here, [copy]).data.usage.reduce((sum, u) => sum + u.tokens, 0);
    };
    expect(await merged(stats)).toBe(500);
    expect(await merged({ ...stats, firstSessionDate: "2026-01-05T00:00:00.000Z" })).toBe(1000);
  });

  test("names the period whose usage is lost, on the report and the token cards", async () => {
    const prompts = Array.from({ length: 60 }, (_, i) => ({ tool: "claude" as const, at: at(7, 3) + i * DAY, cwd: null, text: "" }));
    const usage = [{ tool: "claude" as const, at: at(8, 20), tokens: 5e9, model: "m", session: "s", cwd: null }];
    // 48 prompts before the logs begin, 11 after: too few to mention.
    expect(claudeGapsOf({ prompts, usage })).toEqual([]);
    const lost = prompts.filter((p) => p.at < at(8, 20)).concat(prompts.slice(0, 10));
    expect(claudeGapsOf({ prompts: lost, usage })).toEqual([{ from: "2026-07-03", to: "2026-08-19", prompts: 58, estimate: null }]);
    const gapReport = analyzeWrapped({ ...await collectWrappedData(2026), prompts: lost, usage }, at(12, 20));
    expect(coverageNotes(gapReport, "zh").join()).toContain("58 次提问没有 token 记录");
    const cards = buildStory(gapReport, "zh");
    for (const id of ["cover", "tools"]) expect(cards.find((c) => c.id === id)!.note).toContain("缺 Claude Code 7 月 3 日");
    expect(buildStory(gapReport, "en")[0]!.note).toContain("the real total is higher");
    // The person's own remark joins the cover and the notes.
    const remarked = { ...gapReport, note: "MY-REMARK" };
    expect(buildStory(remarked, "zh")[0]!.note).toEndWith("\nMY-REMARK");
    expect(coverageNotes(remarked, "zh")).toContain("MY-REMARK");
  });

  test("lists every lost period, one for machines that overlap", () => {
    const run = (month: number, day: number, days: number, device: string) =>
      Array.from({ length: days * 10 }, (_, i) => ({ tool: "claude" as const, at: at(month, day) + Math.floor(i / 10) * DAY, cwd: null, text: "", device }));
    const used = (month: number, day: number, device: string) => ({ tool: "claude" as const, at: at(month, day), tokens: 1, model: "m", session: "s", cwd: null, device });
    const prompts = [...run(2, 1, 10, "a"), ...run(6, 1, 1, "a"), ...run(6, 10, 6, "a"), ...run(6, 16, 1, "a"), ...run(7, 1, 10, "a"), ...run(7, 5, 10, "b")];
    expect(claudeGapsOf({ prompts, usage: [used(6, 1, "a"), used(6, 16, "a")] })).toEqual([
      { from: "2026-02-01", to: "2026-02-10", prompts: 100, estimate: null },
      { from: "2026-07-01", to: "2026-07-14", prompts: 200, estimate: null },
    ]);
  });

  test("estimates a lost period from the person's own tokens per prompt around it", () => {
    // `n` days of 10 prompts each; with `perPrompt`, days whose usage is known.
    const span = (month: number, day: number, n: number, perPrompt = 0, device?: string) => ({
      prompts: Array.from({ length: n * 10 }, (_, i) => ({ tool: "claude" as const, at: at(month, day) + Math.floor(i / 10) * DAY, cwd: null, text: "", device })),
      usage: perPrompt ? Array.from({ length: n }, (_, i) => ({ tool: "claude" as const, at: at(month, day) + i * DAY, tokens: perPrompt * 10, model: "m", session: "s", cwd: null, device })) : [],
    });
    const join = (...spans: Array<ReturnType<typeof span>>) => ({ prompts: spans.flatMap((x) => x.prompts), usage: spans.flatMap((x) => x.usage) });

    // Known on both sides: between the two rates.
    const between = claudeGapsOf(join(span(5, 1, 10, 2e6), span(6, 1, 10), span(7, 1, 10, 5e6)));
    expect(between.map((g) => g.estimate)).toEqual([{ low: 2e8, high: 5e8 }]);
    expect(claudeEstimateOf(between)).toEqual({ low: 2e8, high: 5e8 });

    // Only recent logs, as for most people: today's rate at most, less the further back it reaches.
    const near = claudeGapsOf(join(span(10, 1, 10), span(11, 1, 10, 5e6)))[0]!.estimate!;
    const far = claudeGapsOf(join(span(2, 1, 10), span(11, 1, 10, 5e6)))[0]!.estimate!;
    expect(far.high).toBe(5e8);
    // Even the surest range is 2x wide, around today's rate.
    expect(near.high / near.low).toBeCloseTo(2);
    expect(near.low).toBeLessThan(5e8);
    expect(near.high).toBeGreaterThan(5e8);
    expect(far.low).toBeLessThan(1e8);

    // Too little to go by: no figure rather than a wild one.
    const thin = claudeGapsOf(join(span(6, 1, 10), span(7, 1, 2, 5e6)));
    expect(thin.map((g) => g.estimate)).toEqual([null]);
    expect(claudeEstimateOf(thin)).toBeNull();

    // Another machine's rate says nothing about this one.
    expect(claudeGapsOf(join(span(6, 1, 10, 0, "a"), span(7, 1, 10, 5e6, "b")))[0]!.estimate).toBeNull();
  });

  test("shows the estimate beside the total, never in it", async () => {
    const base = await collectWrappedData(2026);
    const days = (month: number) => Array.from({ length: 100 }, (_, i) => ({ tool: "claude" as const, at: at(month, 1) + Math.floor(i / 10) * DAY, cwd: null, text: "" }));
    const usage = Array.from({ length: 10 }, (_, i) => ({ tool: "claude" as const, at: at(11, 1) + i * DAY, tokens: 5e9, model: "m", session: "s", cwd: null }));
    const report = analyzeWrapped({ ...base, prompts: [...days(10), ...days(11)], usage }, at(12, 20));
    expect(report.tokens.total).toBe(5e10);
    expect(report.claudeEstimate!.high).toBeGreaterThan(5e10);
    expect(buildStory(report, "zh")[0]!.note).toMatch(/估计另有约 \d+–\d+ 亿$/);
    expect(coverageNotes(report, "zh").join()).toContain("未计入总数");
    expect(buildStory(report, "en")[0]!.note).toMatch(/an estimated [\d.]+B–[\d.]+B more$/);
    expect(coverageNotes(report, "en").join()).toContain("not in the total");
  });
});
