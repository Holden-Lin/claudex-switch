import { TOOLS, type DeviceInfo, type Tool, type UsageEvent, type Warning, type WrappedData } from "./collect";
import { insightsOf, type Insights } from "./insights";

// Turns collected events into the numbers `wrapped` shows. Pure: no I/O, so
// tests feed it fixtures and the terminal / HTML renderers share one result.

export interface Coverage {
  /** First and last local day with data; null when the tool left nothing for this year. */
  from: string | null;
  to: string | null;
  days: number;
}

export interface DayActivity {
  tokens: number;
  prompts: number;
  commits: number;
  added: number;
}

export interface WrappedReport {
  year: number;
  generatedAt: string;
  coverage: Record<Tool, Coverage> & { git: Coverage & { repos: number } };
  tokens: {
    total: number;
    byTool: Record<Tool, number>;
    byMonth: number[];
    topModels: Array<{ model: string; tool: Tool; tokens: number }>;
    /** Distinct models used, all of them (topModels keeps the first eight). */
    modelCount: number;
    peakDay: { day: string; tokens: number } | null;
  };
  sessions: { total: number; byTool: Record<Tool, number> };
  prompts: {
    total: number;
    byTool: Record<Tool, number>;
    byHour: number[];
    /** Prompts sent between midnight and 5am. */
    lateNight: number;
    peakHour: number | null;
  };
  code: {
    commits: number;
    added: number;
    deleted: number;
    repos: number;
    byMonth: Array<{ commits: number; added: number; deleted: number }>;
    byHour: number[];
    peakDay: { day: string; added: number } | null;
    /** Language touched by the most counted files across the year's commits, from file extensions. */
    topLanguage: string | null;
  };
  /** Every project with tokens or commits this year (`projects` keeps the top ten). */
  projectCount: number;
  projects: Array<{ name: string; tokens: number; commits: number; added: number }>;
  days: Record<string, DayActivity>;
  activeDays: number;
  longestStreak: { days: number; from: string; to: string } | null;
  insights: Insights;
  warnings: Warning[];
  /** Stretches the user worked in Claude Code whose usage is lost: the logs were deleted. */
  claudeGaps: Array<{ from: string; to: string; prompts: number; /** What it probably used; null when there is too little to go by. */ estimate: { low: number; high: number } | null }>;
  /** Range of the estimated usage that `tokens`, `projects` and `devices` include (its geometric middle), rounded. */
  claudeEstimate: { low: number; high: number } | null;
  /** Per tool, the range of the usage worked out from its sessions because it records none; the total includes its middle. */
  appEstimates: Partial<Record<Tool, { low: number; high: number }>>;
  /** The person's own remark on the figures (`--note`), shown on the cover and with the notes. */
  note?: string;
  /** Present when several machines were merged: busiest (by tokens) first. */
  devices?: DeviceStat[];
  multi?: MultiDevice;
}

export interface DeviceStat extends DeviceInfo {
  tokens: number;
  /** Share of the year's tokens. */
  share: number;
  activeDays: number;
  sessions: number;
  from: string | null;
  to: string | null;
}

export interface MultiDevice {
  /** Most machines with an agent working in the same 5-minute slot. */
  peakDevices: number;
  peakAt: number | null;
  /** First day two machines had agents working at the same time. */
  firstParallelDay: string | null;
  duplicates: { tokens: number; sessions: number; commits: number; prompts: number };
}

/** Whether the token total takes in an estimate; labels then say so. */
export const hasEstimate = (report: Pick<WrappedReport, "claudeEstimate" | "appEstimates">): boolean =>
  report.claudeEstimate !== null || Object.keys(report.appEstimates).length > 0;

const SLOT_MS = 5 * 60_000;

