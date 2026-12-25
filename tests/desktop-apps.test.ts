import { beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdir, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { pathToFileURL } from "url";
import { computeActivity, localDay } from "../src/lib/activity";
import { appDataDir } from "../src/lib/desktop-apps";
import { analyzeWrapped } from "../src/lib/wrapped/analyze";
import { collectWrappedData } from "../src/lib/wrapped/collect";
import { encodeExport, exportData, localDevice, mergeData, parseExport } from "../src/lib/wrapped/devices";
import { buildStory, coverageNotes } from "../src/lib/wrapped/story";
import { tokensBySteps } from "../src/lib/harness-logs";
import { renderCardSvg, textUnits } from "../src/lib/wrapped/cards";
import { shareText } from "../src/lib/wrapped/story";
import { resetTestHome, TEST_HOME } from "./helpers";

const AT = new Date(2026, 5, 15, 12).getTime();
const MIN = 60_000;
const iso = (at: number) => new Date(at).toISOString();
const REPO = join(TEST_HOME, "work", "app");
const lines = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n") + "\n";

async function write(path: string, text: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

async function vscdb(path: string, items: Record<string, unknown>, disk?: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const db = new Database(path);
  const fill = (table: string, rows: Record<string, unknown>) => {
    db.exec(`CREATE TABLE ${table} (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)`);
    for (const [key, value] of Object.entries(rows)) db.prepare(`INSERT INTO ${table} VALUES (?, ?)`).run(key, typeof value === "string" ? value : JSON.stringify(value));
  };
  fill("ItemTable", items);
  if (disk) fill("cursorDiskKV", disk);
  db.close();
}

const cursorUser = () => join(appDataDir("Cursor"), "User");
const none = { inputTokens: 0, outputTokens: 0 };

async function writeCursor(counted = true): Promise<void> {
  await mkdir(REPO, { recursive: true });
  for (const id of ["ws1", "ws2"]) await write(join(cursorUser(), "workspaceStorage", id, "workspace.json"), JSON.stringify({ folder: pathToFileURL(REPO).href }));
  await vscdb(join(cursorUser(), "workspaceStorage", "ws1", "state.vscdb"), { "composer.composerData": { allComposers: [{ composerId: "c1" }] } });
  await vscdb(join(cursorUser(), "globalStorage", "state.vscdb"),
    { "composer.composerHeaders": { allComposers: [{ composerId: "c2", workspaceIdentifier: { id: "ws2" } }] } },
    {
      "composerData:c1": { createdAt: AT, lastUpdatedAt: AT + 10 * MIN, modelConfig: { modelName: "gpt-5-high" } },
      "bubbleId:c1:u": { type: 1, createdAt: iso(AT), text: "fix it", tokenCount: none },
      "bubbleId:c1:a": { type: 2, createdAt: iso(AT + MIN), tokenCount: counted ? { inputTokens: 900, outputTokens: 100 } : none, toolFormerData: { name: "read_file" } },
      "bubbleId:c1:b": { type: 2, createdAt: iso(AT + 2 * MIN), tokenCount: none, toolFormerData: { name: "edit_file" } },
      "bubbleId:c1:bad": "{not json",
      // No token count at all, a subagent, and one from another year.
      "composerData:c2": { createdAt: AT + 86_400_000, modelConfig: { modelName: "default" } },
      "bubbleId:c2:u": { type: 1, createdAt: iso(AT + 86_400_000), text: "x".repeat(5000), tokenCount: none },
      "bubbleId:c2:a": { type: 2, createdAt: iso(AT + 86_400_000 + MIN), tokenCount: none },
      "composerData:c3": { createdAt: AT, subagentInfo: { parentComposerId: "c1" } },
      "bubbleId:c3:u": { type: 1, createdAt: iso(AT + MIN), text: "written by the agent", tokenCount: none },
      "bubbleId:c3:a": { type: 2, createdAt: iso(AT + MIN), tokenCount: counted ? { inputTokens: 50, outputTokens: 0 } : none },
      "composerData:old": { createdAt: new Date(2025, 5, 1).getTime(), lastUpdatedAt: new Date(2025, 5, 1).getTime() },
      "bubbleId:old:u": { type: 1, createdAt: iso(new Date(2025, 5, 1).getTime()), text: "old", tokenCount: none },
      "composerData:gone": "{not json",
    });
}

const answer = (session: string, entrypoint: string, cwd: string, id: string, tokens: number) => [
  { type: "user", userType: "external", entrypoint, timestamp: iso(AT), cwd, sessionId: session, message: { role: "user", content: `ask ${id}` } },
  { type: "assistant", entrypoint, timestamp: iso(AT + MIN), cwd, sessionId: session, requestId: `r${id}`, message: { id, model: "claude-opus-5-6", usage: { input_tokens: tokens, output_tokens: 0 } } },
];

describe("history the desktop apps keep", () => {
  beforeEach(async () => {
    await resetTestHome();
    delete process.env.GROK_HOME;
  });

  test("Cursor editor: counted answers as usage, the others as activity, by project", async () => {
    await writeCursor();
    const data = await collectWrappedData(2026);
    expect(data.usage.filter((u) => u.tool === "cursor" && !u.range).sort((a, b) => b.tokens - a.tokens)).toEqual([
      { tool: "cursor", at: AT + MIN, tokens: 1000, model: "gpt-5-high", session: "c1", cwd: REPO },
      { tool: "cursor", at: AT + MIN, tokens: 50, model: "unknown", session: null, cwd: null },
    ]);
    // Two rounds of tools before the answer, each reading a context no larger than the 900 on record at the end.
    expect(data.usage.filter((u) => u.range)).toEqual([
      { tool: "cursor", at: AT + 2 * MIN, tokens: 1800, range: [1385, 2340], model: "gpt-5-high", session: "c1", cwd: REPO },
    ]);
    // A subagent's request was not typed by the user; of a long one only the start is read.
    const prompts = data.prompts.sort((a, b) => a.at - b.at);
    expect(prompts.map((p) => [p.text.length, p.cwd])).toEqual([[6, REPO], [200, REPO]]);
    expect(data.turns.filter((t) => t.steps > 0)).toEqual([{ tool: "cursor", at: AT, steps: 2, durationMs: 2 * MIN }]);

    const report = analyzeWrapped(data, AT);
    expect(report.sessions.byTool.cursor).toBe(2);
    expect(report.coverage.cursor.days).toBe(2);
    expect(report.activeDays).toBe(2);
    expect(coverageNotes(report, "en").join("\n")).toContain("Cursor editor records only the last model call");
    expect(coverageNotes(report, "en").join("\n")).toContain("no token record at all");
    expect(report.appEstimates).toEqual({ cursor: { low: 1300, high: 2400 } });
    expect(shareText(report, "en")).toContain("(incl. estimate)");
    expect((await computeActivity(AT + 3_600_000)).days[localDay(AT)]!.tokens).toBe(2850);
  });

  test("a year without any token count still has a tools card, by sessions", async () => {
    await writeCursor(false);
    const report = analyzeWrapped(await collectWrappedData(2026), AT);
    expect(report.tokens.total).toBe(0);
    expect(buildStory(report, "zh").find((c) => c.id === "tools")!.headline).toBe("2 个会话，全部交给了 Cursor");
    expect(buildStory(report, "en").find((c) => c.id === "tools")!.headline).toBe("2 sessions, all on Cursor");
  });

  test("an unreadable Cursor database is named", async () => {
    await write(join(cursorUser(), "globalStorage", "state.vscdb"), "not a database");
    const report = analyzeWrapped(await collectWrappedData(2026), AT);
    expect(coverageNotes(report, "en").join("\n")).toContain("Could not read Cursor's database");
  });

  test("Cowork and the Claude app's Code tab: usage and prompts, scratch folders are no project", async () => {
    await mkdir(REPO, { recursive: true });
    const cowork = join(appDataDir("Claude"), "local-agent-mode-sessions", "acc", "org", "local_1");
    await write(join(cowork, ".claude", "projects", "p", "w1.jsonl"), lines(answer("w1", "local-agent", join(cowork, "outputs"), "m1", 100)));
    const projects = join(TEST_HOME, ".claude", "projects", "app");
    await write(join(projects, "d1.jsonl"), lines(answer("d1", "claude-desktop", REPO, "m2", 20)));
    await write(join(projects, "t1.jsonl"), lines(answer("t1", "cli", REPO, "m3", 3)));
    await write(join(projects, "v1.jsonl"), lines(answer("v1", "claude-vscode", REPO, "m4", 4)));
    // The terminal's prompts are in the prompt history, and count from there once.
    await write(join(TEST_HOME, ".claude", "history.jsonl"), lines([
      { display: "ask m3", timestamp: AT, project: REPO, sessionId: "t1" },
      { display: "ask m4", timestamp: AT, project: REPO, sessionId: "v1" },
    ]));
    const data = await collectWrappedData(2026);
    expect(data.usage.map((u) => [u.session, u.tokens, u.cwd]).sort()).toEqual([["d1", 20, REPO], ["t1", 3, REPO], ["v1", 4, REPO], ["w1", 100, null]]);
    expect(data.prompts.map((p) => p.text).sort()).toEqual(["ask m1", "ask m2", "ask m3", "ask m4"]);
    expect((await computeActivity(AT + 3_600_000)).days[localDay(AT)]!.tokens).toBe(127);
  });

  test("Antigravity app: sessions and dates from its index, kept when machines are merged", async () => {
    await mkdir(REPO, { recursive: true });
    const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) | 128, ...varint(Math.floor(n / 128))]);
    const field = (id: number, value: number | string | Buffer) => {
      if (typeof value === "number") return Buffer.from([...varint(id * 8), ...varint(value)]);
      const bytes = Buffer.from(value as string);
      return Buffer.concat([Buffer.from([...varint(id * 8 + 2), ...varint(bytes.length)]), bytes]);
    };
    const entry = (id: string, steps: number, from: number, to: number) => field(1, Buffer.concat([field(1, id), field(2, Buffer.concat([
      field(1, "a title"), field(2, steps), field(3, field(1, to / 1000)), field(7, field(1, from / 1000)),
      field(9, field(1, pathToFileURL(REPO).href)), field(10, field(1, from / 1000)),
    ]))]));
    await write(join(TEST_HOME, ".gemini", "antigravity", "agyhub_summaries_proto.pb"),
      Buffer.concat([entry("a1", 8, AT, AT + 60 * MIN), entry("a2", 3, AT, AT + 86_400_000), entry("empty", 0, AT, AT)]));
    const data = await collectWrappedData(2026);
    expect(data.pings.map((p) => [p.session, p.at - AT, p.cwd]).sort()).toEqual([["a1", 0, REPO], ["a1", 60 * MIN, REPO], ["a2", 0, REPO], ["a2", 86_400_000, REPO]]);
    const report = analyzeWrapped(data, AT);
    expect(report.sessions.byTool.antigravity).toBe(2);
    expect(report.coverage.antigravity.days).toBe(2);
    expect(coverageNotes(report, "zh").join("")).toContain("Antigravity 应用加密保存对话");
    // Spread over the times it is known to have been active.
    expect(report.tokens.byTool.antigravity).toBeCloseTo(5500 * 8 ** 1.39 + 5500 * 3 ** 1.39, -2);
    expect(report.tokens.modelCount).toBe(0);

    const file = parseExport(encodeExport(exportData(data, { ...localDevice(), id: "bbbbbbbbbbbb" })));
    const merged = analyzeWrapped(mergeData({ ...data, usage: [], pings: [] }, { ...localDevice(), id: "aaaaaaaaaaaa" }, [file]).data, AT);
    expect(merged.sessions.byTool.antigravity).toBe(2);
    expect(merged.appEstimates).toEqual(report.appEstimates);
    expect(merged.tokens.total).toBe(report.tokens.total);
    expect(merged.devices!.find((d) => d.id === "bbbbbbbbbbbb")!.sessions).toBe(2);
  });

  test("Cursor: the context carries over between requests, in the order the conversation has", async () => {
    const bubble = (n: number, more: object) => [`bubbleId:c:b${n}`, { tokenCount: none, createdAt: iso(AT), ...more }];
    const tool = (call?: string) => ({ type: 2, toolFormerData: { name: "t", ...(call ? { modelCallId: call } : {}) } });
    await vscdb(join(cursorUser(), "globalStorage", "state.vscdb"), {}, {
      "composerData:c": { createdAt: AT, fullConversationHeadersOnly: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ bubbleId: `b${n}` })) },
      ...Object.fromEntries([
        bubble(0, { type: 1, text: "a" }), bubble(1, tool("x")), bubble(2, tool("x")), bubble(3, tool()), bubble(4, { type: 2, tokenCount: { inputTokens: 40_000, outputTokens: 10 } }),
        bubble(5, { type: 1, text: "b" }), bubble(6, tool("y")), bubble(7, { type: 2, tokenCount: { inputTokens: 60_000, outputTokens: 10 } }),
        // Stopped before it was counted: as large as the one before.
        bubble(8, { type: 1, text: "c" }), ["bubbleId:c:z", { tokenCount: none, createdAt: iso(AT + MIN), type: 2 }],
      ]),
    });
    const { usage } = await collectWrappedData(2026);
    // Two calls (one asked for two tools) between 20K and 40K, one between 40K and 60K, one of 60K.
    expect(usage.filter((u) => u.range).map((u) => u.tokens)).toEqual([60_000, 50_000, 60_000]);
  });

  test("Antigravity estimate: the person's own conversations set the rate when there are enough", () => {
    const own = Array.from({ length: 30 }, (_, i): [number, number] => [10 + i * 5, 1000 * (10 + i * 5) ** 1.2]);
    const fitted = tokensBySteps(own);
    expect(fitted(50).tokens).toBeCloseTo(1000 * 50 ** 1.2, -1);
    expect(fitted(1200).tokens).toBeCloseTo(2 * 1000 * 600 ** 1.2, -2);
    expect(tokensBySteps(own.slice(0, 5))(50).tokens).toBeCloseTo(5500 * 50 ** 1.39, -1);
    expect(tokensBySteps(own.slice(0, 5))(50).spread).toBeGreaterThan(fitted(50).spread);
    // Conversations that say nothing about length are not used.
    expect(tokensBySteps(own.map(([s]) => [s, 5000]))(50).tokens).toBeCloseTo(5500 * 50 ** 1.39, -1);
  });

  test("the scale card, and long names that stay on the card", async () => {
    await writeCursor();
    const data = await collectWrappedData(2026);
    data.usage.push({ tool: "cursor", at: AT, tokens: 70_690_000, model: "claude-4.5-opus-high-thinking-and-more", session: "c1", cwd: REPO });
    const report = analyzeWrapped(data, AT);
    const story = buildStory(report, "zh");
    const scale = story.find((c) => c.id === "scale")!;
    expect(scale.viz).toMatchObject({ value: "544", unit: "本长篇小说" });
    expect(scale.body).toEqual(["摞起来有 16 米，比一头长颈鹿还高"]);
    expect(buildStory(report, "en").find((c) => c.id === "scale")!.body).toEqual(["Stacked up: 16 m, taller than a giraffe"]);
    const models = story.findIndex((c) => c.id === "models");
    const svg = renderCardSvg(story[models]!, models, story.length, "zh", 2026);
    const [, size] = /font-size="(\d+)"[^>]*>claude-4\.5-opus-high-thinking-and-more</.exec(svg)!;
    expect(textUnits("claude-4.5-opus-high-thinking-and-more") * Number(size)).toBeLessThan(1080 - 2 * 80);
  });
});
