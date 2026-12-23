import { beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdir, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { pathToFileURL } from "url";
import { computeActivity, localDay } from "../src/lib/activity";
import { protoFields, readHarnessLogs } from "../src/lib/harness-logs";
import { analyzeWrapped } from "../src/lib/wrapped/analyze";
import { collectWrappedData, type PromptEvent, type Turn, type UsageEvent } from "../src/lib/wrapped/collect";
import { renderCardSvg } from "../src/lib/wrapped/cards";
import { buildStory, coverageNotes } from "../src/lib/wrapped/story";
import { resetTestHome, TEST_HOME } from "./helpers";

const AT = new Date(2026, 5, 15, 12).getTime();
const YEAR = new Date(2026, 0, 1).getTime();
const REPO = join(TEST_HOME, "work", "app");
const lines = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n") + "\n";

async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

// Just enough protobuf to write what agy writes.
function varint(n: number): number[] {
  const out: number[] = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return [...out, n];
}
type Field = [number, number | string | Buffer];
const proto = (...fields: Field[]): Buffer => Buffer.concat(fields.map(([id, value]) => {
  if (typeof value === "number") return Buffer.from([...varint(id * 8), ...varint(value)]);
  const bytes = Buffer.from(value as string);
  return Buffer.concat([Buffer.from([...varint(id * 8 + 2), ...varint(bytes.length)]), bytes]);
}));
const stepMeta = (at: number, ...more: Field[]) => proto([1, proto([1, Math.floor(at / 1000)], [2, 5_000_000])], ...more);
const usageOf = (input: number, output: number, cacheRead: number, id: string) => proto([1, 1532], [2, input], [3, output], [5, cacheRead], [11, id]);

interface Conversation { id: string; parent?: string; steps: Array<[type: number, meta: Buffer]>; calls: Array<[steps: number[], model: string, usage: Buffer]> }

async function writeAgy(root: string, conversations: Conversation[], history: unknown[]): Promise<void> {
  await mkdir(join(root, "conversations"), { recursive: true });
  await write(join(root, "history.jsonl"), lines(history));
  const summaries = new Database(join(root, "conversation_summaries.db"));
  summaries.exec("CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, workspace_uris text, parent_conversation_id text)");
  for (const c of conversations) {
    summaries.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)").run(c.id, JSON.stringify([pathToFileURL(REPO).href]), c.parent ?? "");
    const db = new Database(join(root, "conversations", `${c.id}.db`));
    db.exec("CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer, metadata blob)");
    db.exec("CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob)");
    c.steps.forEach(([type, meta], i) => db.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(i, type, meta));
    c.calls.forEach(([steps, model, usage], i) => db.prepare("INSERT INTO gen_metadata VALUES (?, ?)")
      .run(i, proto([2, Buffer.from(steps.flatMap(varint))], [1, proto([4, usage], [19, model])])));
    db.close();
  }
  summaries.close();
}

const agyHome = () => join(TEST_HOME, ".gemini", "antigravity-cli");

