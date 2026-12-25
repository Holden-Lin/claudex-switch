import { TOOLS, type Tool } from "./collect";
import { hasEstimate, type WrappedReport } from "./analyze";
import type { PersonaId } from "./insights";
import { BRAND, REPO_TEXT, WRAPPED_COMMAND } from "./brand";

// The report as a story: one finding per card, the headline states the
// finding. Cards whose data is missing are skipped, never padded. Copy lives
// here in both languages; cards.ts only draws.

export type Lang = "zh" | "en";

export const TOOL_NAMES: Record<Tool, string> = {
  claude: "Claude Code", codex: "Codex", opencode: "OpenCode", antigravity: "Antigravity", cursor: "Cursor", codebuddy: "CodeBuddy",
};

export type Viz =
  | { kind: "stats"; items: Array<{ value: string; label: string }> }
  | { kind: "months"; values: number[]; highlight: number; labels: string[] }
  | { kind: "split"; items: Array<{ tool: Tool; label: string; value: string; share: number }> }
  | { kind: "bars"; items: Array<{ label: string; value: string; share: number; tool?: Tool; anon?: string }> }
  | { kind: "clock"; human: number[]; agent: number[]; humanLabel: string; agentLabel: string }
  | { kind: "big"; value: string; unit: string }
  | { kind: "phrases"; top: Array<{ text: string; count: string }>; languages: Array<{ label: string; share: number }> }
  | { kind: "tiles"; items: Array<{ value: string; label: string; sub?: string; anon?: string }> }
  | { kind: "persona"; title: string; tagline: string; facts: Array<{ value: string; label: string }> };

export interface Card {
  id: string;
  kicker: string;
  headline: string;
  /** The headline with project names replaced, when it names one. */
  headlineAnon?: string;
  viz?: Viz;
  body: string[];
  /** Which data and dates the card stands on. */
  note: string;
  /** Background gradient. */
  colors: [string, string];
  accent: string;
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_EN_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function fmtNum(n: number, lang: Lang): string {
  const fixed = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ""));
  if (lang === "zh") {
    if (n >= 1e8) return `${fixed(n / 1e8)} 亿`;
    if (n >= 1e4) return `${fixed(n / 1e4)} 万`;
    return Math.round(n).toLocaleString("en-US");
  }
  for (const [size, suffix] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]] as const) {
    if (n >= size) return `${fixed(n / size)}${suffix}`;
  }
  return Math.round(n).toLocaleString("en-US");
}

/** A count and its unit in Chinese: "292 万行", "5,000 行". */
function zhCount(formatted: string, unit: string): string {
  return /[万亿]$/.test(formatted) ? `${formatted}${unit}` : `${formatted} ${unit}`;
}

const pct = (share: number) => {
  const p = share * 100;
  return p >= 99.5 || p < 10 ? p.toFixed(1).replace(/\.0$/, "") : String(Math.round(p));
};

export function fmtDay(day: string, lang: Lang): string {
  const m = Number(day.slice(5, 7));
  const d = Number(day.slice(8, 10));
  return lang === "zh" ? `${m} 月 ${d} 日` : `${MONTHS_EN[m - 1]} ${d}`;
}

function fmtMonth(month: number, lang: Lang): string {
  return lang === "zh" ? `${month + 1} 月` : MONTHS_EN_LONG[month]!;
}

export function fmtTime(ms: number, lang: Lang): string {
  const d = new Date(ms);
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (lang === "en") return `${h % 12 || 12}:${mm} ${h < 12 ? "AM" : "PM"}`;
  const part = h < 6 ? "凌晨" : h < 12 ? "上午" : h < 14 ? "中午" : h < 18 ? "下午" : "晚上";
  return `${part} ${h > 12 ? h - 12 : h}:${mm}`;
}

