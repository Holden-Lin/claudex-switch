import chalk from "chalk";
import { TOOLS, type Tool } from "./collect";
import type { Coverage, WrappedReport } from "./analyze";

// Two views of one WrappedReport: a terminal summary and a self-contained HTML
// page (no network, no scripts from elsewhere) that can be opened, screenshot
// and shared. Every figure carries the window its data covers, because a
// tool's local history can be much shorter than the year.

export const TOOL_NAMES: Record<Tool, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const PROMO_COMMAND = "npx claudex-wrapped";

export function compact(n: number): string {
  const units: Array<[number, string]> = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [size, suffix] of units) {
    if (n >= size) {
      const value = n / size;
      return `${value >= 100 ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/, "")}${suffix}`;
    }
  }
  return String(Math.round(n));
}

const grouped = (n: number) => Math.round(n).toLocaleString("en-US");

function shortDate(day: string): string {
  return `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function range(coverage: Coverage): string {
  if (!coverage.from || !coverage.to) return "no data";
  return coverage.from === coverage.to ? shortDate(coverage.from) : `${shortDate(coverage.from)} – ${shortDate(coverage.to)}`;
}

/** Window of the AI-tool figures: the span of every tool that has data. */
function aiWindow(report: WrappedReport): Coverage {
  const covered = TOOLS.map((tool) => report.coverage[tool]).filter((c) => c.from && c.to);
  if (!covered.length) return { from: null, to: null, days: 0 };
  return {
    from: covered.map((c) => c.from!).sort()[0]!,
    to: covered.map((c) => c.to!).sort().at(-1)!,
    days: 0,
  };
}

/** Why a tool's history starts late, for tools whose data does not reach back to January. */
export function coverageNotes(report: WrappedReport): string[] {
  const notes: string[] = [];
  const lateStart = (c: Coverage) => c.from !== null && c.from > `${report.year}-01-31`;
  if (lateStart(report.coverage.claude)) {
    notes.push(`Claude Code keeps session logs for 30 days by default, so its token count starts ${shortDate(report.coverage.claude.from!)}.`);
  }
  for (const tool of ["codex", "opencode"] as const) {
    if (lateStart(report.coverage[tool])) {
      notes.push(`${TOOL_NAMES[tool]} history on this machine starts ${shortDate(report.coverage[tool].from!)}.`);
    }
  }
  return notes;
}

// ── Terminal ────────────────────────────────────────────────────────────────

export function renderTerminal(report: WrappedReport): string[] {
  const lines: string[] = [];
  const rule = (title: string, window: string) =>
    lines.push("", `  ${chalk.dim("──")} ${chalk.bold(title)} ${chalk.dim(`── ${window}`)}`);

  lines.push("", `  ${chalk.bold(`Claudex Wrapped ${report.year}`)}`);

  const code = report.code;
  rule("Code", `git, ${range(report.coverage.git)}`);
  if (code.commits) {
    lines.push(
      `  ${chalk.green(`+${grouped(code.added)}`)} ${chalk.red(`-${grouped(code.deleted)}`)} lines · ` +
        `${grouped(code.commits)} commits · ${code.repos} ${code.repos === 1 ? "repo" : "repos"}`,
    );
    const busiest = code.byMonth.reduce((best, m, i) => (m.added > code.byMonth[best]!.added ? i : best), 0);
    lines.push(chalk.dim(`  Busiest month ${MONTHS[busiest]}` +
      (code.peakDay ? ` · biggest day ${shortDate(code.peakDay.day)} (+${grouped(code.peakDay.added)})` : "")));
  } else {
    lines.push(chalk.dim("  No commits of yours found in the repos your AI tools worked in."));
  }

  rule("AI tools", `local history, ${range(aiWindow(report))}`);
  if (report.tokens.total || report.prompts.total) {
    lines.push(`  ${chalk.cyan(compact(report.tokens.total))} tokens · ${grouped(report.sessions.total)} sessions · ${grouped(report.prompts.total)} prompts`);
    for (const tool of TOOLS) {
      const tokens = report.tokens.byTool[tool];
      if (!tokens && !report.prompts.byTool[tool]) continue;
      lines.push(`  ${TOOL_NAMES[tool].padEnd(12)} ${compact(tokens).padStart(7)}  ${chalk.dim(range(report.coverage[tool]))}`);
    }
    const top = report.tokens.topModels[0];
    if (top) lines.push(chalk.dim(`  Top model ${top.model} (${compact(top.tokens)})`));
  } else {
    lines.push(chalk.dim("  No Claude Code, Codex or OpenCode history found on this machine."));
  }

  rule("Highlights", `${report.activeDays} active days`);
  if (report.longestStreak) {
    lines.push(`  Longest streak ${chalk.bold(`${report.longestStreak.days} days`)} ${chalk.dim(`(${shortDate(report.longestStreak.from)} – ${shortDate(report.longestStreak.to)})`)}`);
  }
  if (report.prompts.peakHour !== null) {
    lines.push(`  Most prompts at ${chalk.bold(hourLabel(report.prompts.peakHour))}` +
      (report.prompts.lateNight ? chalk.dim(` · ${grouped(report.prompts.lateNight)} sent between 00:00 and 05:00`) : ""));
  }
  const project = report.projects[0];
  if (project) lines.push(`  Top project ${chalk.bold(project.name)}`);

  for (const note of coverageNotes(report)) lines.push(chalk.dim(`  ⓘ ${note}`));
  return lines;
}

// ── HTML ────────────────────────────────────────────────────────────────────

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// Series slots follow the tool, never its rank (dataviz reference palette,
// first three slots: valid for every pair in light and dark).
const TOOL_SLOT: Record<Tool, number> = { codex: 1, claude: 2, opencode: 3 };

/** A bar with rounded data end (top) and square baseline. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function niceMax(max: number): number {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * pow >= max) return step * pow;
  return 10 * pow;
}

/** Single-series column chart; one direct label on the tallest bar. */
function columnChart(values: number[], labels: string[], tips: string[], color: string, format: (n: number) => string, width = 640): string {
  const height = 180;
  const left = 44;
  const bottom = 22;
  const top = 18;
  const plotH = height - bottom - top;
  const slot = (width - left) / values.length;
  const barW = Math.max(4, slot - 2);
  const max = niceMax(Math.max(...values));
  const peakIndex = values.indexOf(Math.max(...values));
  const parts: string[] = [];
  for (const tick of [0, 0.5, 1]) {
    const y = top + plotH - tick * plotH;
    parts.push(`<line x1="${left}" x2="${width}" y1="${y}" y2="${y}" class="${tick === 0 ? "axis" : "grid"}"/>`);
    parts.push(`<text x="${left - 6}" y="${y + 4}" class="tick" text-anchor="end">${esc(format(max * tick))}</text>`);
  }
  values.forEach((value, i) => {
    const x = left + i * slot + (slot - barW) / 2;
    const h = (value / max) * plotH;
    const y = top + plotH - h;
    if (value > 0) parts.push(`<path d="${barPath(x, y, barW, h)}" fill="${color}"/>`);
    parts.push(`<rect x="${left + i * slot}" y="${top}" width="${slot}" height="${plotH}" class="hit" data-tip="${esc(tips[i]!)}"/>`);
    if (labels[i]) parts.push(`<text x="${x + barW / 2}" y="${height - 6}" class="tick" text-anchor="middle">${esc(labels[i]!)}</text>`);
    if (i === peakIndex && value > 0) {
      parts.push(`<text x="${x + barW / 2}" y="${y - 5}" class="label" text-anchor="middle">${esc(format(value))}</text>`);
    }
  });
  return `<svg viewBox="0 0 ${width} ${height}" role="img">${parts.join("")}</svg>`;
}

/** Year calendar, Monday-first weeks; intensity is a one-hue ramp of `color`. */
function heatmap(report: WrappedReport, value: (day: string) => number, color: string, tip: (day: string) => string): string {
  const cell = 11;
  const gap = 2;
  const start = new Date(report.year, 0, 1, 12);
  const offset = (start.getDay() + 6) % 7;
  const values: Array<{ day: string; value: number; col: number; row: number }> = [];
  for (let i = 0; ; i++) {
    const date = new Date(report.year, 0, 1 + i, 12);
    if (date.getFullYear() !== report.year) break;
    const day = `${report.year}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    values.push({ day, value: value(day), col: Math.floor((i + offset) / 7), row: (i + offset) % 7 });
  }
  // Quartile steps of the non-zero days, so one huge day does not wash out the rest.
  const nonZero = values.map((v) => v.value).filter((v) => v > 0).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((p) => nonZero[Math.floor(p * (nonZero.length - 1))] ?? 0);
  const level = (v: number) => (v <= 0 ? 0 : v <= q[0]! ? 1 : v <= q[1]! ? 2 : v <= q[2]! ? 3 : 4);
  const opacity = [0, 0.3, 0.5, 0.75, 1];
  const left = 26;
  const topPad = 16;
  const cols = Math.max(...values.map((v) => v.col)) + 1;
  const parts: string[] = [];
  for (let m = 0; m < 12; m++) {
    const first = values.find((v) => Number(v.day.slice(5, 7)) === m + 1);
    if (first) parts.push(`<text x="${left + first.col * (cell + gap)}" y="10" class="tick">${MONTHS[m]}</text>`);
  }
  ["Mon", "", "Wed", "", "Fri", "", ""].forEach((label, row) => {
    if (label) parts.push(`<text x="0" y="${topPad + row * (cell + gap) + 9}" class="tick">${label}</text>`);
  });
  for (const v of values) {
    const lvl = level(v.value);
    const x = left + v.col * (cell + gap);
    const y = topPad + v.row * (cell + gap);
    const fill = lvl === 0 ? `class="empty"` : `fill="${color}" fill-opacity="${opacity[lvl]}"`;
    parts.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" ${fill} data-tip="${esc(tip(v.day))}"/>`);
  }
  const width = left + cols * (cell + gap);
  const height = topPad + 7 * (cell + gap);
  return `<svg viewBox="0 0 ${width} ${height}" role="img" class="heatmap">${parts.join("")}</svg>`;
}