async function writeFixtures(): Promise<void> {
  await mkdir(REPO, { recursive: true });
  const typed: Conversation = {
    id: "conv-typed",
    steps: [
      [14, stepMeta(AT)],
      [15, stepMeta(AT + 1000)],
      [132, stepMeta(AT + 2000)],
      [132, stepMeta(AT + 3000)],
      [15, stepMeta(AT + 60_000)],
      [23, stepMeta(AT + 61_000, [9, usageOf(40, 10, 0, "r-compact")])],
    ],
    calls: [
      [[1, 2, 3], "gemini-4-neon-control", usageOf(100, 20, 0, "r1")],
      [[4], "gemini-4-neon", usageOf(10, 5, 300, "r2")],
    ],
  };
  await writeAgy(agyHome(), [
    typed,
    // A fork carries a copy of the first call.
    { id: "conv-z-fork", steps: [[14, stepMeta(AT)], [15, stepMeta(AT + 1000)]], calls: [[[1], "gemini-4-neon", usageOf(100, 20, 0, "r1")]] },
    { id: "conv-helper", parent: "conv-typed", steps: [[15, stepMeta(AT + 5000)]], calls: [[[0], "gemini-4-neon", usageOf(7, 0, 0, "r3")]] },
  ], [
    { display: "fix the build", timestamp: AT, workspace: REPO, conversationId: "conv-typed" },
    { display: "/usage", timestamp: AT + 1, workspace: REPO, type: "slash_command" },
  ]);
  // The private directory an alias runs agy in.
  await writeAgy(join(TEST_HOME, ".claude-profiles", "cliproxy-x", "agy-native", "antigravity-cli"),
    [{ id: "conv-alias", steps: [[15, stepMeta(AT)]], calls: [[[0], "gemini-4-neon", usageOf(1000, 0, 0, "r4")]] }], []);

  const cursor = join(TEST_HOME, ".grok", "agent-host", "sessions");
  const spent = (input: number, output: number, cached: number) => ({ inputTokens: input, outputTokens: output, cachedReadTokens: cached, cacheCreationTokens: 0, reasoningTokens: output, totalTokens: input + output });
  await write(join(cursor, "cur-1", "usage.json"), JSON.stringify({
    session: { ...spent(150, 15, 90) },
    turns: [
      { endedAt: "2026-06-15T03:00:00.123456+00:00", modelUsage: { "grok-4.7": spent(100, 10, 60) } },
      { endedAt: "2026-06-15T04:00:00.123456+00:00", modelUsage: { "grok-4.7": spent(50, 5, 30) } },
      { endedAt: "2025-06-15T04:00:00.123456+00:00", modelUsage: { "grok-4.7": spent(9999, 0, 0) } },
    ],
  }));
  await write(join(cursor, "cur-1", "meta.json"), JSON.stringify({ workspacePaths: [REPO] }));
  await write(join(cursor, "cur-script", "grok-headless"), "");
  const folder = join(TEST_HOME, ".grok", "sessions", encodeURIComponent(REPO));
  await write(join(folder, "prompt_history.jsonl"), lines([
    { timestamp: "2026-06-15T02:59:00.000Z", session_id: "cur-1", prompt: "review this", is_bash: false },
    { timestamp: "2026-06-15T02:59:00.000Z", session_id: "cur-script", prompt: "from a script", is_bash: false },
  ]));

  const usage = { inputTokens: 200, outputTokens: 20, totalTokens: 220 };
  const answer = { type: "function_call", timestamp: AT + 1000, sessionId: "cb-1", cwd: REPO, message: { usage: { cache_read_input_tokens: 150 } }, providerData: { messageId: "m1", model: "glm-5.3-flash", usage } };
  await write(join(TEST_HOME, ".claudex-switch", "cliproxyapi", "p1", "codebuddy-native", "projects", "app", "cb-1.jsonl"), lines([
    { type: "message", role: "user", timestamp: AT - 1, sessionId: "cb-1", cwd: REPO, content: [{ type: "input_text", text: "<context/>" }], providerData: { skipRun: true } },
    { type: "message", role: "user", timestamp: AT, sessionId: "cb-1", cwd: REPO, content: [{ type: "input_text", text: "rename it" }], providerData: {} },
    answer, answer,
  ]));
  await write(join(TEST_HOME, ".workbuddy-ai", "projects", "chat", "cb-2.jsonl"), lines([
    { type: "message", role: "user", timestamp: AT, sessionId: "cb-2", cwd: REPO, content: [{ type: "input_text", text: "<system-reminder>x</system-reminder><user_query>sum it up</user_query>" }], providerData: {} },
  ]));
}

async function read(since = YEAR) {
  const usage: UsageEvent[] = [];
  const prompts: PromptEvent[] = [];
  const turns: Turn[] = [];
  const warnings: string[] = [];
  await readHarnessLogs(since, { usage: (u) => usage.push(u), prompt: (p) => prompts.push(p), turn: (t) => turns.push(t), warn: (w) => warnings.push(w) });
  const of = (tool: string) => usage.filter((u) => u.tool === tool).sort((a, b) => a.at - b.at || b.tokens - a.tokens);
  return { of, usage, prompts, turns, warnings };
}