export function fmtDuration(ms: number, lang: Lang): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return lang === "zh" ? `${Math.max(1, minutes)} 分钟` : `${Math.max(1, minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (lang === "zh") return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function dayCount(from: string, to: string): number {
  return Math.round((new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000) + 1;
}

/** Span of the AI tools' local history. */
function aiSpan(report: WrappedReport): { from: string; to: string; days: number } | null {
  const covered = TOOLS.map((t) => report.coverage[t]).filter((c) => c.from && c.to);
  if (!covered.length) return null;
  const from = covered.map((c) => c.from!).sort()[0]!;
  const to = covered.map((c) => c.to!).sort().at(-1)!;
  return { from, to, days: dayCount(from, to) };
}

/** Which machines the data came from and what merging removed. */
export function multiNote(report: WrappedReport, lang: Lang): string {
  const devices = report.devices ?? [];
  if (devices.length < 2) return "";
  const d = report.multi!.duplicates;
  const removed = d.sessions + d.commits + d.prompts > 0;
  return lang === "zh"
    ? `已合并 ${devices.length} 台设备的数据${removed ? `，排除了重复的 ${d.sessions} 个会话、${d.commits} 次提交` : ""}`
    : `Merged from ${devices.length} machines${removed ? `; ${d.sessions} duplicate sessions and ${d.commits} duplicate commits left out` : ""}`;
}

/** The lost periods that were (or were not) estimated; the longest three when there are more. */
function gapSpans(report: WrappedReport, lang: Lang, estimated: boolean): string {
  return report.claudeGaps.filter((gap) => !!gap.estimate === estimated)
    .sort((a, b) => b.prompts - a.prompts).slice(0, 3).sort((a, b) => a.from.localeCompare(b.from))
    .map((gap) => `${fmtDay(gap.from, lang)}–${fmtDay(gap.to, lang)}`).join(lang === "zh" ? "、" : ", ");
}

/** For cards whose figure is tokens: how much of it is estimated and why, and what is still missing. */
function gapNoteOf(report: WrappedReport, lang: Lang): string {
  const zh = lang === "zh";
  const range = estimateSpan(report.claudeEstimate, lang);
  const spans = gapSpans(report, lang, true);
  // The closing notes name every estimate; a card only one that matters to its total.
  const apps = appRanges(report).filter(([, e]) => e.high >= report.tokens.total / 100);
  const missing = gapSpans(report, lang, false);
  return [
    range && (zh
      ? `含估算约 ${range}：Claude Code 已清理 ${spans}的日志，这部分按提问数推算`
      : `includes an estimated ${range}: Claude Code deleted its logs for ${spans}, so that part is worked out from your prompts`),
    ...(apps.length ? [zh
      ? `含 ${apps.map(([tool, e]) => `${TOOL_NAMES[tool]} 估算约 ${estimateSpan(e, lang)}`).join("、")}：应用没有完整记录 token，按对话过程推算`
      : `includes an estimated ${apps.map(([tool, e]) => `${estimateSpan(e, lang)} for ${TOOL_NAMES[tool]}`).join(" and ")}, worked out from its sessions: the app keeps no full token record`] : []),
    missing && (zh ? `缺 Claude Code ${missing}的用量，实际更高` : `Claude Code usage for ${missing} is missing, so the real total is higher`),
  ].filter(Boolean).join(zh ? "；" : "; ");
}

/** Tools whose app keeps no full token record, and the range of what was worked out for them. */
function appRanges(report: WrappedReport): Array<[Tool, { low: number; high: number }]> {
  return TOOLS.flatMap((tool) => (report.appEstimates[tool] ? [[tool, report.appEstimates[tool]] as [Tool, { low: number; high: number }]] : []));
}

/** "280–490 亿" / "28B–49B", or null when there is no estimate. */
function estimateSpan(e: { low: number; high: number } | null, lang: Lang): string | null {
  if (!e) return null;
  const [low, high] = [fmtNum(e.low, lang), fmtNum(e.high, lang)];
  const unit = / ?[^\d.,\s]+$/.exec(high)?.[0] ?? "";
  // One unit is enough when both ends share it.
  return unit && low.endsWith(unit) && lang === "zh" ? `${low.slice(0, -unit.length)}–${high}` : `${low}–${high}`;
}

export function coverageNotes(report: WrappedReport, lang: Lang): string[] {
  const notes: string[] = [];
  const merged = multiNote(report, lang);
  if (merged) {
    notes.push(`${merged}${lang === "zh" ? "。口头禅只统计本机。" : ". Catchphrases count this machine only."}`);
    for (const device of report.devices!) {
      if (device.from && device.from > `${report.year}-02-28`) {
        notes.push(lang === "zh" ? `${device.kind} · ${device.label} 的记录从 ${fmtDay(device.from, lang)}开始。` : `${device.kind} · ${device.label} has history from ${fmtDay(device.from, lang)}.`);
      }
    }
  }
  if (report.note) notes.push(report.note);
  const late = (from: string | null) => from !== null && from > `${report.year}-01-31`;
  const claude = report.coverage.claude.from;
  if (report.claudeGaps.length) {
    const range = estimateSpan(report.claudeEstimate, lang);
    const lost = (estimated: boolean) => report.claudeGaps.filter((gap) => !!gap.estimate === estimated).reduce((sum, gap) => sum + gap.prompts, 0);
    const missing = gapSpans(report, lang, false);
    if (range) {
      notes.push(lang === "zh"
        ? `Claude Code 已自动清理 ${gapSpans(report, lang, true)}的会话日志。这些时段的 ${lost(true)} 次提问按你自己前后时段每次提问的用量估算，约 ${range} token，总数取中间值计入。`
        : `Claude Code has deleted its logs for ${gapSpans(report, lang, true)}. The ${lost(true)} prompts from then are estimated at your own usage per prompt around those dates: roughly ${range} tokens, counted in the total at the middle of that range.`);
    }
    if (missing) {
      notes.push(lang === "zh"
        ? `Claude Code 已自动清理 ${missing}的会话日志，这些时段的 ${lost(false)} 次提问没有 token 记录，实际用量更高。`
        : `Claude Code has deleted its logs for ${missing}: ${lost(false)} prompts from then have no token record, so real usage is higher.`);
    }
  } else if (late(claude)) {
    notes.push(lang === "zh"
      ? `Claude Code 默认只保留 30 天会话日志，它的用量从 ${fmtDay(claude!, lang)}算起。`
      : `Claude Code keeps 30 days of session logs by default, so its usage starts ${fmtDay(claude!, lang)}.`);
  }
  const starts = TOOLS.filter((tool) => tool !== "claude" && late(report.coverage[tool].from))
    .map((tool) => ({ name: TOOL_NAMES[tool], day: fmtDay(report.coverage[tool].from!, lang) }));
  if (starts.length === 1) {
    notes.push(lang === "zh" ? `本机的 ${starts[0]!.name} 记录从 ${starts[0]!.day}开始。` : `${starts[0]!.name} history on this machine starts ${starts[0]!.day}.`);
  } else if (starts.length) {
    const list = starts.map((s) => `${s.name} ${s.day}`);
    notes.push(lang === "zh" ? `本机其他工具的记录起点：${list.join("、")}。` : `Where the other tools' history on this machine starts: ${list.join(", ")}.`);
  }
  const zh = lang === "zh";
  for (const [tool, e] of appRanges(report)) {
    const range = estimateSpan(e, lang);
    if (tool === "cursor") {
      notes.push(zh
        ? `Cursor 编辑器每次提问只记录最后一次模型调用的 token。之前每一轮工具调用也要重读上下文，按轮数和上下文大小估算，约 ${range}，总数取中间值计入。`
        : `For each request the Cursor editor records only the last model call. The calls before it re-read the context too; from their number and the context's size they took roughly ${range} tokens, counted at the middle of that range.`);
    } else {
      notes.push(zh
        ? `${TOOL_NAMES[tool]} 应用加密保存对话。它的 token 按每个对话的步数估算，约 ${range}，总数取中间值计入；提问数没有计入。`
        : `The ${TOOL_NAMES[tool]} app encrypts its conversations. Its tokens are estimated from the steps of each: roughly ${range}, counted at the middle of that range. Its prompts are not counted.`);
    }
  }
  for (const warning of new Set(report.warnings)) {
    if (warning === "git-missing") {
      notes.push(zh ? "没找到 git，代码量没有统计。装好 git 后重新运行即可。" : "git was not found, so lines of code are not counted. Install git and run again.");
    } else if (warning === "codex-compressed-unreadable") {
      notes.push(zh
        ? "这个 Node 版本读不了 Codex 的压缩记录，Codex 的部分统计可能偏少。用 Node 22.15 以上版本运行可补全。"
        : "This Node version cannot read Codex's compressed logs, so some Codex figures may be low. Run with Node 22.15+ to include them.");
    } else if (warning === "cursor-old-sessions") {
      notes.push(zh
        ? "Cursor 旧版 CLI 的会话不记录 token，没有计入。"
        : "Sessions of older Cursor CLI versions have no token record and are not counted.");
    } else if (warning === "cursor-app-tokens") {
      notes.push(zh
        ? "Cursor 编辑器有些会话完全没有 token 记录，无从估算，没有计入，实际用量更高；会话数和提问数照常统计。"
        : "Some Cursor editor sessions have no token record at all to estimate from. They are left out, so its real usage is higher; sessions and prompts are counted as usual.");
    } else {
      const tool = TOOL_NAMES[warning.split("-")[0] as Tool];
      notes.push(zh
        ? `${tool} 的数据库没能读取，它的用量可能偏少。安装 sqlite3，或用 Node 22.13 以上版本运行即可。`
        : `Could not read ${tool}'s database, so its usage may be undercounted. Install sqlite3 or run with Node 22.13+.`);
    }
  }
  return notes;
}

