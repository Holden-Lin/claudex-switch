import chalk from "chalk";
import type { Tool } from "./collect";
import type { WrappedReport } from "./analyze";
import { buildStory, coverageNotes, type Card, type Lang, type Viz } from "./story";

// Draws the story: every card is a 1080×1350 SVG (4:5, fits X, Instagram,
// 小红书 and WeChat Moments), so a card saves as an exact PNG in any browser.
// Entrance animations live in the page stylesheet, outside the SVG, so a saved
// image shows each card's finished state. No network, no external assets.

export const PROMO_COMMAND = "npx claudex-wrapped";
const W = 1080;
const H = 1350;
const PAD = 80;
const FONT = `"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",system-ui,-apple-system,"Segoe UI",sans-serif`;
// Dark-surface steps of the reference categorical palette; the slot follows the tool.
const TOOL_COLORS: Record<Tool, string> = { codex: "#338ced", claude: "#e76624", opencode: "#00a888" };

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
  const tokens = text.match(/[「“][^」”]{1,14}[」”][，。！？]?|[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f][，。、」』！？：；）]*|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f]+\s*|\s+/g) ?? [text];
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

function text(x: number, y: number, content: string, attrs: string, anon?: string): string {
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
      parts.push('<g class="a" style="--d:2">');
      viz.items.forEach((item) => {
        const segment = Math.max(8, usable * item.share);
        parts.push(roundedBar(cx, y, segment, 64, TOOL_COLORS[item.tool]));
        cx += segment + gap;
      });
      parts.push("</g>");
      viz.items.forEach((item, index) => {
        const ry = y + 150 + index * 110;
        parts.push(`<g class="a" style="--d:${3 + index}">`,
          `<rect x="${x}" y="${ry - 32}" width="34" height="34" rx="8" fill="${TOOL_COLORS[item.tool]}"/>`,
          text(x + 56, ry, item.label, `font-size="44" font-weight="700" fill="#fff"`),
          text(x + w, ry, `${item.value} · ${Math.round(item.share * 100)}%`, `font-size="44" text-anchor="end" fill="#fff" fill-opacity="0.85"`),
          "</g>");
      });
      break;
    }
    case "bars": {
      const rowH = Math.min(150, h / viz.items.length);
      viz.items.forEach((item, index) => {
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
          text(x, cy + size, `「${item.text}」`, `font-size="${size}" font-weight="800" fill="${index === 0 ? accent : "#fff"}"`),
          text(x + w, cy + size, item.count, `font-size="${Math.min(size, 48)}" text-anchor="end" fill="#fff" fill-opacity="0.7"`),
          "</g>");
        cy += size + 34;
      });
      if (viz.languages.length) {
        const by = Math.max(cy + 40, y + h - 120);
        let bx = x;
        const colors = [accent, "#fff", "#fde68a"];
        parts.push('<g class="a" style="--d:6">');
        viz.languages.forEach((language, index) => {
          const segment = Math.max(6, (w - 6 * (viz.languages.length - 1)) * language.share);
          parts.push(roundedBar(bx, by, segment, 30, colors[index]!, index === 1 ? 0.8 : 1));
          parts.push(text(bx, by + 76, `${language.label} ${Math.round(language.share * 100)}%`, `font-size="30" fill="#fff" fill-opacity="0.8"`));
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
        const size = fit(item.value, cellW - 60, 84);
        parts.push(`<g class="a" style="--d:${2 + index * 0.6}">`,
          `<rect x="${cx}" y="${cy}" width="${cellW}" height="${cellH}" rx="28" fill="#fff" fill-opacity="0.08"/>`,
          text(cx + 32, cy + 40 + size, item.value, `font-size="${size}" font-weight="800" fill="${accent}"`),
          text(cx + 32, cy + 40 + size + 50, item.label, `font-size="32" fill="#fff" fill-opacity="0.9"`),
          ...(item.sub ? [text(cx + 32, cy + 40 + size + 92, item.sub.length > 26 ? `${item.sub.slice(0, 25)}…` : item.sub, `font-size="27" fill="#fff" fill-opacity="0.55"`, item.anon)] : []),
          "</g>");
      });
      break;
    }
    case "persona": {
      const size = fit(viz.title, w, 150);
      parts.push(`<g class="a" style="--d:2">`, text(x, y + size, viz.title, `font-size="${size}" font-weight="900" fill="${accent}"`), "</g>");
      const lines = wrapText(viz.tagline, w / 46);
      lines.forEach((line, index) => {
        parts.push(`<g class="a" style="--d:${3 + index * 0.5}">`, text(x, y + size + 110 + index * 64, line, `font-size="46" fill="#fff" fill-opacity="0.92"`), "</g>");
      });
      break;
    }
  }
  return parts.join("");
}

