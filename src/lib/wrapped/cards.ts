import chalk from "chalk";
import type { Tool } from "./collect";
import type { WrappedReport } from "./analyze";
import { buildStory, coverageNotes, promoOf, shareText, type Card, type Lang, type Viz } from "./story";
import { BRAND, fileStem, installUrl, REPO_URL, WRAPPED_COMMAND } from "./brand";
import { buildShareSource } from "./share/share";
import { STUDIO_CSS, studioMarkup, studioScript } from "./share/studio";

// Draws the story: every card is a 1080×1350 SVG (4:5, fits X, Instagram,
// 小红书 and WeChat Moments), so a card saves as an exact PNG in any browser.
// Entrance animations live in the page stylesheet, outside the SVG, so a saved
// image shows each card's finished state. No network, no external assets.

const W = 1080;
const H = 1350;
const PAD = 80;
const FONT = `"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",system-ui,-apple-system,"Segoe UI",sans-serif`;
// Dark-surface steps of the reference categorical palette; the slot follows the tool.
const TOOL_COLORS: Record<Tool, string> = {
  codex: "#338ced", claude: "#e76624", opencode: "#00a888", antigravity: "#d28e05", cursor: "#9887ef", codebuddy: "#e24d8b",
};

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Rough advance width in ems: CJK and full-width characters are square, Latin is about half. */
export function textUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f]/.test(ch)) units += 1;
    else if (ch === " ") units += 0.3;
    else if (/[A-Z0-9%]/.test(ch)) units += 0.64;
    else units += 0.54;
  }
  return units;
}

