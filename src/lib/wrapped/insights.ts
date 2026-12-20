import type { WrappedData } from "./collect";

// The findings behind the story cards. Pure functions of WrappedData; each
// returns null when the data cannot support it, and the card is then left out
// rather than filled with a guess.

export interface Autonomy {
  turns: number;
  stepsMedian: number;
  stepsP90: number;
  durationMedianMs: number;
  durationP90Ms: number;
  longestMs: number;
  longestAt: number;
}

export interface Concurrency {
  peakSessions: number;
  peakAt: number;
  peakProjects: number;
  peakProjectsAt: number;
  /** Median sessions over the 5-minute slots in which any agent was working. */
  typical: number;
}

export interface Clocks {
  /** Prompts per local hour. */
  human: number[];
  /** Agent-working 5-minute session slots per local hour. */
  agent: number[];
  commits: number[];
  humanNightShare: number;
  agentNightShare: number;
}

export interface Phrases {
  top: Array<{ text: string; count: number }>;
  languages: { zh: number; en: number; ja: number; other: number };
  lengthMedian: number;
  /** The prompt sent latest into the night (00:00–04:59 counts as after 23:59). */
  latestAt: number | null;
}

export interface Burst {
  /** 0-based month whose added lines jumped. */
  month: number;
  ratio: number;
  before: number;
  after: number;
}

export interface Moments {
  biggestCodeDay: { day: string; added: number; repo: string | null } | null;
  biggestDeleteDay: { day: string; deleted: number } | null;
  mostEditedFile: { path: string; repo: string; commits: number } | null;
  busiestProjectsDay: { day: string; projects: number } | null;
  revived: { name: string; gapDays: number; back: string } | null;
  newProjects: string[];
}

export type PersonaId = "conductor" | "night-dispatcher" | "hands-off" | "midnight-hacker" | "marathoner" | "early-bird" | "builder";

export interface Insights {
  autonomy: Autonomy | null;
  concurrency: Concurrency | null;
  clocks: Clocks;
  cacheShare: { share: number; tokens: number } | null;
  phrases: Phrases;
  burst: Burst | null;
  moments: Moments;
  persona: PersonaId;
}

const SLOT_MS = 5 * 60_000;
const NIGHT_HOURS = 6; // 00:00–05:59
const LATE_HOURS = 5; // a prompt before 05:00 is still "last night"

export function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]!;
}

function localDay(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayDiff(a: string, b: string): number {
  return Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000);
}

const share = (part: number, total: number) => (total > 0 ? part / total : 0);

export function autonomyOf(data: WrappedData): Autonomy | null {
  const turns = data.turns.filter((t) => t.durationMs >= 0);
  if (turns.length < 20) return null;
  const longest = turns.reduce((best, t) => (t.durationMs > best.durationMs ? t : best));
  return {
    turns: turns.length,
    stepsMedian: quantile(turns.map((t) => t.steps), 0.5),
    stepsP90: quantile(turns.map((t) => t.steps), 0.9),
    durationMedianMs: quantile(turns.map((t) => t.durationMs), 0.5),
    durationP90Ms: quantile(turns.map((t) => t.durationMs), 0.9),
    longestMs: longest.durationMs,
    longestAt: longest.at,
  };
}

/** Agent activity as (session, 5-minute slot) pairs, with each session's project. */
function agentSlots(data: WrappedData): Map<number, Map<string, string | null>> {
  const slots = new Map<number, Map<string, string | null>>();
  const add = (at: number, session: string, cwd: string | null) => {
    const slot = Math.floor(at / SLOT_MS) * SLOT_MS;
    let sessions = slots.get(slot);
    if (!sessions) slots.set(slot, sessions = new Map());
    if (!sessions.has(session)) sessions.set(session, cwd ? data.projectOf[cwd] ?? null : null);
  };
  // Codex activity comes from pings: its database rows only carry a creation time.
  for (const u of data.usage) if (u.session && u.tool !== "codex") add(u.at, `${u.tool}:${u.session}`, u.cwd);
  for (const p of data.pings) add(p.at, `${p.tool}:${p.session}`, p.cwd);
  return slots;
}