export function renderCardSvg(card: Card, index: number, total: number, lang: Lang): string {
  const parts: string[] = [];
  const gradient = `g${index}`;
  parts.push(
    `<defs><linearGradient id="${gradient}" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="${card.colors[0]}"/><stop offset="1" stop-color="${card.colors[1]}"/></linearGradient></defs>`,
    `<rect width="100%" height="100%" fill="url(#${gradient})"/>`,
    `<circle cx="${W - 60}" cy="140" r="260" fill="${card.accent}" fill-opacity="0.08"/>`,
    `<circle cx="60" cy="${H - 120}" r="200" fill="${card.accent}" fill-opacity="0.06"/>`,
    text(PAD, 110, card.kicker, `font-size="28" font-weight="700" letter-spacing="5" fill="${card.accent}"`),
    text(W - PAD, 110, `${index + 1} / ${total}`, `font-size="28" text-anchor="end" fill="#fff" fill-opacity="0.6"`),
  );

  const isPersona = card.viz?.kind === "persona";
  const headlineSize = card.id === "summary" ? 96 : isPersona ? 54 : lang === "zh" ? 74 : 70;
  const lines = wrapText(card.headline, (W - 2 * PAD) / headlineSize);
  const lineH = Math.round(headlineSize * 1.24);
  let y = 210;
  lines.forEach((line, i) => {
    parts.push(`<g class="a" style="--d:${1 + i * 0.4}">`,
      text(PAD, y + headlineSize, line, `font-size="${headlineSize}" font-weight="800" fill="#fff"`), "</g>");
    y += lineH;
  });

  const bodyLines = card.body.flatMap((line) => wrapText(line, (W - 2 * PAD) / 36));
  const bodyH = bodyLines.length * 56;
  const noteTop = H - 150;
  const vizTop = y + (isPersona ? 40 : 90);
  const vizBottom = noteTop - bodyH - (bodyLines.length ? 50 : 20);
  if (card.viz) parts.push(drawViz(card.viz, { x: PAD, y: vizTop, w: W - 2 * PAD, h: Math.max(160, vizBottom - vizTop) }, card.accent));
  bodyLines.forEach((line, i) => {
    parts.push(`<g class="a" style="--d:${5 + i * 0.5}">`,
      text(PAD, noteTop - bodyH + 40 + i * 56 - 20, line, `font-size="36" fill="#fff" fill-opacity="0.88"`), "</g>");
  });

  const note = wrapText(card.note, (W - 2 * PAD) / 24).slice(0, 2);
  note.forEach((line, i) => parts.push(text(PAD, noteTop + 40 + i * 34, line, `font-size="24" fill="#fff" fill-opacity="0.5"`)));
  parts.push(
    `<line x1="${PAD}" x2="${W - PAD}" y1="${H - 66}" y2="${H - 66}" stroke="#fff" stroke-opacity="0.15"/>`,
    text(PAD, H - 30, "claudex-switch", `font-size="24" font-weight="700" fill="#fff" fill-opacity="0.7"`),
    text(W - PAD, H - 30, PROMO_COMMAND, `font-size="24" text-anchor="end" fill="${card.accent}" font-family="ui-monospace,Menlo,monospace"`),
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family='${FONT}' role="img" aria-label="${esc(card.headline)}">${parts.join("")}</svg>`;
}

export function renderHtml(report: WrappedReport, lang: Lang): string {
  const cards = buildStory(report, lang);
  const zh = lang === "zh";
  const figures = cards.map((card, index) =>
    `<figure class="card${index === 0 ? " active" : ""}" data-id="${card.id}">${renderCardSvg(card, index, cards.length, lang)}</figure>`).join("\n");
  const notes = coverageNotes(report, lang);
  const t = zh
    ? { prev: "上一张", next: "下一张", save: "保存这张", saveAll: "全部保存", anon: "隐藏项目名", hint: "点击右侧或按 → 翻页" }
    : { prev: "Back", next: "Next", save: "Save card", saveAll: "Save all", anon: "Hide project names", hint: "Tap right or press → to continue" };
  return `<!DOCTYPE html>
<html lang="${zh ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Claudex Wrapped ${report.year}</title>
<style>
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: #05060a; color: #fff; font: 15px/1.4 ${FONT}; overflow: hidden; }
.stage { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 14px; }
.progress { display: flex; gap: 6px; width: min(92vw, calc((100vh - 220px) * 0.8)); }
.progress i { flex: 1; height: 4px; border-radius: 2px; background: rgba(255,255,255,.2); overflow: hidden; }
.progress i.done { background: rgba(255,255,255,.85); }
.deck { position: relative; width: min(92vw, calc((100vh - 220px) * 0.8)); aspect-ratio: 4 / 5; cursor: pointer; }
.card { position: absolute; inset: 0; margin: 0; opacity: 0; pointer-events: none; transition: opacity .35s ease; border-radius: 18px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
.card.active { opacity: 1; pointer-events: auto; }
.card svg { width: 100%; height: 100%; display: block; }
.card .a { opacity: 0; }
.card.active .a { animation: rise .7s cubic-bezier(.2,.7,.2,1) forwards; animation-delay: calc(var(--d) * 110ms); }
@keyframes rise { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .card.active .a { animation: none; opacity: 1; } }
.controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: center; }
button, label.toggle { background: rgba(255,255,255,.1); color: #fff; border: 1px solid rgba(255,255,255,.18); border-radius: 999px; padding: 8px 16px; font: inherit; cursor: pointer; }
button:hover, label.toggle:hover { background: rgba(255,255,255,.18); }
button.primary { background: #fff; color: #05060a; font-weight: 700; }
label.toggle input { margin-right: 6px; vertical-align: -1px; }
.hint, .notes { color: rgba(255,255,255,.5); font-size: 12px; text-align: center; max-width: 720px; }
</style>
</head>
<body>
<div class="stage">
  <div class="progress">${cards.map((_, index) => `<i class="${index === 0 ? "done" : ""}"></i>`).join("")}</div>
  <div class="deck" id="deck">
${figures}
  </div>
  <div class="controls">
    <button id="prev">${t.prev}</button>
    <button id="save" class="primary">${t.save}</button>
    <button id="saveAll">${t.saveAll}</button>
    <label class="toggle"><input type="checkbox" id="anon">${t.anon}</label>
    <button id="next">${t.next}</button>
  </div>
  <div class="hint">${esc(t.hint)}</div>
  ${notes.length ? `<div class="notes">${notes.map(esc).join(" ")}</div>` : ""}
</div>
<script>
(() => {
  const cards = [...document.querySelectorAll(".card")];
  const bars = [...document.querySelectorAll(".progress i")];
  let current = 0;
  const show = (index) => {
    current = Math.max(0, Math.min(cards.length - 1, index));
    cards.forEach((card, i) => card.classList.toggle("active", i === current));
    bars.forEach((bar, i) => bar.classList.toggle("done", i <= current));
  };
  document.getElementById("deck").addEventListener("click", (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    show(current + (e.clientX - rect.left < rect.width * 0.35 ? -1 : 1));
  });
  document.getElementById("prev").onclick = () => show(current - 1);
  document.getElementById("next").onclick = () => show(current + 1);
  document.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === " ") show(current + 1);
    if (e.key === "ArrowLeft") show(current - 1);
  });
  let touchX = null;
  document.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; });
  document.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 40) show(current + (dx < 0 ? 1 : -1));
    touchX = null;
  });
  document.getElementById("anon").addEventListener("change", (e) => {
    for (const node of document.querySelectorAll("[data-anon]")) {
      if (!node.dataset.real) node.dataset.real = node.textContent;
      node.textContent = e.target.checked ? node.dataset.anon : node.dataset.real;
    }
  });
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
  const name = (i) => "claudex-wrapped-${report.year}-" + String(i + 1).padStart(2, "0") + "-" + cards[i].dataset.id + ".png";
  document.getElementById("save").onclick = async () => download(await png(cards[current]), name(current));
  document.getElementById("saveAll").onclick = async () => {
    for (let i = 0; i < cards.length; i++) {
      download(await png(cards[i]), name(i));
      await new Promise((r) => setTimeout(r, 350));
    }
  };
})();
</script>
</body>
</html>
`;
}

export function renderTerminal(report: WrappedReport, lang: Lang): string[] {
  const cards = buildStory(report, lang);
  const lines = ["", `  ${chalk.bold(`Claudex Wrapped ${report.year}`)}`, ""];
  cards.forEach((card, index) => {
    if (card.id === "summary") return;
    if (card.id === "persona" && card.viz?.kind === "persona") {
      lines.push(`  ${chalk.dim(String(index + 1).padStart(2))}  ${card.headline} ${chalk.bold.yellow(card.viz.title)}`);
      lines.push(`      ${chalk.dim(card.viz.tagline)}`);
      return;
    }
    lines.push(`  ${chalk.dim(String(index + 1).padStart(2))}  ${card.headline}`);
  });
  const notes = coverageNotes(report, lang);
  if (notes.length) lines.push("", ...notes.map((note) => chalk.dim(`  ⓘ ${note}`)));
  return lines;
}