const PERSONAS: Record<PersonaId, { zh: [string, string]; en: [string, string] }> = {
  conductor: {
    zh: ["AI 乐队指挥", "同一时刻，你指挥着 {peak} 个 AI。你写的已经不只是代码，而是调度。"],
    en: ["The Conductor", "At peak you ran {peak} AIs at once. You don't just write code anymore. You orchestrate it."],
  },
  "night-dispatcher": {
    zh: ["夜班调度员", "人睡了，代码没停。深夜里 {agentNight}% 的工作由 AI 完成。"],
    en: ["Night Shift Dispatcher", "You sleep, your code ships. {agentNight}% of the agents' work happened after midnight."],
  },
  "hands-off": {
    zh: ["放手型老板", "一句话交代，{steps} 步交付。你负责方向，AI 负责路。"],
    en: ["The Hands-off Boss", "One sentence in, {steps} steps out. You set the direction; the AI walks it."],
  },
  "midnight-hacker": {
    zh: ["深夜黑客", "{humanNight}% 的指令发生在午夜之后。键盘在夜里最响。"],
    en: ["The Midnight Hacker", "{humanNight}% of your prompts came after midnight."],
  },
  marathoner: {
    zh: ["长跑选手", "连续 {streak} 天，没有停过。"],
    en: ["The Marathoner", "{streak} days in a row. No days off."],
  },
  "early-bird": {
    zh: ["早起的鸟", "{hour} 点，你已经在和 AI 对话。"],
    en: ["The Early Bird", "By {hour}:00 you're already talking to your AI."],
  },
  builder: {
    zh: ["稳健建造者", "{days} 个活跃日，一砖一瓦。"],
    en: ["The Steady Builder", "{days} active days, one brick at a time."],
  },
};

export function personaText(report: WrappedReport, lang: Lang): { title: string; tagline: string } {
  const i = report.insights;
  if (report.activeDays === 0) {
    return lang === "zh"
      ? { title: "新手上路", tagline: "本机还没有 AI 编程记录。用 Claude Code、Codex 或其他支持的工具写点代码，再来看看。" }
      : { title: "Just Getting Started", tagline: "No AI coding history on this machine yet. Code with Claude Code, Codex or another supported tool, then come back." };
  }
  const [title, template] = PERSONAS[i.persona][lang];
  const values: Record<string, string> = {
    peak: String(i.concurrency?.peakSessions ?? 0),
    agentNight: pct(i.clocks.agentNightShare),
    humanNight: pct(i.clocks.humanNightShare),
    steps: String(i.autonomy?.stepsMedian ?? 0),
    streak: String(report.longestStreak?.days ?? 0),
    hour: String(report.prompts.peakHour ?? 0),
    days: String(report.activeDays),
  };
  return { title, tagline: template.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? "") };
}

const KICKERS: Record<string, { zh: string; en: string }> = {
  cover: { zh: "年度报告", en: "YEAR IN REVIEW" },
  months: { zh: "代码产量", en: "YOUR OUTPUT" },
  tools: { zh: "工具", en: "YOUR TOOLS" },
  scale: { zh: "分量", en: "THE SCALE" },
  devices: { zh: "开发集群", en: "YOUR MACHINES" },
  models: { zh: "模型", en: "YOUR MODELS" },
  project: { zh: "年度项目", en: "TOP PROJECT" },
  autonomy: { zh: "放手程度", en: "AUTONOMY" },
  concurrency: { zh: "并行", en: "PARALLEL AGENTS" },
  clock: { zh: "作息", en: "YOUR HOURS" },
  cache: { zh: "上下文", en: "CONTEXT" },
  phrases: { zh: "口头禅", en: "YOUR WORDS" },
  moments: { zh: "高光时刻", en: "MOMENTS" },
  persona: { zh: "年度称号", en: "YOUR TITLE" },
};