/** Per-machine totals and how the machines overlapped. */
export function devicesOf(data: WrappedData): { devices: DeviceStat[]; multi: MultiDevice } | null {
  if (!data.devices || data.devices.length < 2) return null;
  const stats = new Map(data.devices.map((d) => [d.id, { ...d, tokens: 0, share: 0, activeDays: 0, sessions: 0, from: null as string | null, to: null as string | null, days: new Set<string>(), sessionIds: new Set<string>() }]));
  const add = (device: string | undefined, at: number) => {
    const s = device ? stats.get(device) : undefined;
    if (s) s.days.add(localDay(at));
    return s;
  };
  let total = 0;
  for (const u of data.usage) {
    const s = add(u.device, u.at);
    if (!s) continue;
    s.tokens += u.tokens;
    total += u.tokens;
    if (u.session) s.sessionIds.add(`${u.tool}:${u.session}`);
  }
  for (const p of data.prompts) add(p.device, p.at);
  for (const p of data.pings) if (p.tool !== "codex") add(p.device, p.at)?.sessionIds.add(`${p.tool}:${p.session}`);
  for (const c of data.commits) if (c.device) stats.get(c.device)?.days.add(c.day);
  // Which machines had an agent working in each 5-minute slot.
  const slots = new Map<number, Set<string>>();
  const mark = (device: string | undefined, at: number) => {
    if (!device) return;
    const slot = Math.floor(at / SLOT_MS);
    const set = slots.get(slot) ?? new Set<string>();
    set.add(device);
    slots.set(slot, set);
  };
  for (const u of data.usage) if (u.session) mark(u.device, u.at);
  for (const p of data.pings) mark(p.device, p.at);
  let peakDevices = 0;
  let peakAt: number | null = null;
  let firstParallelDay: string | null = null;
  for (const slot of [...slots.keys()].sort((a, b) => a - b)) {
    const n = slots.get(slot)!.size;
    if (n >= 2 && !firstParallelDay) firstParallelDay = localDay(slot * SLOT_MS);
    if (n > peakDevices) { peakDevices = n; peakAt = slot * SLOT_MS; }
  }
  const devices = [...stats.values()].map(({ days, sessionIds, ...s }) => {
    const sorted = [...days].sort();
    return { ...s, share: total ? s.tokens / total : 0, activeDays: days.size, sessions: sessionIds.size, from: sorted[0] ?? null, to: sorted[sorted.length - 1] ?? null };
  }).sort((a, b) => b.tokens - a.tokens || b.activeDays - a.activeDays);
  return { devices, multi: { peakDevices, peakAt, firstParallelDay, duplicates: data.duplicates ?? { tokens: 0, sessions: 0, commits: 0, prompts: 0 } } };
}