/** Greedy line wrap at `maxEm`, breaking CJK anywhere and Latin at spaces. */
export function wrapText(text: string, maxEm: number): string[] {
  // A short quotation stays whole; opening marks stick to what follows.
  const tokens = text.match(/[「“][^」”]{1,14}[」”][，。！？]?|[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f][，。、」』！？：；）]*|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f]+[，。、！？：；）]*\s*|\s+/g) ?? [text];
  const lines: string[] = [];
  let line = "";
  for (const token of tokens) {
    if (line && textUnits(line + token.trimEnd()) > maxEm) {
      lines.push(line.trimEnd());
      line = token.trimStart();
    } else {
      line += token;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

/** While set, names are drawn already replaced (PNG export without project names). */
let drawAnon = false;

function text(x: number, y: number, content: string, attrs: string, anon?: string): string {
  if (anon && drawAnon) return `<text x="${x}" y="${y}" ${attrs}>${esc(anon)}</text>`;
  const anonAttr = anon ? ` data-anon="${esc(anon)}"` : "";
  return `<text x="${x}" y="${y}" ${attrs}${anonAttr}>${esc(content)}</text>`;
}

function roundedBar(x: number, y: number, w: number, h: number, fill: string, opacity = 1): string {
  const r = Math.min(h / 2, w / 2, 14);
  return `<rect x="${x}" y="${y}" width="${Math.max(0, w)}" height="${h}" rx="${r}" fill="${fill}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ""}/>`;
}

interface Box { x: number; y: number; w: number; h: number }

/** Largest font size up to `size` at which heavy-weight `value` fits `maxWidth`. */
function fit(value: string, maxWidth: number, size: number): number {
  return Math.min(size, Math.floor(maxWidth / Math.max(1, textUnits(value) * 1.12)));
}

function drawViz(viz: Viz, box: Box, accent: string): string {
  const { x, y, w, h } = box;
  const parts: string[] = [];
  switch (viz.kind) {
    case "stats": {
      const cols = viz.items.length > 2 ? 2 : viz.items.length;
      const rows = Math.ceil(viz.items.length / cols);
      const cellW = w / cols;
      const cellH = Math.min(230, h / rows);
      viz.items.forEach((item, index) => {
        const cx = x + (index % cols) * cellW;
        const cy = y + Math.floor(index / cols) * cellH;
        const size = fit(item.value, cellW - 30, 118);
        parts.push(`<g class="a" style="--d:${index + 2}">`,
          text(cx, cy + size, item.value, `font-size="${size}" font-weight="800" fill="${accent}"`),
          text(cx, cy + size + 50, item.label, `font-size="34" fill="#fff" fill-opacity="0.8"`), "</g>");
      });
      break;
    }
    case "months": {
      const max = Math.max(1, ...viz.values);
      const slot = w / 12;
      const barW = slot - 14;
      const plotH = h - 70;
      viz.values.forEach((value, m) => {
        const bh = (value / max) * plotH;
        const bx = x + m * slot + 7;
        const by = y + plotH - bh;
        const on = m === viz.highlight;
        if (value > 0) parts.push(`<g class="a" style="--d:${2 + m * 0.3}">${roundedBar(bx, by, barW, bh, on ? accent : "#fff", on ? 1 : 0.22)}</g>`);
        parts.push(text(bx + barW / 2, y + plotH + 46, viz.labels[m]!, `font-size="28" text-anchor="middle" fill="#fff" fill-opacity="${on ? 1 : 0.55}"`));
      });
      break;
    }
    case "split": {
      let cx = x;
      const gap = 6;
      const usable = w - gap * (viz.items.length - 1);
      // A sliver stays visible; the biggest segment gives up the room for it.
      const widths = viz.items.map((item) => Math.max(14, usable * item.share));
      widths[widths.indexOf(Math.max(...widths))]! -= widths.reduce((a, b) => a + b, 0) - usable;
      parts.push('<g class="a" style="--d:2">');
      viz.items.forEach((item, index) => {
        const segment = widths[index]!;
        parts.push(roundedBar(cx, y, segment, 64, TOOL_COLORS[item.tool]));
        cx += segment + gap;
      });
      parts.push("</g>");
      // Six tools are closer together than two.
      const rowH = Math.min(110, (h - 170) / Math.max(1, viz.items.length - 1));
      viz.items.forEach((item, index) => {
        const ry = y + 150 + index * rowH;
        parts.push(`<g class="a" style="--d:${3 + index}">`,
          `<rect x="${x}" y="${ry - 32}" width="34" height="34" rx="8" fill="${TOOL_COLORS[item.tool]}"/>`,
          text(x + 56, ry, item.label, `font-size="44" font-weight="700" fill="#fff"`),
          text(x + w, ry, `${item.value} · ${item.share < 0.01 ? "<1" : Math.round(item.share * 100)}%`, `font-size="44" text-anchor="end" fill="#fff" fill-opacity="0.85"`),
          "</g>");
      });
      break;
    }
    case "bars": {
      // A row needs 96: under a tall headline the last rows give way rather than overlap.
      const items = viz.items.slice(0, Math.max(1, Math.floor(h / 96)));
      const rowH = Math.min(150, h / items.length);
      items.forEach((item, index) => {
        const ry = y + index * rowH;
        const label = textUnits(item.label) * 40 > w - 220 ? `${[...item.label].slice(0, 22).join("")}…` : item.label;
        parts.push(`<g class="a" style="--d:${2 + index}">`,
          text(x, ry + 44, label, `font-size="40" font-weight="700" fill="#fff"`, item.anon),
          text(x + w, ry + 44, item.value, `font-size="40" text-anchor="end" fill="#fff" fill-opacity="0.85"`),
          roundedBar(x, ry + 66, w, 22, "#fff", 0.12),
          roundedBar(x, ry + 66, Math.max(22, w * item.share), 22, item.tool ? TOOL_COLORS[item.tool] : accent),
          "</g>");
      });
      break;
    }
    case "clock": {
      const plotH = h - 150;
      const top = y + 90;
      const series = [
        { values: viz.human, color: "#fff", label: viz.humanLabel },
        { values: viz.agent, color: accent, label: viz.agentLabel },
      ];
      // Night band, midnight to 6 AM.
      parts.push(`<rect x="${x}" y="${top}" width="${(w * 6) / 24}" height="${plotH}" fill="#fff" fill-opacity="0.06" rx="12"/>`);
      series.forEach((s, index) => {
        const total = s.values.reduce((a, b) => a + b, 0) || 1;
        const shares = s.values.map((v) => v / total);
        const max = Math.max(0.0001, ...viz.human.map((v) => v / (viz.human.reduce((a, b) => a + b, 0) || 1)), ...viz.agent.map((v) => v / (viz.agent.reduce((a, b) => a + b, 0) || 1)));
        const points = shares.map((v, hour) => `${(x + (w * (hour + 0.5)) / 24).toFixed(1)},${(top + plotH - (v / max) * plotH).toFixed(1)}`);
        parts.push(`<g class="a" style="--d:${2 + index}">`,
          `<polyline points="${points.join(" ")}" fill="none" stroke="${s.color}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>`,
          `<rect x="${x + index * 380}" y="${y + 6}" width="44" height="10" rx="5" fill="${s.color}"/>`,
          text(x + index * 380 + 60, y + 22, s.label, `font-size="32" fill="#fff" fill-opacity="0.9"`),
          "</g>");
      });
      for (const hour of [0, 6, 12, 18, 24]) {
        parts.push(text(x + (w * hour) / 24, top + plotH + 50, `${hour}`, `font-size="28" text-anchor="${hour === 0 ? "start" : hour === 24 ? "end" : "middle"}" fill="#fff" fill-opacity="0.55"`));
      }
      break;
    }
    case "big": {
      const size = fit(viz.value, w, 340);
      parts.push(`<g class="a" style="--d:2">`,
        text(x, y + size * 0.85, viz.value, `font-size="${size}" font-weight="900" fill="${accent}" letter-spacing="-8"`),
        text(x, y + size * 0.85 + 70, viz.unit, `font-size="40" fill="#fff" fill-opacity="0.85"`),
        "</g>");
      break;
    }
    case "phrases": {
      let cy = y;
      let top = viz.top;
      if (top.length === 1) {
        // One phrase: the headline already names it, so the count is the figure.
        const size = fit(viz.top[0]!.count, w, 260);
        parts.push(`<g class="a" style="--d:2">`, text(x, y + size * 0.85, viz.top[0]!.count, `font-size="${size}" font-weight="900" fill="${accent}"`), "</g>");
        cy = y + size;
        top = [];
      }
      top.forEach((item, index) => {
        const size = index === 0 ? 76 : 44;
        parts.push(`<g class="a" style="--d:${2 + index}">`,
          text(x, cy + size, item.text, `font-size="${size}" font-weight="800" fill="${index === 0 ? accent : "#fff"}"`),
          text(x + w, cy + size, item.count, `font-size="${Math.min(size, 48)}" text-anchor="end" fill="#fff" fill-opacity="0.7"`),
          "</g>");
        cy += size + 34;
      });
      if (viz.languages.length) {
        const by = Math.max(cy + 40, y + h - 120);
        let bx = x;
        const colors = [accent, "#fff", "#fde68a"];
        parts.push('<g class="a" style="--d:6">');
        // Each label sits under its bar, moved aside where a short bar leaves no room.
        const labels = viz.languages.map((l) => `${l.label} ${Math.round(l.share * 100)}%`);
        const widths = labels.map((label) => textUnits(label) * 30 * 1.12);
        const starts: number[] = [];
        let edge = x;
        viz.languages.forEach((language, index) => {
          starts.push(Math.max(edge, index ? starts[index - 1]! + widths[index - 1]! + 24 : x));
          edge += Math.max(6, (w - 6 * (viz.languages.length - 1)) * language.share) + 6;
        });
        for (let index = labels.length - 1, limit = x + w; index >= 0; index--) {
          starts[index] = Math.min(starts[index]!, limit - widths[index]!);
          limit = starts[index]! - 24;
        }
        viz.languages.forEach((language, index) => {
          const segment = Math.max(6, (w - 6 * (viz.languages.length - 1)) * language.share);
          parts.push(roundedBar(bx, by, segment, 30, colors[index]!, index === 1 ? 0.8 : 1));
          parts.push(text(starts[index]!, by + 76, labels[index]!, `font-size="30" fill="#fff" fill-opacity="0.8"`));
          bx += segment + 6;
        });
        parts.push("</g>");
      }
      break;
    }
    case "tiles": {
      const cols = 2;
      const rows = Math.ceil(viz.items.length / cols);
      const gap = 24;
      const cellW = (w - gap) / cols;
      const cellH = Math.min(250, (h - gap * (rows - 1)) / rows);
      viz.items.forEach((item, index) => {
        const cx = x + (index % cols) * (cellW + gap);
        const cy = y + Math.floor(index / cols) * (cellH + gap);
        // Value, label and sub line, centred in the tile whatever its height.
        const size = Math.max(48, Math.min(fit(item.value, cellW - 60, 84), cellH - (item.sub ? 130 : 90)));
        const contentH = size * 0.86 + 46 + (item.sub ? 40 : 0);
        const base = cy + (cellH - contentH) / 2 + size * 0.86;
        parts.push(`<g class="a" style="--d:${2 + index * 0.6}">`,
          `<rect x="${cx}" y="${cy}" width="${cellW}" height="${cellH}" rx="28" fill="#fff" fill-opacity="0.08"/>`,
          text(cx + 32, base, item.value, `font-size="${size}" font-weight="800" fill="${accent}"`),
          text(cx + 32, base + 46, item.label, `font-size="32" fill="#fff" fill-opacity="0.9"`),
          ...(item.sub ? [text(cx + 32, base + 86, item.sub.length > 26 ? `${item.sub.slice(0, 25)}…` : item.sub, `font-size="27" fill="#fff" fill-opacity="0.55"`, item.anon)] : []),
          "</g>");
      });
      break;
    }
    case "persona": {
      // The name card: title, one line about the year, then the figures.
      const size = fit(viz.title, w, 150);
      parts.push(`<g class="a" style="--d:2">`, text(x, y + size, viz.title, `font-size="${size}" font-weight="900" fill="${accent}"`), "</g>");
      const lines = wrapText(viz.tagline, w / 44).slice(0, 3);
      lines.forEach((line, index) => {
        parts.push(`<g class="a" style="--d:${3 + index * 0.5}">`, text(x, y + size + 90 + index * 60, line, `font-size="44" fill="#fff" fill-opacity="0.92"`), "</g>");
      });
      const factsTop = y + size + 90 + lines.length * 60 + 20;
      if (viz.facts.length) parts.push(drawViz({ kind: "tiles", items: viz.facts }, { x, y: factsTop, w, h: y + h - factsTop }, accent));
      break;
    }
  }
  return parts.join("");
}

const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
/** Top of the footer band that carries the brand and the command on every card. */
const FOOTER_TOP = H - 170;

/** Two overlapping discs in the tool colours: one switch between many tools. */
function brandMark(x: number, cy: number, r: number): string {
  return `<circle cx="${x + r}" cy="${cy}" r="${r}" fill="${TOOL_COLORS.codex}"/>`
    + `<circle cx="${x + r * 2.3}" cy="${cy}" r="${r}" fill="${TOOL_COLORS.claude}" fill-opacity="0.92"/>`;
}

/** The brand row and the command to type, identical on every card. */
function footer(year: number, accent: string): string {
  const brandY = H - 118;
  const chipY = H - 98;
  const chipW = Math.round(WRAPPED_COMMAND.length * 28 * 0.6 + 48);
  return [
    `<line x1="${PAD}" x2="${W - PAD}" y1="${FOOTER_TOP}" y2="${FOOTER_TOP}" stroke="#fff" stroke-opacity="0.16"/>`,
    brandMark(PAD, brandY - 12, 15),
    `<text x="${PAD + 56}" y="${brandY}" font-size="34"><tspan font-weight="800" fill="#fff">${esc(BRAND)}</tspan><tspan fill="#fff" fill-opacity="0.72"> · ${year} Wrapped</tspan></text>`,
    `<rect x="${PAD}" y="${chipY}" width="${chipW}" height="52" rx="14" fill="#000" fill-opacity="0.34" stroke="${accent}" stroke-opacity="0.55" stroke-width="2"/>`,
    text(PAD + 24, chipY + 36, WRAPPED_COMMAND, `font-size="28" font-weight="600" fill="#fff" font-family="${MONO}"`),
  ].join("");
}

export function renderCardSvg(card: Card, index: number, total: number, lang: Lang, year: number, options: { anon?: boolean } = {}): string {
  drawAnon = options.anon === true;
  try {
    return drawCard(card, index, total, lang, year);
  } finally {
    drawAnon = false;
  }
}

function drawCard(card: Card, index: number, total: number, lang: Lang, year: number): string {
  const parts: string[] = [];
  const gradient = `g${index}`;
  parts.push(
    `<defs><linearGradient id="${gradient}" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="${card.colors[0]}"/><stop offset="1" stop-color="${card.colors[1]}"/></linearGradient></defs>`,
    `<rect width="100%" height="100%" fill="url(#${gradient})"/>`,
    `<circle cx="${W - 60}" cy="140" r="260" fill="${card.accent}" fill-opacity="0.08"/>`,
    `<circle cx="60" cy="${H - 120}" r="200" fill="${card.accent}" fill-opacity="0.06"/>`,
    text(PAD, 100, card.kicker, `font-size="28" font-weight="700" letter-spacing="5" fill="${card.accent}"`),
    text(W - PAD, 100, `${index + 1} / ${total}`, `font-size="28" text-anchor="end" fill="#fff" fill-opacity="0.6"`),
  );

  let y = 180;
  if (card.id === "cover") {
    // The cover's title is the brand: Claudex Switch / 2026 Wrapped / subtitle.
    parts.push(`<g class="a" style="--d:1">`, brandMark(PAD, y + 62, 22),
      text(PAD + 82, y + 80, BRAND, `font-size="60" font-weight="800" fill="#fff"`), "</g>");
    const title = `${year} Wrapped`;
    const size = fit(title, W - 2 * PAD, 150);
    parts.push(`<g class="a" style="--d:1.4">`, text(PAD, y + 120 + size, title, `font-size="${size}" font-weight="900" fill="${card.accent}" letter-spacing="-3"`), "</g>");
    y += 120 + size + 30;
  }

  const isPersona = card.viz?.kind === "persona";
  // A long name (a model id) cannot wrap: the headline shrinks until it fits.
  const longest = [card.headline, card.headlineAnon ?? ""].flatMap((h) => wrapText(h, 1)).reduce((a, b) => (textUnits(b) > textUnits(a) ? b : a), "");
  const headlineSize = fit(longest, W - 2 * PAD, card.id === "cover" ? 50 : isPersona ? 54 : lang === "zh" ? 74 : 70);
  // Heavy weights run wider than textUnits' estimate, so headlines wrap a little early.
  const maxEm = (W - 2 * PAD) / headlineSize / 1.08;
  const lineH = Math.round(headlineSize * 1.24);
  const drawHeadline = (headline: string, top: number) => wrapText(headline, maxEm).map((line, i) =>
    `<g class="a" style="--d:${1 + i * 0.4}">${text(PAD, top + i * lineH + headlineSize, line, `font-size="${headlineSize}" font-weight="${card.id === "cover" ? 500 : 800}" fill="#fff"${card.id === "cover" ? ` fill-opacity="0.88"` : ""}`)}</g>`).join("");
  const lineCount = Math.max(wrapText(card.headline, maxEm).length, card.headlineAnon ? wrapText(card.headlineAnon, maxEm).length : 0);
  if (card.headlineAnon && drawAnon) parts.push(drawHeadline(card.headlineAnon, y));
  else if (card.headlineAnon) {
    // Both versions; the page's "hide project names" switch shows one.
    parts.push(`<g data-headline="real">${drawHeadline(card.headline, y)}</g>`, `<g data-headline="anon" display="none">${drawHeadline(card.headlineAnon, y)}</g>`);
  } else parts.push(drawHeadline(card.headline, y));
  y += lineCount * lineH;

  // Bottom up: footer, data note, body, and the figure fills what is left.
  // The cover has room for a remark of the person's own below the data note.
  const note = (card.note ?? "").split("\n").filter(Boolean)
    .flatMap((part) => wrapText(part, (W - 2 * PAD) / 24)).slice(0, card.id === "cover" ? 5 : 3);
  const noteLast = FOOTER_TOP - 28;
  note.forEach((line, i) => parts.push(text(PAD, noteLast - (note.length - 1 - i) * 32, line, `font-size="24" fill="#fff" fill-opacity="0.55"`)));
  const noteTop = note.length ? noteLast - (note.length - 1) * 32 - 24 : FOOTER_TOP;
  const bodyLines = card.body.flatMap((line) => wrapText(line, (W - 2 * PAD) / 36));
  const bodyLast = noteTop - 34;
  bodyLines.forEach((line, i) => {
    parts.push(`<g class="a" style="--d:${5 + i * 0.5}">`,
      text(PAD, bodyLast - (bodyLines.length - 1 - i) * 56, line, `font-size="36" fill="#fff" fill-opacity="0.88"`), "</g>");
  });
  const vizTop = y + (isPersona ? 40 : card.id === "cover" ? 60 : 80);
  const vizBottom = bodyLines.length ? bodyLast - (bodyLines.length - 1) * 56 - 36 - 44 : noteTop - 30;
  if (card.viz) parts.push(drawViz(card.viz, { x: PAD, y: vizTop, w: W - 2 * PAD, h: Math.max(160, vizBottom - vizTop) }, card.accent));
  parts.push(footer(year, card.accent));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family='${FONT}' role="img" aria-label="${esc(card.headlineAnon ?? card.headline)}">${parts.join("")}</svg>`;
}

/** A made-up `claudex-switch list`, labelled as an example: never the reader's accounts. */
function listDemo(zh: boolean): string {
  const rows = [
    ["$ claudex-switch list", "cmd"],
    ["", ""],
    ["  Claude", "sec"],
    ["  ● work       max    5h 89% · wk 61% Wed16", ""],
    ["    personal   pro    5h 42% · wk 18% Fri09", ""],
    ["  Codex", "sec"],
    ["  ● team       plus   5h 100% · wk 73% Mon10", ""],
    ["", ""],
    [zh ? "  近 30 天 · token ▁▂▅▃▇█▆ · 代码 +12.4K" : "  last 30 days · tokens ▁▂▅▃▇█▆ · code +12.4K", "dim"],
  ];
  return rows.map(([line, cls]) => `<span class="${cls}">${esc(line!)}</span>`).join("\n");
}

/** One language's page content, and the few strings its script needs. */
function renderBody(report: WrappedReport, lang: Lang): { body: string; strings: { share: string; copied: string } } {
  const cards = buildStory(report, lang);
  const zh = lang === "zh";
  const figures = cards.map((card, index) =>
    `<figure class="card${index === 0 ? " active" : ""}" data-id="${card.id}">${renderCardSvg(card, index, cards.length, lang, report.year)}</figure>`).join("\n");
  const notes = coverageNotes(report, lang);
  const promo = promoOf(report, lang);
  const share = shareText(report, lang);
  const t = zh
    ? {
      prev: "上一张", next: "下一张", save: "保存这张", saveAll: "全部保存", anon: "隐藏项目名", copyShare: "复制分享文案",
      hint: "点击右侧或按 → 翻页", copied: "已复制", copyFailed: "浏览器不允许自动复制，请手动复制下面的文字", close: "关闭",
      endKicker: "看完了", shareTitle: "把报告分享出去", copyCmd: "复制命令", cmdHint: "朋友运行这条命令，就能在本地生成自己的报告",
      learn: "了解 Claudex Switch ↗", install: "查看安装方式", star: "Star on GitHub", demo: "示例数据，不是你的账号",
      local: "本地生成 · 无需注册 · 不上传任何编程记录", studio: "制作我的年度名片",
      cardKicker: "年度名片", cardTitle: "一张卡，带走你的这一年", saveCard: "保存名片", editCard: "换模板、改数字",
    }
    : {
      prev: "Back", next: "Next", save: "Save card", saveAll: "Save all", anon: "Hide project names", copyShare: "Copy share text",
      hint: "Tap right or press → to continue", copied: "Copied", copyFailed: "Your browser blocked copying. Copy the text below by hand.", close: "Close",
      endKicker: "That's your year", shareTitle: "Share your Wrapped", copyCmd: "Copy command", cmdHint: "Anyone who runs this gets their own report, made locally",
      learn: "Explore Claudex Switch ↗", install: "How to install", star: "Star on GitHub", demo: "Example data, not your accounts",
      local: "Made on your machine · no sign-up · nothing uploaded", studio: "Make my card",
      cardKicker: "Your card", cardTitle: "Your year on one card", saveCard: "Save card", editCard: "Change template or figures",
    };
  const body = `<div class="stage">
  <div class="progress">${[...cards, t.cardTitle, t.endKicker].map((card, index) => {
    // Same title for everyone looking on: the version without a project name.
    const label = esc(`${index + 1} · ${typeof card === "string" ? card : card.headlineAnon ?? card.headline}`);
    return `<button type="button"${index === 0 ? ` class="done" aria-current="true"` : ""} title="${label}" aria-label="${label}"></button>`;
  }).join("")}</div>
  <div class="deck" id="deck">
${figures}
  <section class="card sharecard" data-id="share">
    <div class="kicker">${esc(t.cardKicker)}</div>
    <h2>${esc(t.cardTitle)}</h2>
    <div class="own" id="shareSlide"></div>
    <div class="links"><button id="saveShare" class="primary">${esc(t.saveCard)}</button><button id="openStudioShare">${esc(t.editCard)}</button></div>
  </section>
  <section class="card end" data-id="end">
    <div class="kicker">${esc(t.endKicker)}</div>
    <h2>${esc(promo.title)}</h2>
    ${promo.lines.map((line) => `<p>${esc(line)}</p>`).join("\n    ")}
    <pre>${listDemo(zh)}</pre>
    <div class="demo">${esc(t.demo)}</div>
    <div class="links">
      <a class="primary" href="${REPO_URL}" target="_blank" rel="noopener">${esc(t.learn)}</a>
      <a href="${installUrl(lang)}" target="_blank" rel="noopener">${esc(t.install)}</a>
      <a href="${REPO_URL}" target="_blank" rel="noopener">★ ${esc(t.star)}</a>
    </div>
    <div class="share">
      <h3>${esc(t.shareTitle)}</h3>
      <div class="cmdline"><code>${esc(WRAPPED_COMMAND)}</code><button id="copyCmd">${esc(t.copyCmd)}</button></div>
      <div class="small">${esc(t.cmdHint)} · ${esc(t.local)}</div>
      <div class="links"><button id="openStudioEnd" class="primary">${esc(t.studio)}</button><button id="copyShareEnd">${esc(t.copyShare)}</button><button id="saveAllEnd">${esc(t.saveAll)}</button></div>
    </div>
  </section>
  </div>
  <div class="controls">
    <button id="prev">${t.prev}</button>
    <button id="next">${t.next}</button>
  </div>
  <div class="controls">
    <button id="openStudio" class="primary">${t.studio}</button>
    <button id="save">${t.save}</button>
    <button id="saveAll">${t.saveAll}</button>
    <button id="copyShare">${t.copyShare}</button>
    <label class="toggle"><input type="checkbox" id="anon">${t.anon}</label>
  </div>
  <div class="hint">${esc(t.hint)}</div>
  ${notes.length ? `<div class="notes">${notes.map(esc).join(" ")}</div>` : ""}
</div>
<div class="toast" id="toast"></div>
${studioMarkup(lang)}
<dialog id="manual"><p>${esc(t.copyFailed)}</p><textarea id="manualText" readonly></textarea><p><button id="closeManual">${esc(t.close)}</button></p></dialog>`;
  return { body, strings: { share, copied: t.copied } };
}

/**
 * The report page. It holds both languages: the detected one is shown, the
 * other waits in a <template>, and the switch at the top right swaps them.
 */
export function renderHtml(report: WrappedReport, lang: Lang): string {
  const other: Lang = lang === "zh" ? "en" : "zh";
  const pages = { [lang]: renderBody(report, lang), [other]: renderBody(report, other) } as Record<Lang, ReturnType<typeof renderBody>>;
  const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
  const stem = fileStem(report.year);
  return `<!DOCTYPE html>
<html lang="${lang === "zh" ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(BRAND)} · ${report.year} Wrapped</title>
<style>
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: #05060a; color: #fff; font: 15px/1.45 ${FONT}; overflow: hidden; }
.page { display: contents; }
.langs { position: fixed; top: max(10px, env(safe-area-inset-top)); right: max(12px, env(safe-area-inset-right)); z-index: 10; display: flex; padding: 2px; border-radius: 999px; background: rgba(255,255,255,.1); }
.langs button { padding: 4px 12px; font-size: 13px; background: none; border: 0; color: rgba(255,255,255,.7); }
.langs button[aria-pressed=true] { background: #fff; color: #05060a; font-weight: 700; }
.stage { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 14px; }
.progress { display: flex; width: min(92vw, calc((100vh - 280px) * 0.8)); }
/* The bar is thin; the button around it is tall enough to hit. */
.progress button { flex: 1; min-width: 0; padding: 10px 3px; background: none; border: 0; border-radius: 6px; }
.progress button::before { content: ""; display: block; height: 4px; border-radius: 2px; background: rgba(255,255,255,.2); transition: transform .15s; }
.progress button.done::before { background: rgba(255,255,255,.85); }
.progress button:hover { background: none; }
.progress button:hover::before { transform: scaleY(2); background: #fff; }
.deck { position: relative; width: min(92vw, calc((100vh - 280px) * 0.8)); aspect-ratio: 4 / 5; cursor: pointer; }
.card { position: absolute; inset: 0; margin: 0; opacity: 0; pointer-events: none; transition: opacity .35s ease; border-radius: 18px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
.card.active { opacity: 1; pointer-events: auto; }
.card svg { width: 100%; height: 100%; display: block; }
.card .a { opacity: 0; }
.card.active .a { animation: rise .7s cubic-bezier(.2,.7,.2,1) forwards; animation-delay: calc(var(--d) * 110ms); }
@keyframes rise { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .card.active .a { animation: none; opacity: 1; } }
.sharecard { background: linear-gradient(160deg, #0b1026, #1d1440 60%, #2a1650); padding: clamp(12px, 3.5%, 28px); cursor: default; display: flex; flex-direction: column; align-items: center; gap: 10px; }
.sharecard .kicker { color: #c4b5fd; font-weight: 700; letter-spacing: .18em; font-size: 11px; text-transform: uppercase; }
.sharecard h2 { margin: 0; font-size: clamp(16px, 2.8vh, 22px); }
/* The card keeps its own shape (1:1, 4:5 or 9:16) inside the slide. */
.sharecard .own { flex: 1; min-height: 0; width: 100%; display: flex; align-items: center; justify-content: center; }
.sharecard .links { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.end { background: linear-gradient(160deg, #0b1026, #1d1440 60%, #2a1650); padding: clamp(16px, 4.5%, 34px); overflow-y: auto; cursor: default; display: flex; flex-direction: column; gap: 12px; }
/* Its parts keep their full height (the demo would otherwise be squeezed to one line)
   and the page grows to fit them; it scrolls only when the window is too small. */
.end > * { flex: none; }
.at-end > * { flex: none; }
.at-end .deck { flex: 0 1 auto; min-height: 0; width: min(92vw, 720px); aspect-ratio: auto; display: flex; flex-direction: column; }
.at-end .end { position: relative; min-height: 0; }
.at-end .hint, .at-end .notes { display: none; }
.end .kicker { color: #c4b5fd; font-weight: 700; letter-spacing: .18em; font-size: 11px; text-transform: uppercase; }
.end h2 { margin: 0; font-size: clamp(18px, 3.4vh, 26px); line-height: 1.25; }
.end p { margin: 0; color: rgba(255,255,255,.82); }
.end pre { margin: 0; padding: 10px 12px; background: rgba(0,0,0,.45); border: 1px solid rgba(255,255,255,.12); border-radius: 10px; font: 11.5px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; color: #e5e7eb; overflow-x: auto; }
.end pre .cmd { color: #fff; font-weight: 700; } .end pre .sec { color: #fdba74; } .end pre .dim { color: rgba(255,255,255,.5); }
.end .demo { font-size: 11px; color: rgba(255,255,255,.5); margin-top: -6px; }
.end .links { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; }
.end a { color: #c4b5fd; }
.end a.primary { background: #fff; color: #05060a; font-weight: 700; padding: 8px 16px; border-radius: 999px; text-decoration: none; }
.end .share { border-top: 1px solid rgba(255,255,255,.14); padding-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.end .share h3 { margin: 0; font-size: 15px; }
.cmdline { display: flex; gap: 8px; align-items: center; }
.cmdline code { flex: 1; padding: 8px 12px; border-radius: 10px; background: rgba(0,0,0,.45); border: 1px solid rgba(196,181,253,.45); font: 600 13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; white-space: nowrap; overflow-x: auto; }
.small { font-size: 12px; color: rgba(255,255,255,.55); }
.controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: center; }
button, label.toggle { background: rgba(255,255,255,.1); color: #fff; border: 1px solid rgba(255,255,255,.18); border-radius: 999px; padding: 8px 16px; font: inherit; cursor: pointer; }
button:hover, label.toggle:hover { background: rgba(255,255,255,.18); }
button.primary { background: #fff; color: #05060a; font-weight: 700; }
button:disabled { opacity: .35; cursor: default; }
label.toggle input { margin-right: 6px; vertical-align: -1px; }
.hint, .notes { color: rgba(255,255,255,.5); font-size: 12px; text-align: center; max-width: 720px; }
.toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); background: #fff; color: #05060a; padding: 8px 18px; border-radius: 999px; font-weight: 700; opacity: 0; transition: opacity .2s; pointer-events: none; }
.toast.show { opacity: 1; }
dialog { background: #11131c; color: #fff; border: 1px solid rgba(255,255,255,.2); border-radius: 14px; width: min(92vw, 520px); }
${STUDIO_CSS}
/* Narrow windows: the page starts below the language switch. */
@media (max-width: 900px) { .stage { padding-top: 48px; } }
dialog textarea { width: 100%; height: 220px; background: #05060a; color: #fff; border: 1px solid rgba(255,255,255,.2); border-radius: 8px; padding: 10px; font: 13px/1.5 ${FONT}; }
</style>
</head>
<body>
<div class="langs" role="group" aria-label="语言 / Language">${(["zh", "en"] as const).map((l) =>
    `<button type="button" data-lang="${l}" lang="${l === "zh" ? "zh-CN" : "en"}" aria-pressed="${l === lang}">${l === "zh" ? "中文" : "English"}</button>`).join("")}</div>
<div class="page" data-page="${lang}">
${pages[lang].body}
</div>
<template id="otherPage"><div class="page" data-page="${other}">
${pages[other].body}
</div></template>
<script>
// Runs once per language, on that language's own part of the page.
window.__wrappedDeck = (root, strings) => {
  const $ = (id) => root.querySelector("#" + id);
  const slides = [...root.querySelectorAll(".card")];
  const cards = slides.filter((slide) => slide.tagName === "FIGURE");
  const bars = [...root.querySelectorAll(".progress button")];
  const command = ${JSON.stringify(WRAPPED_COMMAND)};
  let current = 0;
  let studio = null;
  const show = (index) => {
    current = Math.max(0, Math.min(slides.length - 1, index));
    slides.forEach((slide, i) => slide.classList.toggle("active", i === current));
    bars.forEach((bar, i) => {
      bar.classList.toggle("done", i <= current);
      if (i === current) bar.setAttribute("aria-current", "true"); else bar.removeAttribute("aria-current");
    });
    // The last page shows no figures, so it needs neither the notes on them nor the paging hint.
    root.querySelector(".stage").classList.toggle("at-end", slides[current].dataset.id === "end");
    const onCard = current < cards.length;
    $("save").disabled = !onCard && slides[current].dataset.id !== "share";
  };
  $("deck").addEventListener("click", (e) => {
    if (e.target.closest("a, button, code, pre, textarea")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    show(current + (e.clientX - rect.left < rect.width * 0.35 ? -1 : 1));
  });
  // A mouse click leaves the button focused, and Space would then press it again: let the focus go.
  const go = (button, target) => {
    button.onclick = (e) => { if (e.detail) button.blur(); show(target()); };
  };
  go($("prev"), () => current - 1);
  go($("next"), () => current + 1);
  bars.forEach((bar, i) => go(bar, () => i));
  document.addEventListener("keydown", (e) => {
    if (!root.isConnected) return;
    if ($("manual").open || $("studio").classList.contains("open")) return;
    if (e.target.closest && e.target.closest("input, textarea")) return;
    if (e.key === "ArrowRight" || (e.key === " " && !e.target.closest("button"))) show(current + 1);
    if (e.key === "ArrowLeft") show(current - 1);
  });
  let touchX = null;
  document.addEventListener("touchstart", (e) => { touchX = root.isConnected ? e.touches[0].clientX : null; });
  document.addEventListener("touchend", (e) => {
    if (touchX === null || $("studio").classList.contains("open")) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 40) show(current + (dx < 0 ? 1 : -1));
    touchX = null;
  });
  const setAnon = (hidden) => {
    $("anon").checked = hidden;
    for (const node of root.querySelectorAll("[data-anon]")) {
      if (!node.dataset.real) node.dataset.real = node.textContent;
      node.textContent = hidden ? node.dataset.anon : node.dataset.real;
    }
    for (const g of root.querySelectorAll("[data-headline]")) {
      const show = (g.dataset.headline === "anon") === hidden;
      if (show) g.removeAttribute("display"); else g.setAttribute("display", "none");
    }
  };
  $("anon").addEventListener("change", (e) => setAnon(e.target.checked));
  const toast = (message) => {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 1800);
  };
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return toast(strings.copied);
    } catch {}
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    area.remove();
    if (ok) return toast(strings.copied);
    const dialog = $("manual");
    $("manualText").value = text;
    dialog.showModal();
    $("manualText").select();
  };
  $("closeManual").onclick = () => $("manual").close();
  $("copyShare").onclick = () => copy(strings.share);
  $("copyShareEnd").onclick = () => copy(strings.share);
  $("copyCmd").onclick = () => copy(command);
  const png = (card) => new Promise((resolve, reject) => {
    const svg = card.querySelector("svg").cloneNode(true);
    const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = ${W}; canvas.height = ${H};
      canvas.getContext("2d").drawImage(img, 0, 0, ${W}, ${H});
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("export failed")), "image/png");
    };
    img.onerror = reject;
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  });
  const download = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };
  const name = (i) => ${json(stem)} + "-" + String(i + 1).padStart(2, "0") + ".png";
  $("save").onclick = async () => {
    if (current < cards.length) download(await png(cards[current]), name(current));
    else await studio.save();
  };
  const saveAll = async () => {
    for (let i = 0; i < cards.length; i++) {
      download(await png(cards[i]), name(i));
      await new Promise((r) => setTimeout(r, 350));
    }
    await studio.save();
  };
  $("saveAll").onclick = saveAll;
  $("saveAllEnd").onclick = saveAll;
  return {
    ui: { copy, toast, download },
    connect: (s) => { studio = s; },
    view: () => ({ slide: slides[current].dataset.id, hidden: $("anon").checked }),
    restore: (view) => {
      setAnon(view.hidden);
      show(Math.max(0, slides.findIndex((slide) => slide.dataset.id === view.slide)));
    },
  };
};
</script>
<script>
${studioScript(buildShareSource(report))}
(() => {
  const STRINGS = ${json({ zh: pages.zh.strings, en: pages.en.strings })};
  const start = (root) => {
    const lang = root.dataset.page;
    const deck = window.__wrappedDeck(root, STRINGS[lang]);
    const studio = window.__wrappedStudioFor(root, lang, deck.ui);
    deck.connect(studio);
    return { root, deck, studio };
  };
  const pages = {};
  const first = document.querySelector(".page");
  let lang = first.dataset.page;
  pages[lang] = start(first);
  window.__wrappedStudio = pages[lang].studio;
  const buttons = [...document.querySelectorAll(".langs button")];
  // Same slide, same hidden names, same card edits: only the language changes.
  const switchTo = (next) => {
    if (next === lang) return;
    const from = pages[lang];
    const root = pages[next]?.root ?? document.getElementById("otherPage").content.firstElementChild;
    from.root.replaceWith(root);
    pages[next] ??= start(root);
    pages[next].deck.restore(from.deck.view());
    pages[next].studio.restore(from.studio.state, next);
    window.__wrappedStudio = pages[next].studio;
    lang = next;
    document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.lang === next));
  };
  for (const b of buttons) b.onclick = (e) => { if (e.detail) b.blur(); switchTo(b.dataset.lang); };
})();
</script>
</body>
</html>
`;
}

/** One line per card, for the terminal. */
export function renderTerminal(report: WrappedReport, lang: Lang): string[] {
  const cards = buildStory(report, lang);
  const lines: string[] = [""];
  cards.forEach((card, index) => {
    if (card.id === "persona" && card.viz?.kind === "persona") {
      lines.push(`  ${chalk.dim(String(index + 1).padStart(2))}  ${card.headline}${lang === "zh" ? "：" : ": "}${chalk.bold.yellow(card.viz.title)}`);
      lines.push(`      ${chalk.dim(card.viz.tagline)}`);
      return;
    }
    lines.push(`  ${chalk.dim(String(index + 1).padStart(2))}  ${card.headline}`);
  });
  const notes = coverageNotes(report, lang);
  if (notes.length) lines.push("", ...notes.map((note) => chalk.dim(`  ⓘ ${note}`)));
  return lines;
}
