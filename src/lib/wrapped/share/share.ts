// @ts-expect-error: Bun bundles these as text (the same source the pages inline).
import kitSource from "./kit.js" with { type: "text" };
// @ts-expect-error: as above.
import qrSource from "./vendor/qrcode.js" with { type: "text" };
import { TOOLS } from "../collect";
import { hasEstimate, type WrappedReport } from "../analyze";

// The public side of a report. The private report holds project names, paths
// and phrases; what may leave the machine is a ShareData object that the
// person assembled, field by field, from the ShareSource below. Every public
// output (card, PNG, share text, QR link, the public page) is drawn by the kit
// from ShareData alone.

export type ShareLang = "zh" | "en" | "ja";
export type Theme = "classic" | "mono" | "festive";
export type Ratio = "1:1" | "4:5" | "9:16";
export type TemplateId = "tokens" | "conductor" | "solo" | "engineer" | "growth" | "efficiency" | "fun" | "cluster" | "starter";

export interface ShareData {
  v: 1;
  year: number;
  lang: ShareLang;
  template: TemplateId;
  theme: Theme;
  ratio: Ratio;
  nick: string;
  title: string;
  stats: Array<{ id: string; value: number }>;
  qr: boolean;
  phrase?: { text: string; count: number };
  projects?: string[];
  topLang?: string;
  /** The token figures include an estimate; their labels say so. */
  estimated?: boolean;
}

export interface Kit {
  BRAND: string;
  COMMAND: string;
  SITE: string;
  THEMES: Theme[];
  RATIOS: Ratio[];
  LANGS: ShareLang[];
  STATS: Record<string, { fmt: string; zh: string; en: string; ja: string }>;
  TEMPLATES: Record<TemplateId, { stats: string[]; name: Record<ShareLang, string> }>;
  sanitize(input: unknown): ShareData | null;
  encode(input: unknown): string | null;
  decode(text: string): ShareData | null;
  shareUrl(data: ShareData): string | null;
  shareText(data: ShareData): string;
  render(data: ShareData): string;
  format(id: string, value: number, lang: ShareLang): string;
  size(data: ShareData): [number, number];
  fileName(data: ShareData, index?: number): string;
  qrImage(text: string, size: number): string;
  qrMatrix(text: string): boolean[][];
  cardTitle(data: ShareData): string;
}

/** Script text that defines `qrcode` and `WrappedKit` in a page. */
export const KIT_SCRIPT: string = `${qrSource}\n${kitSource}`;

let kit: Kit | null = null;
/** The kit under Node, from the very source the pages run. */
export function loadKit(): Kit {
  kit ??= new Function(`${KIT_SCRIPT}\nreturn WrappedKit(qrcode);`)() as Kit;
  return kit;
}

/** What a share card may be made of: figures, and the few strings the person can opt into. */
export interface ShareSource {
  year: number;
  values: Record<string, number>;
  phrase: { text: string; count: number } | null;
  projects: string[];
  topLang: string | null;
  estimated: boolean;
  /** Templates the data supports, best first. */
  templates: Array<{ id: TemplateId; score: number }>;
}