export function localDay(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const perTool = <T>(make: (tool: Tool) => T) => Object.fromEntries(TOOLS.map((tool) => [tool, make(tool)])) as Record<Tool, T>;
const byTool = () => perTool(() => 0);

/** Model ids without their release-date suffix (claude-…-20261101 → claude-…). */
export function modelName(model: string): string {
  return model.replace(/-\d{8}$/, "");
}

function coverageOf(days: Iterable<string>): Coverage {
  const sorted = [...new Set(days)].sort();
  return { from: sorted[0] ?? null, to: sorted[sorted.length - 1] ?? null, days: sorted.length };
}

// How the usage of a lost period is estimated: its prompts are still in Claude
// Code's prompt history, so they are multiplied by the person's own tokens per
// prompt on the nearest days that have both. A period between two known ones
// lies between their rates. With logs on one side only (most people: the last
// 30 days), the rate is carried back in time, and the low end allows for it
// having been smaller: in the real history this was checked on, tokens per
// prompt grew 7x in ten months, i.e. doubled every 3.5. The ends are always at
// least 2x apart, and it stays a rough figure: of six known stretches of that
// history hidden and estimated, four fell inside their range.
const RATE_DAYS = 30;
const RATE_MIN_DAYS = 5;
const RATE_MIN_PROMPTS = 30;
const RATE_DOUBLING_DAYS = 107;
const MIN_SPREAD = 2;

interface KnownDay { day: string; tokens: number; prompts: number }

/** Tokens per prompt over the first RATE_DAYS of `days`; null when that is too little to go by. */
function rateOf(days: KnownDay[]): number | null {
  const near = days.slice(0, RATE_DAYS);
  const prompts = near.reduce((sum, d) => sum + d.prompts, 0);
  return near.length >= RATE_MIN_DAYS && prompts >= RATE_MIN_PROMPTS ? near.reduce((sum, d) => sum + d.tokens, 0) / prompts : null;
}

/** Tokens the lost period probably took, from the days around it (`known` in date order). */
function estimateGap(gap: { from: string; to: string; prompts: number }, known: KnownDay[]): { low: number; high: number } | null {
  const range = (low: number, high: number) => {
    const widen = Math.max(1, Math.sqrt(MIN_SPREAD / (high / low)));
    return { low: gap.prompts * low / widen, high: gap.prompts * high * widen };
  };
  const before = rateOf(known.filter((d) => d.day < gap.from).reverse());
  const later = known.filter((d) => d.day > gap.to);
  const after = rateOf(later);
  if (before !== null && after !== null) return range(Math.min(before, after), Math.max(before, after));
  if (after !== null) {
    const middle = (Date.parse(gap.from) + Date.parse(gap.to)) / 2;
    const daysBack = (Date.parse(later[0]!.day) - middle) / 86_400_000;
    return range(after * 2 ** (-daysBack / RATE_DOUBLING_DAYS), after);
  }
  // Known only before: usage per prompt has probably not shrunk since.
  if (before !== null) {
    const daysOn = (Date.parse(gap.to) - Date.parse(gap.from)) / 2 / 86_400_000;
    return range(before, before * 2 ** (daysOn / RATE_DOUBLING_DAYS));
  }
  return null;
}

type Gap = WrappedReport["claudeGaps"][number];

/** Each machine's stretches of a week or more with Claude Code prompts but no usage, and what they probably used. */
function lostPeriods(data: Pick<WrappedData, "prompts" | "usage">): Array<Gap & { device: string }> {
  const machines = new Map<string, Map<string, KnownDay>>();
  const dayOn = (device: string | undefined, at: number) => {
    const days = machines.get(device ?? "") ?? new Map<string, KnownDay>();
    machines.set(device ?? "", days);
    const day = localDay(at);
    const entry = days.get(day) ?? { day, tokens: 0, prompts: 0 };
    days.set(day, entry);
    return entry;
  };
  for (const u of data.usage) if (u.tool === "claude") dayOn(u.device, u.at).tokens += u.tokens;
  for (const p of data.prompts) if (p.tool === "claude") dayOn(p.device, p.at).prompts++;

  const periods: Array<Gap & { device: string }> = [];
  for (const [device, byDay] of machines) {
    const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
    const known = days.filter((d) => d.tokens > 0 && d.prompts > 0);
    const lost: Gap[] = [];
    let run: Gap | null = null;
    for (const { day, tokens, prompts } of days) {
      if (tokens > 0) { run = null; continue; }
      if (!run) lost.push(run = { from: day, to: day, prompts: 0, estimate: null });
      run.to = day;
      run.prompts += prompts;
    }
    for (const gap of lost) {
      // A few prompts or a few days are not worth a note.
      if (gap.prompts < 50 || Date.parse(gap.to) - Date.parse(gap.from) < 6 * 86_400_000) continue;
      periods.push({ ...gap, device, estimate: estimateGap(gap, known) });
    }
  }
  return periods;
}

/** The lost periods in date order; those that overlap on two machines are one, unless only one could be estimated. */
export function claudeGapsOf(data: Pick<WrappedData, "prompts" | "usage">): WrappedReport["claudeGaps"] {
  const gaps: Gap[] = [];
  for (const { device: _device, ...run } of lostPeriods(data).sort((a, b) => a.from.localeCompare(b.from))) {
    const same = gaps.findLast((gap) => run.from <= gap.to && !gap.estimate === !run.estimate);
    if (!same) { gaps.push(run); continue; }
    if (run.to > same.to) same.to = run.to;
    same.prompts += run.prompts;
    if (same.estimate && run.estimate) same.estimate = { low: same.estimate.low + run.estimate.low, high: same.estimate.high + run.estimate.high };
  }
  return gaps;
}

const DAY_MS = 86_400_000;

/**
 * The estimated usage as events, one per prompt of a lost period, so it lands
 * on the prompt's own day, project and machine like recorded usage does. The
 * figure is the geometric middle of the range. Prompt history does not name
 * the model; the Claude signatures on that week's commits do (else "unknown").
 */
export function estimatedUsage(data: Pick<WrappedData, "prompts" | "usage" | "commits">): UsageEvent[] {
  const signed = new Map<string, Map<string, number>>();
  for (const c of data.commits) {
    if (!c.claudeModel) continue;
    const models = signed.get(localDay(c.at)) ?? new Map<string, number>();
    models.set(c.claudeModel, (models.get(c.claudeModel) ?? 0) + 1);
    signed.set(localDay(c.at), models);
  }
  const mixes = new Map<string, Array<[string, number]>>();
  const mixOn = (day: string): Array<[string, number]> => {
    const cached = mixes.get(day);
    if (cached) return cached;
    const noon = new Date(`${day}T12:00:00`).getTime();
    let mix: Array<[string, number]> = [["unknown", 1]];
    for (const reach of [3, 14]) {
      const counts = new Map<string, number>();
      for (let d = -reach; d <= reach; d++) for (const [model, n] of signed.get(localDay(noon + d * DAY_MS)) ?? []) counts.set(model, (counts.get(model) ?? 0) + n);
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      if (total) { mix = [...counts].map(([model, n]) => [model, n / total]); break; }
    }
    mixes.set(day, mix);
    return mix;
  };

  const events: UsageEvent[] = [];
  const periods = lostPeriods(data).filter((period) => period.estimate);
  if (!periods.length) return events;
  for (const p of data.prompts) {
    if (p.tool !== "claude") continue;
    const day = localDay(p.at);
    const period = periods.find((x) => x.device === (p.device ?? "") && day >= x.from && day <= x.to);
    if (!period) continue;
    const tokens = Math.sqrt(period.estimate!.low * period.estimate!.high) / period.prompts;
    for (const [model, part] of mixOn(day)) {
      events.push({ tool: "claude", at: p.at, tokens: tokens * part, model, session: null, cwd: p.cwd, ...(p.device ? { device: p.device } : {}) });
    }
  }
  return events;
}

/** The estimates together, to two figures; null when no lost period could be estimated. */
export function claudeEstimateOf(gaps: WrappedReport["claudeGaps"]): { low: number; high: number } | null {
  return sumRanges(gaps.flatMap((gap) => gap.estimate ?? []));
}

function sumRanges(known: Array<{ low: number; high: number }>): { low: number; high: number } | null {
  if (!known.length) return null;
  const round = (n: number, to: (x: number) => number) => {
    const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 1);
    return to(n / unit) * unit;
  };
  const sum = (key: "low" | "high") => known.reduce((total, e) => total + e[key], 0);
  return { low: round(sum("low"), Math.floor), high: round(sum("high"), Math.ceil) };
}