export function concurrencyOf(data: WrappedData, slots = agentSlots(data)): Concurrency | null {
  if (slots.size < 12) return null;
  let peakSessions = 0;
  let peakAt = 0;
  let peakProjects = 0;
  let peakProjectsAt = 0;
  const counts: number[] = [];
  for (const [slot, sessions] of slots) {
    counts.push(sessions.size);
    if (sessions.size > peakSessions) [peakSessions, peakAt] = [sessions.size, slot];
    const projects = new Set([...sessions.values()].filter((p): p is string => p !== null)).size;
    if (projects > peakProjects) [peakProjects, peakProjectsAt] = [projects, slot];
  }
  return { peakSessions, peakAt, peakProjects, peakProjectsAt, typical: quantile(counts, 0.5) };
}

export function clocksOf(data: WrappedData, slots = agentSlots(data)): Clocks {
  const human = Array<number>(24).fill(0);
  const agent = Array<number>(24).fill(0);
  const commits = Array<number>(24).fill(0);
  for (const p of data.prompts) human[new Date(p.at).getHours()]!++;
  for (const [slot, sessions] of slots) agent[new Date(slot).getHours()]! += sessions.size;
  for (const c of data.commits) commits[c.hour]!++;
  const night = (hours: number[]) => share(hours.slice(0, NIGHT_HOURS).reduce((a, b) => a + b, 0), hours.reduce((a, b) => a + b, 0));
  return { human, agent, commits, humanNightShare: night(human), agentNightShare: night(agent) };
}

export function cacheShareOf(data: WrappedData): { share: number; tokens: number } | null {
  let tokens = data.codexCache.tokens;
  let cached = data.codexCache.cacheRead;
  for (const u of data.usage) {
    if (u.cacheRead === undefined) continue;
    tokens += u.tokens;
    cached += u.cacheRead;
  }
  return tokens >= 1_000_000 ? { share: share(cached, tokens), tokens } : null;
}