describe("history of Antigravity, Cursor and CodeBuddy", () => {
  beforeEach(async () => {
    await resetTestHome();
    delete process.env.GROK_HOME;
    delete process.env.CODEBUDDY_CONFIG_DIR;
  });

  test("agy: every model call once, compaction included, in its own and each alias's directory", async () => {
    await writeFixtures();
    const { of, turns, prompts } = await read();
    const agy = of("antigravity");
    expect(agy.map((u) => u.tokens).sort((a, b) => a - b)).toEqual([7, 50, 120, 315, 1000]);
    expect(agy.find((u) => u.tokens === 315)).toMatchObject({ cacheRead: 300, at: AT + 60_005, session: "conv-typed", cwd: REPO });
    // The experiment arm in a model id is not another model.
    expect(new Set(agy.map((u) => u.model))).toEqual(new Set(["gemini-4-neon"]));
    // A helper conversation is not a session of the user's.
    expect(agy.find((u) => u.tokens === 7)!.session).toBeNull();
    expect(turns.filter((t) => t.tool === "antigravity")).toEqual([{ tool: "antigravity", at: AT + 5, steps: 2, durationMs: 61_000 }]);
    expect(prompts.filter((p) => p.tool === "antigravity").map((p) => p.text)).toEqual(["fix the build"]);
  });

  test("Cursor: each turn's own figures, prompts without scripted runs", async () => {
    await writeFixtures();
    const { of, prompts } = await read();
    expect(of("cursor")).toEqual([
      { tool: "cursor", at: Date.parse("2026-06-15T03:00:00.123Z"), tokens: 110, cacheRead: 60, model: "grok-4.7", session: "cur-1", cwd: REPO },
      { tool: "cursor", at: Date.parse("2026-06-15T04:00:00.123Z"), tokens: 55, cacheRead: 30, model: "grok-4.7", session: "cur-1", cwd: REPO },
    ]);
    expect(prompts.filter((p) => p.tool === "cursor")).toMatchObject([{ text: "review this", cwd: REPO }]);
  });

  test("CodeBuddy: aliases and the desktop app, each answer once, typed text only", async () => {
    await writeFixtures();
    const { of, prompts, turns } = await read();
    expect(of("codebuddy")).toEqual([{ tool: "codebuddy", at: AT + 1000, tokens: 220, cacheRead: 150, model: "glm-5.3-flash", session: "cb-1", cwd: REPO }]);
    expect(prompts.filter((p) => p.tool === "codebuddy").map((p) => p.text).sort()).toEqual(["rename it", "sum it up"]);
    expect(turns.filter((t) => t.tool === "codebuddy" && t.steps > 0)).toMatchObject([{ steps: 2, durationMs: 1000 }]);
  });

  test("names what it could not count instead of reporting zero", async () => {
    await write(join(agyHome(), "conversations", "broken.db"), "not a database");
    await write(join(TEST_HOME, ".cursor", "chats", "h", "s", "store.db"), "");
    const { usage, warnings } = await read();
    expect(usage).toEqual([]);
    expect(warnings.sort()).toEqual(["antigravity-db-unreadable", "cursor-old-sessions"]);
    const report = analyzeWrapped(await collectWrappedData(2026), AT);
    const notes = coverageNotes(report, "en").join("\n");
    expect(notes).toContain("Could not read Antigravity's database");
    expect(notes).toContain("older Cursor CLI");
  });

  test("nothing installed: nothing read, nothing said", async () => {
    const { usage, prompts, turns, warnings } = await read();
    expect([usage, prompts, turns, warnings]).toEqual([[], [], [], []]);
  });

  test("reach the yearly report, its tools card and the 30-day trend", async () => {
    await writeFixtures();
    const report = analyzeWrapped(await collectWrappedData(2026), AT);
    expect(report.tokens.byTool).toEqual({ claude: 0, codex: 0, opencode: 0, antigravity: 1492, cursor: 165, codebuddy: 220 });
    expect(report.sessions.byTool).toMatchObject({ antigravity: 2, cursor: 1, codebuddy: 1 });
    const story = buildStory(report, "zh");
    const tools = story.findIndex((c) => c.id === "tools");
    const svg = renderCardSvg(story[tools]!, tools, story.length, "zh", 2026);
    for (const name of ["Antigravity", "Cursor", "CodeBuddy"]) expect(svg).toContain(name);

    const { days } = await computeActivity(AT + 3_600_000);
    expect(days[localDay(AT)]!.tokens).toBe(1492 + 165 + 220);
  });

  test("protobuf reader survives cut-off and random bytes", () => {
    expect(protoFields(proto([1, 300], [2, "hi"])).get(1)).toBe(300);
    expect(protoFields(proto([1, 5], [2, "hello"]).subarray(0, 5)).get(1)).toBe(5);
    for (let i = 0; i < 200; i++) protoFields(Buffer.from(Array.from({ length: i % 40 }, (_, k) => (i * 31 + k * 17) & 255)));
  });
});