const PALETTE: Record<string, { colors: [string, string]; accent: string }> = {
  cover: { colors: ["#0b1026", "#3b1d6e"], accent: "#c4b5fd" },
  months: { colors: ["#04140f", "#0f5c4a"], accent: "#6ee7b7" },
  tools: { colors: ["#1a0c06", "#6b2a10"], accent: "#fdba74" },
  scale: { colors: ["#1a0610", "#8a2f4f"], accent: "#fecdd3" },
  devices: { colors: ["#0c0c0c", "#3a3a3a"], accent: "#fde68a" },
  models: { colors: ["#07122a", "#1d4f91"], accent: "#93c5fd" },
  project: { colors: ["#1c0726", "#6b1d5c"], accent: "#f0abfc" },
  autonomy: { colors: ["#04131f", "#0f4c75"], accent: "#7dd3fc" },
  concurrency: { colors: ["#220c05", "#8a3b12"], accent: "#fdba74" },
  clock: { colors: ["#03050f", "#1b2459"], accent: "#a5b4fc" },
  cache: { colors: ["#06160c", "#1f6b3a"], accent: "#86efac" },
  phrases: { colors: ["#22060f", "#7a1f3d"], accent: "#fda4af" },
  moments: { colors: ["#0c0c0c", "#3a3a3a"], accent: "#fde68a" },
  persona: { colors: ["#1f1200", "#8a5a00"], accent: "#fde68a" },
};

/** The report with no catchphrase in it, for cards written to files to share. */
export function withoutPhrases(report: WrappedReport): WrappedReport {
  return { ...report, insights: { ...report.insights, phrases: { ...report.insights.phrases, top: [] } } };
}

/** A novel of about 100,000 English words. */
const NOVEL_TOKENS = 130_000;
const NOVEL_METRES = 0.03;

/** How high the novels stack, against the tallest thing they pass. */
function stackText(metres: number, lang: Lang): string {
  const zh = lang === "zh";
  const height = metres >= 1000
    ? zh ? `${fmtNum(Math.round(metres / 1000), lang)} 公里` : `${fmtNum(Math.round(metres / 1000), lang)} km`
    : zh ? `${metres < 10 ? metres.toFixed(1) : Math.round(metres)} 米` : `${metres < 10 ? metres.toFixed(1) : Math.round(metres)} m`;
  const against = ([
    [400_000, "国际空间站的轨道", "the orbit of the Space Station"],
    [8_849, "珠穆朗玛峰", "Mount Everest"],
    [828, "世界最高的哈利法塔", "the Burj Khalifa, the world's tallest building"],
    [330, "埃菲尔铁塔", "the Eiffel Tower"],
    [93, "自由女神像", "the Statue of Liberty"],
    [5.5, "一头长颈鹿", "a giraffe"],
    [1.8, "一个人", "a person"],
  ] as const).find(([tall]) => metres > tall);
  if (!against) return zh ? `摞起来有 ${height}` : `Stacked up: ${height}`;
  return zh ? `摞起来有 ${height}，比${against[1]}还高` : `Stacked up: ${height}, taller than ${against[2]}`;
}