/** A typed prompt reduced to a comparable phrase, or null when it is not a short phrase. */
export function phraseOf(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.startsWith("!") || trimmed.includes("\n") || /\[Pasted|\[Image/i.test(trimmed)) return null;
  const phrase = trimmed.toLowerCase().replace(/[\s。．.!！?？，,~～…:：;；"'“”‘’]+$/u, "").replace(/\s+/g, " ");
  // Long prompts are tasks, not catchphrases; they also may hold private detail.
  if (!phrase || [...phrase].length > 12) return null;
  return phrase;
}

export function languageOf(text: string): keyof Phrases["languages"] {
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  if (/[a-z]/i.test(text)) return "en";
  return "other";
}

export function phrasesOf(data: WrappedData): Phrases {
  const counts = new Map<string, number>();
  const languages = { zh: 0, en: 0, ja: 0, other: 0 };
  const lengths: number[] = [];
  let latestAt: number | null = null;
  let latestKey = -1;
  for (const prompt of data.prompts) {
    const d = new Date(prompt.at);
    const minute = d.getHours() * 60 + d.getMinutes();
    const key = d.getHours() < LATE_HOURS ? minute + 1440 : minute;
    if (key > latestKey) [latestKey, latestAt] = [key, prompt.at];
    if (!prompt.text) continue;
    languages[languageOf(prompt.text)]++;
    lengths.push([...prompt.text.trim()].length);
    const phrase = phraseOf(prompt.text);
    if (phrase) counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
  }
  const top = [...counts]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([text, count]) => ({ text, count }));
  return { top, languages, lengthMedian: quantile(lengths, 0.5), latestAt };
}

/** The month whose added lines jumped most over the month before. */
export function burstOf(byMonth: Array<{ added: number }>, lastMonth: number): Burst | null {
  let best: Burst | null = null;
  for (let m = 1; m <= lastMonth; m++) {
    const before = byMonth[m - 1]!.added;
    const after = byMonth[m]!.added;
    if (before < 1000 || after < 5000) continue;
    const ratio = after / before;
    if (ratio >= 2 && (!best || ratio > best.ratio)) best = { month: m, ratio, before, after };
  }
  return best;
}

export function momentsOf(data: WrappedData): Moments {
  const added = new Map<string, number>();
  const addedByRepo = new Map<string, Map<string, number>>();
  const deleted = new Map<string, number>();
  const fileCommits = new Map<string, { path: string; repo: string; commits: number }>();
  const projectsByDay = new Map<string, Set<string>>();
  const daysByRepo = new Map<string, Set<string>>();
  const touch = (day: string, project: string) => {
    let set = projectsByDay.get(day);
    if (!set) projectsByDay.set(day, set = new Set());
    set.add(project);
  };
  for (const c of data.commits) {
    added.set(c.day, (added.get(c.day) ?? 0) + c.added);
    deleted.set(c.day, (deleted.get(c.day) ?? 0) + c.deleted);
    let perRepo = addedByRepo.get(c.day);
    if (!perRepo) addedByRepo.set(c.day, perRepo = new Map());
    perRepo.set(c.repo, (perRepo.get(c.repo) ?? 0) + c.added);
    touch(c.day, c.repo);
    let days = daysByRepo.get(c.repo);
    if (!days) daysByRepo.set(c.repo, days = new Set());
    days.add(c.day);
    for (const path of c.files) {
      const key = `${c.repo}\0${path}`;
      const entry = fileCommits.get(key) ?? { path, repo: c.repo, commits: 0 };
      entry.commits++;
      fileCommits.set(key, entry);
    }
  }
  for (const u of data.usage) {
    const project = u.cwd ? data.projectOf[u.cwd] : undefined;
    if (project) touch(localDay(u.at), project);
  }

  const max = <T>(entries: Iterable<[T, number]>): [T, number] | null => {
    let best: [T, number] | null = null;
    for (const e of entries) if (e[1] > 0 && (!best || e[1] > best[1])) best = e;
    return best;
  };
  const code = max(added);
  const del = max(deleted);
  const file = [...fileCommits.values()].sort((a, b) => b.commits - a.commits)[0];
  const busy = max([...projectsByDay].map(([day, set]) => [day, set.size] as [string, number]));

  let revived: Moments["revived"] = null;
  for (const [name, days] of daysByRepo) {
    const sorted = [...days].sort();
    for (let i = 1; i < sorted.length; i++) {
      const gap = dayDiff(sorted[i - 1]!, sorted[i]!);
      if (gap >= 45 && (!revived || gap > revived.gapDays)) revived = { name, gapDays: gap, back: sorted[i]! };
    }
  }
  const newProjects = [...daysByRepo.keys()]
    .filter((name) => (data.repoBorn[name] ?? "") >= `${data.year}-01-01`)
    .sort();

  const topRepo = code ? max(addedByRepo.get(code[0])!) : null;
  return {
    biggestCodeDay: code ? { day: code[0], added: code[1], repo: topRepo?.[0] ?? null } : null,
    biggestDeleteDay: del ? { day: del[0], deleted: del[1] } : null,
    mostEditedFile: file && file.commits >= 5 ? file : null,
    busiestProjectsDay: busy && busy[1] >= 2 ? { day: busy[0], projects: busy[1] } : null,
    revived,
    newProjects,
  };
}

export function personaOf(insights: Omit<Insights, "persona">, streakDays: number, peakHour: number | null): PersonaId {
  if ((insights.concurrency?.peakSessions ?? 0) >= 10) return "conductor";
  if (insights.clocks.agentNightShare >= 0.2 && insights.clocks.agentNightShare > insights.clocks.humanNightShare * 1.3) {
    return "night-dispatcher";
  }
  if ((insights.autonomy?.stepsMedian ?? 0) >= 10) return "hands-off";
  if (insights.clocks.humanNightShare >= 0.2) return "midnight-hacker";
  if (streakDays >= 60) return "marathoner";
  if (peakHour !== null && peakHour < 9) return "early-bird";
  return "builder";
}

export function insightsOf(
  data: WrappedData,
  code: { byMonth: Array<{ added: number }> },
  streakDays: number,
  peakHour: number | null,
  now: number,
): Insights {
  const slots = agentSlots(data);
  const lastMonth = new Date(now).getFullYear() === data.year ? new Date(now).getMonth() : 11;
  const base = {
    autonomy: autonomyOf(data),
    concurrency: concurrencyOf(data, slots),
    clocks: clocksOf(data, slots),
    cacheShare: cacheShareOf(data),
    phrases: phrasesOf(data),
    burst: burstOf(code.byMonth, lastMonth),
    moments: momentsOf(data),
  };
  return { ...base, persona: personaOf(base, streakDays, peakHour) };
}