function peak<T extends string>(entries: Array<[T, number]>): [T, number] | null {
  let best: [T, number] | null = null;
  for (const entry of entries) if (entry[1] > 0 && (!best || entry[1] > best[1])) best = entry;
  return best;
}

function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y!, m! - 1, d! + 1, 12).getTime());
}

const LANGUAGE_OF: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  py: "Python", go: "Go", rs: "Rust", swift: "Swift", java: "Java", kt: "Kotlin", c: "C", h: "C",
  cc: "C++", cpp: "C++", hpp: "C++", cs: "C#", rb: "Ruby", php: "PHP", lua: "Lua", sql: "SQL",
  css: "CSS", scss: "CSS", vue: "Vue", svelte: "Svelte", dart: "Dart", zig: "Zig", sh: "Shell",
};

/** The language of the most file changes in the year's commits. */
export function topLanguageOf(commits: Array<{ files: string[] }>): string | null {
  const counts = new Map<string, number>();
  for (const commit of commits) {
    for (const file of commit.files) {
      const language = LANGUAGE_OF[file.slice(file.lastIndexOf(".") + 1).toLowerCase()];
      if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  for (const [language, count] of counts) if (!best || count > counts.get(best)!) best = language;
  return best;
}

export function analyzeWrapped(data: WrappedData, now = Date.now()): WrappedReport {
  const days: Record<string, DayActivity> = {};
  const dayOf = (key: string): DayActivity => (days[key] ??= { tokens: 0, prompts: 0, commits: 0, added: 0 });
  const projectOf = (cwd: string | null): string | null => (cwd ? data.projectOf[cwd] ?? null : null);
  const projects = new Map<string, { tokens: number; commits: number; added: number }>();
  const project = (name: string) => {
    let entry = projects.get(name);
    if (!entry) projects.set(name, entry = { tokens: 0, commits: 0, added: 0 });
    return entry;
  };

  // Tokens and sessions.
  const tokensByTool = byTool();
  const tokensByMonth = Array<number>(12).fill(0);
  const models = new Map<string, { model: string; tool: Tool; tokens: number }>();
  const sessions = perTool(() => new Set<string>());
  const usageDays = perTool((): string[] => []);
  const recorded = new Map<string, number>();
  const modelsUsed = new Set<string>();
  const count = (event: UsageEvent, estimated: boolean) => {
    const day = localDay(event.at);
    tokensByTool[event.tool] += event.tokens;
    tokensByMonth[new Date(event.at).getMonth()]! += event.tokens;
    dayOf(day).tokens += event.tokens;
    if (!estimated) {
      usageDays[event.tool].push(day);
      recorded.set(day, (recorded.get(day) ?? 0) + event.tokens);
      if (!event.range) modelsUsed.add(`${event.tool}\0${modelName(event.model)}`);
    }
    if (event.session) sessions[event.tool].add(event.session);
    const name = modelName(event.model);
    const key = `${event.tool}\0${name}`;
    const model = models.get(key) ?? { model: name, tool: event.tool, tokens: 0 };
    model.tokens += event.tokens;
    models.set(key, model);
    const projectName = projectOf(event.cwd);
    if (projectName) project(projectName).tokens += event.tokens;
  };
  for (const event of data.usage) count(event, false);
  const estimates = estimatedUsage(data);
  for (const event of estimates) count(event, true);

  // Prompts.
  const promptsByTool = byTool();
  const promptsByHour = Array<number>(24).fill(0);
  const promptDays = perTool((): string[] => []);
  for (const prompt of data.prompts) {
    const day = localDay(prompt.at);
    promptsByTool[prompt.tool]++;
    promptsByHour[new Date(prompt.at).getHours()]!++;
    dayOf(day).prompts++;
    promptDays[prompt.tool].push(day);
  }

  // Sessions known only by when they were active: the tool kept no token count.
  // (Codex threads are all in the usage already; their pings add times only.)
  for (const ping of data.pings) {
    if (ping.tool === "codex") continue;
    const day = localDay(ping.at);
    dayOf(day);
    usageDays[ping.tool].push(day);
    sessions[ping.tool].add(ping.session);
  }

  // Code.
  const codeByMonth = Array.from({ length: 12 }, () => ({ commits: 0, added: 0, deleted: 0 }));
  const codeByHour = Array<number>(24).fill(0);
  let added = 0;
  let deleted = 0;
  const reposWithCommits = new Set<string>();
  for (const commit of data.commits) {
    const month = codeByMonth[Number(commit.day.slice(5, 7)) - 1]!;
    month.commits++;
    month.added += commit.added;
    month.deleted += commit.deleted;
    codeByHour[commit.hour]!++;
    added += commit.added;
    deleted += commit.deleted;
    const day = dayOf(commit.day);
    day.commits++;
    day.added += commit.added;
    reposWithCommits.add(commit.repo);
    const entry = project(commit.repo);
    entry.commits++;
    entry.added += commit.added;
  }

  // Streak over days with any activity.
  const active = Object.keys(days).sort();
  let longestStreak: WrappedReport["longestStreak"] = null;
  let runStart = active[0];
  for (let i = 0; i < active.length; i++) {
    const day = active[i]!;
    if (i > 0 && nextDay(active[i - 1]!) !== day) runStart = day;
    const length = Math.round((new Date(`${day}T12:00:00`).getTime() - new Date(`${runStart}T12:00:00`).getTime()) / 86_400_000) + 1;
    if (!longestStreak || length > longestStreak.days) longestStreak = { days: length, from: runStart!, to: day };
  }

  // A record is a recorded one: an estimate spreads a period evenly over its prompts.
  const tokenPeak = peak([...recorded]);
  const codePeak = peak(Object.entries(days).map(([d, a]) => [d, a.added] as [string, number]));
  const hourPeak = peak(promptsByHour.map((n, h) => [String(h), n] as [string, number]));

  const coverage = perTool((tool) => coverageOf([...usageDays[tool], ...promptDays[tool]]));

  const claudeGaps = claudeGapsOf(data);

  return {
    year: data.year,
    generatedAt: new Date(now).toISOString(),
    coverage: { ...coverage, git: { ...coverageOf(data.commits.map((c) => c.day)), repos: data.repos.length } },
    tokens: {
      total: TOOLS.reduce((sum, tool) => sum + tokensByTool[tool], 0),
      byTool: tokensByTool,
      byMonth: tokensByMonth,
      topModels: [...models.values()].sort((a, b) => b.tokens - a.tokens).slice(0, 8),
      modelCount: modelsUsed.size,
      peakDay: tokenPeak ? { day: tokenPeak[0], tokens: tokenPeak[1] } : null,
    },
    sessions: {
      total: TOOLS.reduce((sum, tool) => sum + sessions[tool].size, 0),
      byTool: perTool((tool) => sessions[tool].size),
    },
    prompts: {
      total: data.prompts.length,
      byTool: promptsByTool,
      byHour: promptsByHour,
      lateNight: promptsByHour.slice(0, 5).reduce((a, b) => a + b, 0),
      peakHour: hourPeak ? Number(hourPeak[0]) : null,
    },
    code: {
      commits: data.commits.length,
      added,
      deleted,
      repos: reposWithCommits.size,
      byMonth: codeByMonth,
      byHour: codeByHour,
      peakDay: codePeak ? { day: codePeak[0], added: codePeak[1] } : null,
      topLanguage: topLanguageOf(data.commits),
    },
    projectCount: projects.size,
    projects: [...projects.entries()]
      .map(([name, entry]) => ({ name, ...entry }))
      .sort((a, b) => b.tokens - a.tokens || b.added - a.added)
      .slice(0, 10),
    days,
    activeDays: active.length,
    longestStreak,
    insights: insightsOf(data, { byMonth: codeByMonth }, longestStreak?.days ?? 0, hourPeak ? Number(hourPeak[0]) : null, now),
    warnings: data.warnings,
    claudeGaps,
    claudeEstimate: claudeEstimateOf(claudeGaps),
    appEstimates: Object.fromEntries(TOOLS.flatMap((tool) => {
      const range = sumRanges(data.usage.flatMap((u) => (u.tool === tool && u.range ? { low: u.range[0], high: u.range[1] } : [])));
      return range ? [[tool, range]] : [];
    })),
    ...(devicesOf(estimates.length ? { ...data, usage: data.usage.concat(estimates) } : data) ?? {}),
  };
}