function hbars(items: Array<{ label: string; value: number; color: string; note?: string }>, format: (n: number) => string): string {
  const max = Math.max(1, ...items.map((i) => i.value));
  return `<div class="hbars">${items.map((item) => `
    <div class="hbar" data-tip="${esc(`${item.label}: ${format(item.value)}`)}">
      <span class="hbar-label">${esc(item.label)}${item.note ? ` <span class="muted">${esc(item.note)}</span>` : ""}</span>
      <span class="hbar-track"><span class="hbar-fill" style="width:${Math.max(0.5, (item.value / max) * 100).toFixed(2)}%;background:${item.color}"></span></span>
      <span class="hbar-value">${esc(format(item.value))}</span>
    </div>`).join("")}</div>`;
}

function stat(value: string, label: string, sub = ""): string {
  return `<div class="stat"><div class="stat-value">${esc(value)}</div><div class="stat-label">${esc(label)}</div>${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ""}</div>`;
}

export function renderHtml(report: WrappedReport): string {
  const ai = aiWindow(report);
  const toolsWithData = TOOLS.filter((t) => report.tokens.byTool[t] > 0 || report.prompts.byTool[t] > 0);
  const day = (d: string) => report.days[d];
  const series = (tool: Tool) => `var(--series-${TOOL_SLOT[tool]})`;

  const hero = [
    stat(`+${compact(report.code.added)}`, "lines of code", `${grouped(report.code.commits)} commits · ${report.code.repos} repos`),
    stat(compact(report.tokens.total), "tokens", range(ai)),
    stat(String(report.activeDays), "active days", report.longestStreak ? `longest streak ${report.longestStreak.days} days` : ""),
    stat(grouped(report.prompts.total), "prompts", `${grouped(report.sessions.total)} sessions`),
  ].join("");

  const codeHeat = heatmap(report, (d) => day(d)?.added ?? 0, "var(--series-1)",
    (d) => `${shortDate(d)}: +${grouped(day(d)?.added ?? 0)} lines, ${day(d)?.commits ?? 0} commits`);
  const tokenHeat = heatmap(report, (d) => day(d)?.tokens ?? 0, "var(--series-2)",
    (d) => `${shortDate(d)}: ${compact(day(d)?.tokens ?? 0)} tokens, ${day(d)?.prompts ?? 0} prompts`);

  const codeMonths = columnChart(
    report.code.byMonth.map((m) => m.added), MONTHS,
    report.code.byMonth.map((m, i) => `${MONTHS[i]}: +${grouped(m.added)} / -${grouped(m.deleted)} lines, ${grouped(m.commits)} commits`),
    "var(--series-1)", compact,
  );
  const promptHours = columnChart(
    report.prompts.byHour, report.prompts.byHour.map((_, h) => (h % 3 === 0 ? String(h).padStart(2, "0") : "")),
    report.prompts.byHour.map((n, h) => `${hourLabel(h)}–${String(h).padStart(2, "0")}:59: ${grouped(n)} prompts`),
    "var(--series-2)", compact, 400,
  );
  const commitHours = columnChart(
    report.code.byHour, report.code.byHour.map((_, h) => (h % 3 === 0 ? String(h).padStart(2, "0") : "")),
    report.code.byHour.map((n, h) => `${hourLabel(h)}–${String(h).padStart(2, "0")}:59: ${grouped(n)} commits`),
    "var(--series-1)", compact, 400,
  );

  const toolBars = hbars(toolsWithData.map((tool) => ({
    label: TOOL_NAMES[tool], value: report.tokens.byTool[tool], color: series(tool),
  })), compact);
  const modelBars = hbars(report.tokens.topModels.map((m) => ({
    label: m.model, value: m.tokens, color: series(m.tool),
  })), compact);
  const legend = toolsWithData.length > 1
    ? `<div class="legend">${toolsWithData.map((t) => `<span><i style="background:${series(t)}"></i>${TOOL_NAMES[t]}</span>`).join("")}</div>`
    : "";

  const projectRows = report.projects.map((p) =>
    `<tr><td>${esc(p.name)}</td><td>${compact(p.tokens)}</td><td>${grouped(p.commits)}</td><td>+${grouped(p.added)}</td></tr>`).join("");
  const monthRows = MONTHS.map((m, i) =>
    `<tr><td>${m}</td><td>${grouped(report.code.byMonth[i]!.commits)}</td><td>+${grouped(report.code.byMonth[i]!.added)}</td><td>-${grouped(report.code.byMonth[i]!.deleted)}</td><td>${compact(report.tokens.byMonth[i]!)}</td></tr>`).join("");
  const notes = coverageNotes(report);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Claudex Wrapped ${report.year}</title>
<style>
:root {
  color-scheme: light;
  --page: #f9f9f9; --surface: #ffffff; --ink: #191919; --ink-2: #666666;
  --grid: #e7e7e7; --axis: #c2c2c2; --ring: rgba(11,11,11,0.10);
  --series-1: #257de0; --series-2: #f47230; --series-3: #00b894;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --page: #0b0b0b; --surface: #191919; --ink: #efefef; --ink-2: #9c9c9c;
    --grid: #303030; --axis: #474747; --ring: rgba(255,255,255,0.10);
    --series-1: #338ced; --series-2: #e76624; --series-3: #00a888;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--ink); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 960px; margin: 0 auto; padding: 40px 20px 60px; }
h1 { font-size: 34px; margin: 0 0 4px; letter-spacing: -0.02em; }
h2 { font-size: 17px; margin: 0 0 2px; }
.sub, .muted, .stat-sub, .card-sub { color: var(--ink-2); }
.card-sub { font-size: 13px; margin-bottom: 14px; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin: 28px 0 12px; }
.stat, .card { background: var(--surface); border: 1px solid var(--ring); border-radius: 14px; }
.stat { padding: 18px 20px; }
.stat-value { font-size: 38px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; }
.stat-label { font-weight: 600; margin-top: 4px; }
.stat-sub { font-size: 13px; }
.notes { font-size: 13px; color: var(--ink-2); margin: 0 0 20px; padding-left: 18px; }
.card { padding: 20px 22px; margin-top: 14px; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
.grid2 .card { margin-top: 0; }
.row { margin-top: 14px; }
svg { width: 100%; height: auto; display: block; overflow: visible; }
svg .grid { stroke: var(--grid); stroke-width: 1; }
svg .axis { stroke: var(--axis); stroke-width: 1; }
svg .tick { fill: var(--ink-2); font-size: 10px; font-variant-numeric: tabular-nums; }
svg .label { fill: var(--ink); font-size: 11px; font-weight: 600; }
svg .hit { fill: transparent; }
svg .empty { fill: var(--grid); }
svg [data-tip]:hover { stroke: var(--ink); stroke-width: 1; }
svg .hit:hover { stroke: none; fill: var(--ink); fill-opacity: 0.04; }
.heatmap { max-width: 720px; }
.hbars { display: grid; gap: 8px; }
.hbar { display: grid; grid-template-columns: minmax(130px, 42%) 1fr 56px; align-items: center; gap: 10px; font-size: 14px; }
.hbar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hbar-label .muted { font-size: 12px; }
.hbar-track { height: 12px; }
.hbar-fill { display: block; height: 100%; border-radius: 0 4px 4px 0; }
.hbar-value { text-align: right; font-variant-numeric: tabular-nums; }
.legend { display: flex; gap: 16px; font-size: 13px; color: var(--ink-2); margin-bottom: 12px; }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 6px 8px; border-bottom: 1px solid var(--grid); }
th:first-child, td:first-child { text-align: left; }
th { color: var(--ink-2); font-weight: 600; }
details summary { cursor: pointer; color: var(--ink-2); font-size: 14px; }
footer { margin-top: 28px; text-align: center; color: var(--ink-2); font-size: 14px; }
code { background: var(--surface); border: 1px solid var(--ring); border-radius: 6px; padding: 2px 6px; }
#tip { position: fixed; pointer-events: none; background: var(--ink); color: var(--surface); font-size: 12px; padding: 5px 8px; border-radius: 6px; opacity: 0; transition: opacity .08s; white-space: nowrap; z-index: 9; }
</style>
</head>
<body>
<main>
<h1>Claudex Wrapped ${report.year}</h1>
<div class="sub">Your year in code and AI agents · generated ${esc(shortDate(report.generatedAt.slice(0, 10)))}</div>

<section class="stats">${hero}</section>
${notes.length ? `<ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}

<section class="card">
  <h2>Code you committed</h2>
  <div class="card-sub">Lines added per day in source files, from git · ${esc(range(report.coverage.git))}</div>
  ${codeHeat}
</section>

<section class="card">
  <h2>Tokens</h2>
  <div class="card-sub">Tokens per day across your AI tools, from their local history · ${esc(range(ai))}</div>
  ${tokenHeat}
</section>

<section class="card">
  <h2>Lines added by month</h2>
  <div class="card-sub">Source files only. Generated output, single files over 2,000 lines and bulk commits over 10,000 lines are left out</div>
  ${codeMonths}
</section>

<div class="grid2 row">
  <section class="card">
    <h2>Tokens by tool</h2>
    <div class="card-sub">Input, output and cache, as each tool records them</div>
    ${toolBars || `<div class="muted">No AI tool history found.</div>`}
  </section>
  <section class="card">
    <h2>Top models</h2>
    <div class="card-sub">By tokens</div>
    ${legend}
    ${modelBars || `<div class="muted">No AI tool history found.</div>`}
  </section>
</div>

<div class="grid2 row">
  <section class="card">
    <h2>When you prompt</h2>
    <div class="card-sub">Prompts by hour of day${report.prompts.peakHour !== null ? ` · busiest ${hourLabel(report.prompts.peakHour)}` : ""}</div>
    ${promptHours}
  </section>
  <section class="card">
    <h2>When you commit</h2>
    <div class="card-sub">Commits by hour of day</div>
    ${commitHours}
  </section>
</div>

<section class="card">
  <h2>Top projects</h2>
  <div class="card-sub">By tokens, then lines added</div>
  <table><thead><tr><th>Project</th><th>Tokens</th><th>Commits</th><th>Lines added</th></tr></thead><tbody>${projectRows}</tbody></table>
</section>

<section class="card">
  <details>
    <summary>Monthly data table</summary>
    <table><thead><tr><th>Month</th><th>Commits</th><th>Added</th><th>Deleted</th><th>Tokens</th></tr></thead><tbody>${monthRows}</tbody></table>
  </details>
</section>

<footer>Made with claudex-switch · get yours with <code>${PROMO_COMMAND}</code></footer>
</main>
<div id="tip"></div>
<script>
(() => {
  const tip = document.getElementById("tip");
  document.addEventListener("mousemove", (e) => {
    const target = e.target.closest && e.target.closest("[data-tip]");
    if (!target) { tip.style.opacity = 0; return; }
    tip.textContent = target.getAttribute("data-tip");
    const x = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
    tip.style.left = x + "px";
    tip.style.top = (e.clientY + 14) + "px";
    tip.style.opacity = 1;
  });
})();
</script>
</body>
</html>
`;
}