export function buildShareSource(report: WrappedReport): ShareSource {
  const i = report.insights;
  const values: Record<string, number> = {};
  const put = (id: string, value: number | null | undefined) => {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) values[id] = value;
  };
  put("tokens", report.tokens.total);
  put("models", report.tokens.modelCount);
  put("tools", TOOLS.filter((t) => report.tokens.byTool[t] > 0 || report.sessions.byTool[t] > 0).length);
  put("peakDay", report.tokens.peakDay?.tokens);
  put("peakAgents", i.concurrency?.peakSessions);
  put("steps", i.autonomy?.stepsMedian);
  put("longestRun", i.autonomy?.longestMs);
  put("turns", i.autonomy?.turns);
  put("sessions", report.sessions.total);
  put("prompts", report.prompts.total);
  put("projects", report.projectCount);
  put("newProjects", i.moments.newProjects.length);
  put("commits", report.code.commits);
  put("lines", report.code.added);
  put("deleted", report.code.deleted);
  put("repos", report.code.repos);
  put("days", report.activeDays);
  put("streak", report.longestStreak?.days);
  put("growth", i.burst?.ratio);
  if (report.prompts.total > 0) put("lateNight", report.prompts.lateNight / report.prompts.total);
  if (report.prompts.peakHour !== null) values.peakHour = report.prompts.peakHour;
  put("cacheShare", i.cacheShare?.share);
  const devices = report.devices ?? [];
  if (devices.length >= 2) {
    put("devices", devices.length);
    put("peakDevices", report.multi?.peakDevices);
    put("mainShare", devices[0]!.share);
  }
  const phrase = i.phrases.top[0] ?? null;
  const v = (id: string) => values[id] ?? 0;
  const scores: Record<TemplateId, number | null> = {
    cluster: v("devices") >= 2 ? 3 + Math.log2(v("devices")) : null,
    tokens: v("tokens") >= 1e7 ? Math.log10(v("tokens")) - 6 : null,
    conductor: v("peakAgents") >= 3 ? 4 + Math.log2(v("peakAgents") / Math.max(1, (i.concurrency?.typical ?? 1))) : null,
    engineer: v("lines") >= 2000 ? Math.log10(v("lines")) - 2.2 : null,
    solo: v("projects") >= 5 && v("commits") >= 30 ? 1 + Math.log2(v("projects") / 5) : null,
    growth: v("growth") >= 2 ? 3 + Math.log2(v("growth")) : null,
    efficiency: v("steps") >= 5 && v("turns") >= 20 ? 1 + v("steps") / 6 : null,
    fun: v("prompts") >= 50 ? (phrase && phrase.count >= 10 ? 2.4 : 1.4) + (v("lateNight") >= 0.2 ? 1 : 0) : null,
    starter: 0.5,
  };
  const templates = (Object.entries(scores) as Array<[TemplateId, number | null]>)
    .filter((e): e is [TemplateId, number] => e[1] !== null)
    .sort((a, b) => b[1] - a[1])
    .map(([id, score]) => ({ id, score: Math.round(score * 100) / 100 }));
  return {
    year: report.year,
    values,
    phrase: phrase ? { text: phrase.text, count: phrase.count } : null,
    projects: report.projects.filter((p) => p.name !== "~").map((p) => p.name).slice(0, 3),
    topLang: report.code.topLanguage,
    estimated: hasEstimate(report),
    templates,
  };
}

/** The stats a template shows by default: its own order, only figures the data has. */
export function templateStats(source: ShareSource, template: TemplateId, max = 5): string[] {
  const ids = loadKit().TEMPLATES[template].stats.filter((id) => id in source.values);
  return ids.slice(0, max);
}

export interface ShareChoices {
  lang: ShareLang;
  theme?: Theme;
  ratio?: Ratio;
  nick?: string;
  title?: string;
  stats?: string[];
  showProjects?: boolean;
  showPhrase?: boolean;
  qr?: boolean;
}

/** ShareData for one template: built from named fields, never by copying the report. */
export function shareFor(source: ShareSource, template: TemplateId, choices: ShareChoices): ShareData {
  const ids = (choices.stats ?? templateStats(source, template)).filter((id) => id in source.values);
  const data = loadKit().sanitize({
    v: 1,
    year: source.year,
    lang: choices.lang,
    template,
    theme: choices.theme ?? "classic",
    ratio: choices.ratio ?? "4:5",
    nick: choices.nick ?? "",
    title: choices.title ?? "",
    stats: ids.map((id) => ({ id, value: source.values[id] })),
    qr: choices.qr !== false,
    phrase: choices.showPhrase && template === "fun" && source.phrase ? source.phrase : undefined,
    projects: choices.showProjects ? source.projects : undefined,
    topLang: template === "engineer" ? source.topLang ?? undefined : undefined,
    estimated: source.estimated || undefined,
  });
  if (!data) throw new Error("share data rejected");
  return data;
}

/** Recommended templates, best first: the two or three the data tells best. */
export function recommended(source: ShareSource, count = 3): TemplateId[] {
  const ids = source.templates.map((t) => t.id);
  const real = ids.filter((id) => id !== "starter");
  return (real.length ? real : ["starter" as TemplateId]).slice(0, count);
}