export function buildStory(report: WrappedReport, lang: Lang): Card[] {
  const zh = lang === "zh";
  const n = (v: number) => fmtNum(v, lang);
  const i = report.insights;
  const ai = aiSpan(report);
  const gap = gapNoteOf(report, lang) !== "";
  const gapNote = gapNoteOf(report, lang);
  const aiNote = ai
    ? report.devices && report.devices.length >= 2
      ? zh ? `基于 ${report.devices.length} 台设备 ${fmtDay(ai.from, lang)}–${fmtDay(ai.to, lang)} 的 AI 工具记录` : `From ${report.devices.length} machines' AI tool history, ${fmtDay(ai.from, lang)}–${fmtDay(ai.to, lang)}`
      : zh ? `基于本机 ${fmtDay(ai.from, lang)}–${fmtDay(ai.to, lang)} 的 AI 工具记录` : `From this machine's AI tool history, ${fmtDay(ai.from, lang)}–${fmtDay(ai.to, lang)}`
    : "";
  // For cards whose figure is tokens.
  const tokenNote = gapNote || aiNote;
  const gitNote = report.coverage.git.from
    ? zh ? `基于 git 记录，${fmtDay(report.coverage.git.from, lang)}–${fmtDay(report.coverage.git.to!, lang)}` : `From git, ${fmtDay(report.coverage.git.from, lang)}–${fmtDay(report.coverage.git.to!, lang)}`
    : "";
  // Three lines fit on a card: a gap in the token total matters more than the span of git.
  const totalsNote = gap ? tokenNote : [gitNote, aiNote].filter(Boolean).join(" · ");
  const cards: Card[] = [];
  const push = (id: keyof typeof PALETTE, card: Omit<Card, "id" | "colors" | "accent" | "kicker">) =>
    cards.push({ id, kicker: KICKERS[id]![lang], ...card, ...PALETTE[id]! });
  const code = report.code;
  const tokens = report.tokens.total;

  // Cover: the brand is the title, the year's totals are the figures.
  push("cover", {
    headline: zh ? "你的 AI 编程年度报告" : "Your year of coding with AI.",
    viz: {
      kind: "stats",
      items: [
        ...(code.added ? [{ value: `+${n(code.added)}`, label: zh ? "行代码" : "lines of code" }] : []),
        ...(tokens ? [{ value: n(tokens), label: "tokens" }] : []),
        { value: String(report.activeDays), label: zh ? "个活跃日" : "active days" },
        ...(report.prompts.total ? [{ value: n(report.prompts.total), label: zh ? "次提问" : "prompts" }] : []),
      ].slice(0, 4),
    },
    body: [],
    note: report.note ? `${gap ? tokenNote : aiNote}\n${report.note}` : totalsNote,
  });

  // Burst or biggest month.
  if (code.added > 0) {
    const byMonth = code.byMonth.map((m) => m.added);
    const burst = i.burst;
    const top = byMonth.indexOf(Math.max(...byMonth));
    push("months", burst
      ? {
        headline: zh
          ? `${fmtMonth(burst.month, lang)}，你的代码产量突然翻了 ${Math.round(burst.ratio)} 倍`
          : `In ${fmtMonth(burst.month, lang)}, your output jumped ${Math.round(burst.ratio)}×`,
        viz: { kind: "months", values: byMonth, highlight: burst.month, labels: zh ? byMonth.map((_, m) => String(m + 1)) : MONTHS_EN.map((m) => m[0]!) },
        body: [zh
          ? `${fmtMonth(burst.month - 1, lang)} +${zhCount(n(burst.before), "行")} → ${fmtMonth(burst.month, lang)} +${zhCount(n(burst.after), "行")}`
          : `${MONTHS_EN[burst.month - 1]} +${n(burst.before)} → ${MONTHS_EN[burst.month]} +${n(burst.after)} lines`],
        note: gitNote,
      }
      : {
        headline: zh ? `${fmtMonth(top, lang)}，是你最拼的一个月` : `${fmtMonth(top, lang)} was your biggest month`,
        viz: { kind: "months", values: byMonth, highlight: top, labels: zh ? byMonth.map((_, m) => String(m + 1)) : MONTHS_EN.map((m) => m[0]!) },
        body: [zh ? `这个月新增 ${zhCount(n(byMonth[top]!), "行")}` : `+${n(byMonth[top]!)} lines that month`],
        note: gitNote,
      });
  }

  // Tools.
  const toolsUsed = TOOLS.filter((t) => report.tokens.byTool[t] > 0).sort((a, b) => report.tokens.byTool[b] - report.tokens.byTool[a]);
  if (toolsUsed.length) {
    const lead = toolsUsed[0]!;
    const leadShare = report.tokens.byTool[lead] / tokens;
    push("tools", {
      headline: toolsUsed.length === 1
        ? zh ? `${n(tokens)} token，全部交给了 ${TOOL_NAMES[lead]}` : `${n(tokens)} tokens, all on ${TOOL_NAMES[lead]}`
        : zh ? `${TOOL_NAMES[lead]} 扛下了你 ${pct(leadShare)}% 的算力` : `${TOOL_NAMES[lead]} carried ${pct(leadShare)}% of your tokens`,
      viz: {
        kind: "split",
        items: toolsUsed.map((t) => ({ tool: t, label: TOOL_NAMES[t], value: n(report.tokens.byTool[t]), share: report.tokens.byTool[t] / tokens })),
      },
      body: [
        zh ? `${zhCount(n(report.sessions.total), "个会话")} · ${zhCount(n(report.prompts.total), "次提问")}` : `${n(report.sessions.total)} sessions · ${n(report.prompts.total)} prompts`,
      ],
      note: tokenNote,
    });
  } else if (report.sessions.total) {
    // No tool kept a token count (the Cursor editor often does not): compare sessions.
    const total = report.sessions.total;
    const used = TOOLS.filter((t) => report.sessions.byTool[t] > 0).sort((a, b) => report.sessions.byTool[b] - report.sessions.byTool[a]);
    const lead = used[0]!;
    const count = zhCount(n(total), "个会话");
    push("tools", {
      headline: used.length === 1
        ? zh ? `${count}，全部交给了 ${TOOL_NAMES[lead]}` : `${n(total)} sessions, all on ${TOOL_NAMES[lead]}`
        : zh ? `${TOOL_NAMES[lead]} 承担了你 ${pct(report.sessions.byTool[lead] / total)}% 的会话` : `${TOOL_NAMES[lead]} took ${pct(report.sessions.byTool[lead] / total)}% of your sessions`,
      viz: {
        kind: "split",
        items: used.map((t) => ({ tool: t, label: TOOL_NAMES[t], value: n(report.sessions.byTool[t]), share: report.sessions.byTool[t] / total })),
      },
      body: report.prompts.total ? [zh ? zhCount(n(report.prompts.total), "次提问") : `${n(report.prompts.total)} prompts`] : [],
      note: aiNote,
    });
  }

  // What the token total means: as novels, and how high they would stack.
  const novels = Math.round(tokens / NOVEL_TOKENS);
  if (novels >= 10) {
    push("scale", {
      headline: zh ? "这一年，AI 为你读写的文字，相当于" : "What your AI read and wrote for you this year equals",
      viz: { kind: "big", value: n(novels), unit: zh ? "本长篇小说" : "novels" },
      body: [stackText(novels * NOVEL_METRES, lang)],
      note: `${zh ? "一本按 13 万 token、3 厘米厚折算，AI 重读的上下文也计入" : "A novel taken as 130K tokens and 3 cm thick; context the AI re-read counts too"}\n${tokenNote}`,
    });
  }

  // Machines, when several were merged.
  const devices = report.devices ?? [];
  if (devices.length >= 2 && tokens > 0) {
    const lead = devices[0]!;
    const multi = report.multi!;
    // Cards name a machine by its kind only, never its host name: "Mac mini", "MacBook Pro 2".
    const seen = new Map<string, number>();
    const names = devices.map((d) => {
      const nth = (seen.get(d.kind) ?? 0) + 1;
      seen.set(d.kind, nth);
      return devices.filter((x) => x.kind === d.kind).length > 1 ? `${d.kind} ${nth}` : d.kind;
    });
    push("devices", {
      headline: zh
        ? `你的 AI 开发团队分布在 ${devices.length} 台设备上，${pct(lead.share)}% 的算力来自 ${lead.kind}`
        : `Your AI dev team ran on ${devices.length} machines; ${pct(lead.share)}% of the tokens came from the ${lead.kind}`,
      viz: { kind: "bars", items: devices.map((d, k) => ({ label: `${names[k]} · ${zh ? `${d.activeDays} 天` : `${d.activeDays} days`}`, value: n(d.tokens), share: d.tokens / lead.tokens })) },
      body: [multi.peakDevices >= 2
        ? zh
          ? `最多 ${multi.peakDevices} 台设备同时有 AI 在工作${multi.firstParallelDay ? `，第一次是 ${fmtDay(multi.firstParallelDay, lang)}` : ""}`
          : `Up to ${multi.peakDevices} machines had agents working at once${multi.firstParallelDay ? `, first on ${fmtDay(multi.firstParallelDay, lang)}` : ""}`
        : zh ? "各台设备轮流上阵，没有同时工作过" : "The machines took turns; never two at once"],
      note: [multiNote(report, lang), gapNote].filter(Boolean).join(zh ? "；" : "; "),
    });
  }

  // Models.
  const models = report.tokens.topModels.filter((m) => m.model !== "unknown").slice(0, 5);
  if (models.length >= 2) {
    const max = models[0]!.tokens;
    push("models", {
      headline: zh ? `你最常召唤的是 ${models[0]!.model}` : `Your go-to model: ${models[0]!.model}`,
      viz: { kind: "bars", items: models.map((m) => ({ label: m.model, value: n(m.tokens), share: m.tokens / max, tool: m.tool })) },
      body: [],
      note: tokenNote,
    });
  }

  // Main project.
  const projects = report.projects.filter((p) => p.tokens > 0 || p.added > 0).slice(0, 5);
  if (projects.length) {
    const byTokens = tokens > 0 && projects[0]!.tokens > 0;
    const lead = projects[0]!;
    const total = byTokens ? tokens : code.added;
    const leadShare = (byTokens ? lead.tokens : lead.added) / Math.max(1, total);
    const anon = (index: number) => (zh ? `项目 ${String.fromCharCode(65 + index)}` : `Project ${String.fromCharCode(65 + index)}`);
    const max = Math.max(...projects.map((p) => (byTokens ? p.tokens : p.added)));
    const leadLine = (name: string) => byTokens
      ? zh ? `一个 ${name}，吃掉了你 ${pct(leadShare)}% 的 AI 算力` : `${name} ate ${pct(leadShare)}% of your AI`
      : zh ? `${name} 拿走了你 ${pct(leadShare)}% 的代码` : `${name} took ${pct(leadShare)}% of your code`;
    push("project", {
      headline: leadLine(lead.name),
      headlineAnon: leadLine(anon(0)),
      viz: {
        kind: "bars",
        items: projects.map((p, index) => ({
          label: p.name,
          anon: anon(index),
          value: byTokens ? n(p.tokens) : `+${n(p.added)}`,
          share: (byTokens ? p.tokens : p.added) / max,
        })),
      },
      body: i.moments.newProjects.length
        ? [zh ? `今年新开了 ${i.moments.newProjects.length} 个项目` : `${i.moments.newProjects.length} new projects this year`]
        : [],
      note: byTokens ? tokenNote : gitNote,
    });
  }

  // Autonomy.
  if (i.autonomy) {
    const a = i.autonomy;
    push("autonomy", {
      headline: zh ? `你说一句话，AI 自己连干 ${a.stepsMedian} 步` : `One prompt from you. ${a.stepsMedian} steps from your AI.`,
      viz: { kind: "big", value: String(a.stepsMedian), unit: zh ? "步 / 每次提问（中位数）" : "steps per prompt (median)" },
      body: [
        zh ? `一成的提问，AI 会独自做 ${a.stepsP90} 步以上` : `1 in 10 prompts set off ${a.stepsP90}+ steps`,
        zh ? `最长的一次，它独自跑了 ${fmtDuration(a.longestMs, lang)}` : `Its longest solo run: ${fmtDuration(a.longestMs, lang)}`,
      ],
      note: report.claudeGaps.length ? tokenNote : aiNote,
    });
  }

  // Concurrency.
  if (i.concurrency && i.concurrency.peakSessions >= 3) {
    const c = i.concurrency;
    const day = fmtDay(localDayOf(c.peakAt), lang);
    push("concurrency", {
      headline: zh ? `${day}，你同时指挥了 ${c.peakSessions} 个 AI` : `On ${day}, you ran ${c.peakSessions} AI sessions at once`,
      viz: { kind: "big", value: String(c.peakSessions), unit: zh ? "个会话同时在跑" : "sessions running at once" },
      body: [
        ...(c.peakProjects >= 2 ? [zh ? `最多 ${c.peakProjects} 个项目同时推进` : `Up to ${c.peakProjects} projects moving at the same time`] : []),
        zh ? `平时同时开着 ${c.typical} 个` : `Usually ${c.typical} at a time`,
      ],
      note: aiNote,
    });
  }

  // Clocks.
  const clocks = i.clocks;
  if (report.prompts.total >= 20) {
    const nightShift = clocks.agentNightShare >= 0.1 && clocks.agentNightShare > clocks.humanNightShare * 1.3;
    push("clock", {
      headline: nightShift
        ? zh ? "你下线以后，AI 还在值夜班" : "You log off. Your agents don't."
        : zh ? `你最常在 ${report.prompts.peakHour} 点向 AI 提问` : `Your AI prime time: ${report.prompts.peakHour}:00`,
      viz: { kind: "clock", human: clocks.human, agent: clocks.agent, humanLabel: zh ? "你的提问" : "Your prompts", agentLabel: zh ? "AI 在工作" : "AI at work" },
      body: [zh
        ? `午夜到 6 点：你的提问占 ${pct(clocks.humanNightShare)}%，AI 工作占 ${pct(clocks.agentNightShare)}%`
        : `Midnight to 6 AM: ${pct(clocks.humanNightShare)}% of your prompts, ${pct(clocks.agentNightShare)}% of the AI's work`],
      note: aiNote,
    });
  }

  // Cache.
  if (i.cacheShare && i.cacheShare.share >= 0.5) {
    push("cache", {
      headline: zh ? `${pct(i.cacheShare.share)}% 的 token，是 AI 在重读上下文` : `${pct(i.cacheShare.share)}% of your tokens were AI re-reading context`,
      viz: { kind: "big", value: `${pct(i.cacheShare.share)}%`, unit: zh ? "来自缓存" : "from cache" },
      body: [zh
        ? `真正新读进去的，只有 ${pct(1 - i.cacheShare.share)}%`
        : `Only ${pct(1 - i.cacheShare.share)}% was new input or output`],
      note: aiNote,
    });
  }

  // Phrases.
  const p = i.phrases;
  const langTotal = p.languages.zh + p.languages.en + p.languages.ja;
  if (p.top.length || langTotal >= 20) {
    const languages = ([["zh", "中文"], ["en", "English"], ["ja", "日本語"]] as const)
      .map(([key, label]) => ({ label, share: p.languages[key] / Math.max(1, langTotal) }))
      .filter((l) => l.share >= 0.01);
    const topLang = [...languages].sort((a, b) => b.share - a.share)[0];
    push("phrases", {
      headline: p.top.length
        ? zh ? `你今年说得最多的是「${p.top[0]!.text}」` : `Your phrase of the year: “${p.top[0]!.text}”`
        : zh ? `你和 AI 说的 ${pct(topLang!.share)}% 是${topLang!.label}` : `${pct(topLang!.share)}% of your prompts were in ${topLang!.label}`,
      viz: { kind: "phrases", top: p.top.map((t) => ({ text: zh ? `「${t.text}」` : `“${t.text}”`, count: zh ? `${t.count} 次` : `×${t.count}` })), languages },
      body: [zh ? `一条提问的中位长度：${p.lengthMedian} 个字` : `Median prompt: ${p.lengthMedian} characters`],
      note: aiNote,
    });
  }

  // Moments.
  const m = i.moments;
  const tiles: Array<{ value: string; label: string; sub?: string; anon?: string }> = [];
  if (m.biggestCodeDay) tiles.push({ value: `+${n(m.biggestCodeDay.added)}`, label: zh ? "单日最多代码" : "Biggest code day", sub: fmtDay(m.biggestCodeDay.day, lang) });
  if (report.tokens.peakDay) tiles.push({ value: n(report.tokens.peakDay.tokens), label: zh ? "单日最多 token" : "Biggest token day", sub: fmtDay(report.tokens.peakDay.day, lang) });
  if (m.biggestDeleteDay && m.biggestDeleteDay.deleted >= 500) tiles.push({ value: `-${n(m.biggestDeleteDay.deleted)}`, label: zh ? "删得最狠的一天" : "Biggest cleanup", sub: fmtDay(m.biggestDeleteDay.day, lang) });
  if (m.mostEditedFile) {
    const file = m.mostEditedFile.path.split("/").pop()!;
    tiles.push({ value: zh ? `${m.mostEditedFile.commits} 次` : `${m.mostEditedFile.commits}×`, label: zh ? "改得最多的文件" : "Most edited file", sub: file, anon: zh ? "某个文件" : "a file" });
  }
  if (p.latestAt !== null && new Date(p.latestAt).getHours() < 5) tiles.push({ value: fmtTime(p.latestAt, lang), label: zh ? "最晚的一次提问" : "Latest prompt", sub: fmtDay(localDayOf(p.latestAt), lang) });
  if (m.busiestProjectsDay) tiles.push({ value: String(m.busiestProjectsDay.projects), label: zh ? "一天碰过的项目" : "Projects in one day", sub: fmtDay(m.busiestProjectsDay.day, lang) });
  if (m.revived) tiles.push({ value: zh ? `${m.revived.gapDays} 天` : `${m.revived.gapDays} days`, label: zh ? "沉寂后复活的项目" : "Dormant, then revived", sub: m.revived.name, anon: zh ? "某个项目" : "a project" });
  if (report.longestStreak && report.longestStreak.days >= 3) tiles.push({ value: zh ? `${report.longestStreak.days} 天` : `${report.longestStreak.days} days`, label: zh ? "最长连续活跃" : "Longest streak", sub: `${fmtDay(report.longestStreak.from, lang)}–${fmtDay(report.longestStreak.to, lang)}` });
  if (tiles.length >= 3) {
    push("moments", {
      headline: zh ? "这一年最极端的几个瞬间" : "Your year's most extreme moments",
      viz: { kind: "tiles", items: tiles.slice(0, 6) },
      body: [],
      note: totalsNote,
    });
  }

  // Persona: the year's name card, the one card worth sharing alone.
  const persona = personaText(report, lang);
  push("persona", {
    headline: zh ? "你的年度称号" : "Your title this year",
    viz: {
      kind: "persona",
      title: persona.title,
      tagline: persona.tagline,
      facts: [
        ...(code.added ? [{ value: `+${n(code.added)}`, label: zh ? "行代码" : "lines of code" }] : []),
        ...(tokens ? [{ value: n(tokens), label: "tokens" }] : []),
        { value: String(report.activeDays), label: zh ? "个活跃日" : "active days" },
        ...(i.concurrency && i.concurrency.peakSessions >= 3 ? [{ value: String(i.concurrency.peakSessions), label: zh ? "个会话同时在跑" : "sessions at once" }] : []),
        ...(i.autonomy ? [{ value: String(i.autonomy.stepsMedian), label: zh ? "步 / 每次提问" : "steps per prompt" }] : []),
        ...(p.top[0] ? [{ value: zh ? `「${p.top[0].text}」` : `“${p.top[0].text}”`, label: zh ? "年度口头禅" : "phrase of the year" }] : []),
      ].slice(0, 4),
    },
    body: [],
    note: "",
  });

  return cards;
}

