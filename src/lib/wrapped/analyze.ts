import { TOOLS, type Tool, type Warning, type WrappedData } from "./collect";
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
  };
  projects: Array<{ name: string; tokens: number; commits: number; added: number }>;
  days: Record<string, DayActivity>;
  activeDays: number;
  longestStreak: { days: number; from: string; to: string } | null;
  insights: Insights;
  warnings: Warning[];
}

export function localDay(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const byTool = (): Record<Tool, number> => ({ claude: 0, codex: 0, opencode: 0 });

/** Model ids without their release-date suffix (claude-…-20261101 → claude-…). */
export function modelName(model: string): string {
  return model.replace(/-\d{8}$/, "");
}

function coverageOf(days: Iterable<string>): Coverage {
  const sorted = [...new Set(days)].sort();
  return { from: sorted[0] ?? null, to: sorted[sorted.length - 1] ?? null, days: sorted.length };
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
  const sessions: Record<Tool, Set<string>> = { claude: new Set(), codex: new Set(), opencode: new Set() };
  const usageDays: Record<Tool, string[]> = { claude: [], codex: [], opencode: [] };
  for (const event of data.usage) {
    const day = localDay(event.at);
    tokensByTool[event.tool] += event.tokens;
    tokensByMonth[new Date(event.at).getMonth()]! += event.tokens;
    dayOf(day).tokens += event.tokens;
    usageDays[event.tool].push(day);
    if (event.session) sessions[event.tool].add(event.session);
    const name = modelName(event.model);
    const key = `${event.tool}\0${name}`;
    const model = models.get(key) ?? { model: name, tool: event.tool, tokens: 0 };
    model.tokens += event.tokens;
    models.set(key, model);
    const projectName = projectOf(event.cwd);
    if (projectName) project(projectName).tokens += event.tokens;
  }

  // Prompts.
  const promptsByTool = byTool();
  const promptsByHour = Array<number>(24).fill(0);
  const promptDays: Record<Tool, string[]> = { claude: [], codex: [], opencode: [] };
  for (const prompt of data.prompts) {
    const day = localDay(prompt.at);
    promptsByTool[prompt.tool]++;
    promptsByHour[new Date(prompt.at).getHours()]!++;
    dayOf(day).prompts++;
    promptDays[prompt.tool].push(day);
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

  const tokenPeak = peak(Object.entries(days).map(([d, a]) => [d, a.tokens] as [string, number]));
  const codePeak = peak(Object.entries(days).map(([d, a]) => [d, a.added] as [string, number]));
  const hourPeak = peak(promptsByHour.map((n, h) => [String(h), n] as [string, number]));

  const coverage = Object.fromEntries(
    TOOLS.map((tool) => [tool, coverageOf([...usageDays[tool], ...promptDays[tool]])]),
  ) as Record<Tool, Coverage>;

  return {
    year: data.year,
    generatedAt: new Date(now).toISOString(),
    coverage: { ...coverage, git: { ...coverageOf(data.commits.map((c) => c.day)), repos: data.repos.length } },
    tokens: {
      total: TOOLS.reduce((sum, tool) => sum + tokensByTool[tool], 0),
      byTool: tokensByTool,
      byMonth: tokensByMonth,
      topModels: [...models.values()].sort((a, b) => b.tokens - a.tokens).slice(0, 8),
      peakDay: tokenPeak ? { day: tokenPeak[0], tokens: tokenPeak[1] } : null,
    },
    sessions: {
      total: TOOLS.reduce((sum, tool) => sum + sessions[tool].size, 0),
      byTool: { claude: sessions.claude.size, codex: sessions.codex.size, opencode: sessions.opencode.size },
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
    },
    projects: [...projects.entries()]
      .map(([name, entry]) => ({ name, ...entry }))
      .sort((a, b) => b.tokens - a.tokens || b.added - a.added)
      .slice(0, 10),
    days,
    activeDays: active.length,
    longestStreak,
    insights: insightsOf(data, { byMonth: codeByMonth }, longestStreak?.days ?? 0, hourPeak ? Number(hourPeak[0]) : null, now),
    warnings: data.warnings,
  };
}
