import { TOOLS, type Tool } from "./collect";
import type { WrappedReport } from "./analyze";
import type { PersonaId } from "./insights";

// The report as a story: one finding per card, the headline states the
// finding. Cards whose data is missing are skipped, never padded. Copy lives
// here in both languages; cards.ts only draws.

export type Lang = "zh" | "en";

export const TOOL_NAMES: Record<Tool, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };

export type Viz =
  | { kind: "stats"; items: Array<{ value: string; label: string }> }
  | { kind: "months"; values: number[]; highlight: number; labels: string[] }
  | { kind: "split"; items: Array<{ tool: Tool; label: string; value: string; share: number }> }
  | { kind: "bars"; items: Array<{ label: string; value: string; share: number; tool?: Tool; anon?: string }> }
  | { kind: "clock"; human: number[]; agent: number[]; humanLabel: string; agentLabel: string }
  | { kind: "big"; value: string; unit: string }
  | { kind: "phrases"; top: Array<{ text: string; count: string }>; languages: Array<{ label: string; share: number }> }
  | { kind: "tiles"; items: Array<{ value: string; label: string; sub?: string; anon?: string }> }
  | { kind: "persona"; title: string; tagline: string; facts: string[] };

export interface Card {
  id: string;
  kicker: string;
  headline: string;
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

export function detectLang(env: NodeJS.ProcessEnv = process.env): Lang {
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || "";
  return /^zh/i.test(locale) ? "zh" : "en";
}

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

export function coverageNotes(report: WrappedReport, lang: Lang): string[] {
  const notes: string[] = [];
  const late = (from: string | null) => from !== null && from > `${report.year}-01-31`;
  const claude = report.coverage.claude.from;
  if (late(claude)) {
    notes.push(lang === "zh"
      ? `Claude Code 默认只保留 30 天会话日志，它的用量从 ${fmtDay(claude!, lang)}算起。`
      : `Claude Code keeps 30 days of session logs by default, so its usage starts ${fmtDay(claude!, lang)}.`);
  }
  for (const tool of ["codex", "opencode"] as const) {
    const from = report.coverage[tool].from;
    if (late(from)) {
      notes.push(lang === "zh"
        ? `本机的 ${TOOL_NAMES[tool]} 记录从 ${fmtDay(from!, lang)}开始。`
        : `${TOOL_NAMES[tool]} history on this machine starts ${fmtDay(from!, lang)}.`);
    }
  }
  for (const warning of report.warnings) {
    const tool = warning.startsWith("codex") ? "Codex" : "OpenCode";
    notes.push(lang === "zh"
      ? `${tool} 的数据库没能读取，它的用量可能偏少。`
      : `Could not read ${tool}'s database; its usage may be undercounted.`);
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

const PALETTE: Record<string, { colors: [string, string]; accent: string }> = {
  cover: { colors: ["#0b1026", "#3b1d6e"], accent: "#c4b5fd" },
  months: { colors: ["#04140f", "#0f5c4a"], accent: "#6ee7b7" },
  tools: { colors: ["#1a0c06", "#6b2a10"], accent: "#fdba74" },
  models: { colors: ["#07122a", "#1d4f91"], accent: "#93c5fd" },
  project: { colors: ["#1c0726", "#6b1d5c"], accent: "#f0abfc" },
  autonomy: { colors: ["#04131f", "#0f4c75"], accent: "#7dd3fc" },
  concurrency: { colors: ["#220c05", "#8a3b12"], accent: "#fdba74" },
  clock: { colors: ["#03050f", "#1b2459"], accent: "#a5b4fc" },
  cache: { colors: ["#06160c", "#1f6b3a"], accent: "#86efac" },
  phrases: { colors: ["#22060f", "#7a1f3d"], accent: "#fda4af" },
  moments: { colors: ["#0c0c0c", "#3a3a3a"], accent: "#fde68a" },
  persona: { colors: ["#1f1200", "#8a5a00"], accent: "#fde68a" },
  summary: { colors: ["#0b1026", "#3b1d6e"], accent: "#c4b5fd" },
};

export function buildStory(report: WrappedReport, lang: Lang): Card[] {
  const zh = lang === "zh";
  const n = (v: number) => fmtNum(v, lang);
  const i = report.insights;
  const ai = aiSpan(report);
  const aiNote = ai
    ? zh ? `基于本机 ${fmtDay(ai.from, lang)}–${fmtDay(ai.to, lang)} 的 AI 工具记录` : `From this machine's AI tool history, ${fmtDay(ai.from, lang)}–${fmtDay(ai.to, lang)}`
    : "";
  const gitNote = report.coverage.git.from
    ? zh ? `基于 git 记录，${fmtDay(report.coverage.git.from, lang)}–${fmtDay(report.coverage.git.to!, lang)}` : `From git, ${fmtDay(report.coverage.git.from, lang)}–${fmtDay(report.coverage.git.to!, lang)}`
    : "";
  const kicker = `CLAUDEX WRAPPED ${report.year}`;
  const cards: Card[] = [];
  const push = (id: keyof typeof PALETTE, card: Omit<Card, "id" | "colors" | "accent" | "kicker"> & { kicker?: string }) =>
    cards.push({ id, kicker, ...card, ...PALETTE[id]! });
  const code = report.code;
  const tokens = report.tokens.total;

  // Cover.
  push("cover", {
    headline: code.added > 0
      ? zh ? `${report.year}，你和 AI 一起写下了 ${zhCount(n(code.added), "行")}代码` : `In ${report.year}, you and your AI wrote ${n(code.added)} lines of code`
      : tokens > 0
        ? zh ? `${report.year}，你和 AI 一起烧掉了 ${n(tokens)} token` : `In ${report.year}, you and your AI burned ${n(tokens)} tokens`
        : zh ? `${report.year}，你的 AI 编程年度报告` : `Your ${report.year} in AI coding`,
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
    note: [gitNote, aiNote].filter(Boolean).join(" · "),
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
      body: [zh ? `${zhCount(n(report.sessions.total), "个会话")} · ${zhCount(n(report.prompts.total), "次提问")}` : `${n(report.sessions.total)} sessions · ${n(report.prompts.total)} prompts`],
      note: aiNote,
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
      note: aiNote,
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
    push("project", {
      headline: byTokens
        ? zh ? `一个 ${lead.name}，吃掉了你 ${pct(leadShare)}% 的 AI 算力` : `${lead.name} ate ${pct(leadShare)}% of your AI`
        : zh ? `${lead.name} 拿走了你 ${pct(leadShare)}% 的代码` : `${lead.name} took ${pct(leadShare)}% of your code`,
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
      note: byTokens ? aiNote : gitNote,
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
      note: aiNote,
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
      viz: { kind: "phrases", top: p.top.map((t) => ({ text: t.text, count: zh ? `${t.count} 次` : `×${t.count}` })), languages },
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
      note: [gitNote, aiNote].filter(Boolean).join(" · "),
    });
  }

  // Persona.
  const persona = personaText(report, lang);
  push("persona", {
    headline: zh ? "你的年度称号是" : "Your title this year",
    viz: { kind: "persona", title: persona.title, tagline: persona.tagline, facts: [] },
    body: [],
    note: "",
  });

  // Summary to share.
  push("summary", {
    headline: persona.title,
    viz: {
      kind: "tiles",
      items: [
        ...(code.added ? [{ value: `+${n(code.added)}`, label: zh ? "行代码" : "lines of code" }] : []),
        ...(tokens ? [{ value: n(tokens), label: "tokens" }] : []),
        { value: String(report.activeDays), label: zh ? "活跃日" : "active days" },
        ...(i.autonomy ? [{ value: String(i.autonomy.stepsMedian), label: zh ? "步 / 每次提问" : "steps per prompt" }] : []),
        ...(i.concurrency ? [{ value: String(i.concurrency.peakSessions), label: zh ? "个 AI 同时在跑" : "AIs at once" }] : []),
        ...(p.top[0] ? [{ value: `「${p.top[0].text}」`, label: zh ? "年度口头禅" : "phrase of the year" }] : []),
      ].slice(0, 6),
    },
    body: [],
    note: zh ? "npx claudex-wrapped · 生成你的年度报告" : "npx claudex-wrapped · get yours",
  });

  return cards;
}

function localDayOf(ms: number): string {
  const d = new Date(ms);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