function localDayOf(ms: number): string {
  const d = new Date(ms);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The year's three headline figures, for the share text and the terminal. */
export function topStats(report: WrappedReport, lang: Lang): Array<{ emoji: string; short: string; sentence: string }> {
  const zh = lang === "zh";
  const n = (v: number) => fmtNum(v, lang);
  const projects = report.projects.filter((p) => p.tokens > 0 || p.added > 0 || p.commits > 0).length;
  const est = !hasEstimate(report) ? "" : zh ? "（含估算）" : " (incl. estimate)";
  const stats: Array<{ emoji: string; short: string; sentence: string } | null> = [
    report.tokens.total > 0
      ? { emoji: "🤖", short: `${n(report.tokens.total)} token${zh ? "" : "s"}${est}`, sentence: zh ? `消耗了 ${n(report.tokens.total)} token${est}` : `${n(report.tokens.total)} tokens${est}` }
      : null,
    report.code.added > 0
      ? { emoji: "💻", short: zh ? zhCount(n(report.code.added), "行代码") : `${n(report.code.added)} lines`, sentence: zh ? `写下了 ${zhCount(n(report.code.added), "行代码")}` : `${n(report.code.added)} lines of code` }
      : null,
    report.activeDays > 0
      ? { emoji: "📅", short: zh ? `${report.activeDays} 个活跃日` : `${report.activeDays} active days`, sentence: zh ? `活跃了 ${report.activeDays} 天` : `${report.activeDays} active days` }
      : null,
    projects > 0
      ? { emoji: "🚀", short: zh ? `${projects} 个项目` : `${projects} projects`, sentence: zh ? `参与了 ${projects} 个项目` : `${projects} projects` }
      : null,
  ];
  return stats.filter((s) => s !== null).slice(0, 3);
}

/** Text to paste beside a shared card. No project names, paths or prompts. */
export function shareText(report: WrappedReport, lang: Lang): string {
  const zh = lang === "zh";
  const title = personaText(report, lang).title;
  const stats = topStats(report, lang).map((s) => `${s.emoji} ${s.sentence}`);
  return [
    zh ? `我的 ${report.year} AI 编程年度总结` : `My ${report.year} AI Coding Wrapped`,
    "",
    ...stats,
    ...(stats.length ? [""] : []),
    zh ? `我的年度称号是「${title}」。` : `My coding personality: ${title}`,
    "",
    zh ? "你也可以在本地生成自己的报告：" : "Get yours locally:",
    WRAPPED_COMMAND,
    REPO_TEXT,
  ].join("\n");
}

export interface Promo {
  kind: "multi-tool" | "single-tool" | "general";
  title: string;
  lines: string[];
}

/**
 * Which part of Claudex Switch fits this person, from the report alone: no
 * config, credential or account is read for it.
 */
export function promoOf(report: WrappedReport, lang: Lang): Promo {
  const zh = lang === "zh";
  const used = TOOLS.filter((t) => report.coverage[t].days > 0).sort((a, b) => report.coverage[b].days - report.coverage[a].days);
  if (used.length >= 2) {
    const names = used.map((t) => TOOL_NAMES[t]);
    return {
      kind: "multi-tool",
      title: zh ? `今年，你使用了 ${used.length} 种 AI 编程工具。` : `This year you used ${used.length} AI coding tools.`,
      lines: zh
        ? [`${names.join("、")}，何必分别管理？`, "在一个终端里切换账号、查看剩余额度、管理多个 AI 编程工具。"]
        : [`${names.join(", ")}: why manage them apart?`, "Switch accounts, check remaining quota and run all your AI coding tools from one terminal."],
    };
  }
  const only = used[0];
  if (only && report.coverage[only].days >= 20) {
    const days = report.coverage[only].days;
    const name = TOOL_NAMES[only];
    const pitch = only === "opencode"
      ? zh ? "Claudex Switch 可以在终端里切换 OpenCode 账号，查看 OpenCode Go 额度和使用趋势。" : "Claudex Switch switches OpenCode accounts and shows your OpenCode Go quota and usage trend in the terminal."
      : zh ? "Claudex Switch 可以直接在终端中展示账号额度和使用趋势。" : "Claudex Switch shows each account's quota and your usage trend right in the terminal.";
    return {
      kind: "single-tool",
      title: zh ? `今年，${name} 陪你写了 ${days} 天代码。` : `This year, ${name} coded with you on ${days} days.`,
      lines: [zh ? "想知道当前额度还剩多少、什么时候重置？" : "Want to know how much quota is left, and when it resets?", pitch],
    };
  }
  return {
    kind: "general",
    title: zh ? "想在明年看到更多自己的编程轨迹？" : "Want to see more of your coding year next time?",
    lines: [zh ? "Claudex Switch 提供多账号管理、额度查询和近期 AI 编程活动趋势。" : "Claudex Switch manages multiple accounts, checks quotas and shows your recent AI coding activity."],
  };
}

export const BRAND_LINE = (year: number) => `${BRAND} · ${year} Wrapped`;
