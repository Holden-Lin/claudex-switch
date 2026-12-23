// Wrapped share-card kit. One plain script, used unchanged in three places:
// the private report page, the public page on GitHub Pages (which rebuilds a
// card from the link a phone scanned), and the CLI's PNG export under Node.
//
// It only ever sees a ShareData object: the few figures the person chose to
// show. It never sees the report, so nothing it renders, encodes into a link
// or writes into share text can carry more than that object holds. Everything
// that arrives from outside (a link, a form) goes through sanitize() first,
// and every string is escaped where it is drawn.
//
// `qrcode` is Kazuhiko Arase's qrcode-generator (MIT), loaded beside this file.
function WrappedKit(qrcode) {
  "use strict";

  const BRAND = "Claudex Switch";
  const COMMAND = "npx @claudex-switch/wrapped";
  const SITE = "https://holden-lin.github.io/claudex-switch/wrapped/";
  const REPO = "https://github.com/Holden-Lin/claudex-switch";
  const LANGS = ["zh", "en", "ja"];
  const THEMES = ["classic", "mono", "festive"];
  const RATIOS = { "1:1": [1080, 1080], "4:5": [1080, 1350], "9:16": [1080, 1920] };
  const RATIO_KEYS = Object.keys(RATIOS);
  const MAX_STATS = 5;
  const MAX_LINK = 1800;
  const FONT = `"PingFang SC","Hiragino Sans","Hiragino Sans GB","Noto Sans CJK SC","Noto Sans CJK JP","Microsoft YaHei","Yu Gothic",system-ui,-apple-system,"Segoe UI",sans-serif`;
  const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
  // Languages a top-language field may name: anything else is dropped.
  const CODE_LANGS = ["TypeScript", "JavaScript", "Python", "Go", "Rust", "Swift", "Java", "Kotlin", "C", "C++", "C#",
    "Ruby", "PHP", "Lua", "SQL", "CSS", "Vue", "Svelte", "Dart", "Zig", "Shell"];

  // fmt: big (huge counts), int, dur (ms), pct (0..1), x (ratio), hour (0..23).
  const STATS = {
    tokens: { fmt: "big", max: 1e15, zh: "token", en: "tokens", ja: "トークン" },
    models: { fmt: "int", max: 1e4, zh: "个模型", en: "models", ja: "モデル" },
    tools: { fmt: "int", max: 20, zh: "种 AI 编程工具", en: "AI coding tools", ja: "AIコーディングツール" },
    peakDay: { fmt: "big", max: 1e14, zh: "单日最高 token", en: "tokens on the peak day", ja: "1日の最多トークン" },
    peakAgents: { fmt: "int", max: 1e4, zh: "个 AI 会话同时在跑", en: "AI sessions at once", ja: "同時に動いたAIセッション" },
    steps: { fmt: "int", max: 1e5, zh: "步：一句话平均执行", en: "steps per request (median)", ja: "1依頼あたりの実行ステップ" },
    longestRun: { fmt: "dur", max: 31 * 86400000, zh: "最长一次自主运行", en: "longest unattended run", ja: "最長の自律実行" },
    sessions: { fmt: "int", max: 1e8, zh: "个 AI 会话", en: "AI sessions", ja: "AIセッション" },
    turns: { fmt: "int", max: 1e8, zh: "个交给 AI 的任务", en: "tasks handed to AI", ja: "AIに任せたタスク" },
    prompts: { fmt: "int", max: 1e8, zh: "次提问", en: "prompts", ja: "プロンプト" },
    projects: { fmt: "int", max: 1e5, zh: "个项目", en: "projects", ja: "プロジェクト" },
    newProjects: { fmt: "int", max: 1e5, zh: "个今年新开的项目", en: "new projects this year", ja: "今年始めたプロジェクト" },
    commits: { fmt: "int", max: 1e8, zh: "次提交", en: "commits", ja: "コミット" },
    lines: { fmt: "big", max: 1e12, zh: "行新增代码", en: "lines of code added", ja: "行のコード追加" },
    deleted: { fmt: "big", max: 1e12, zh: "行删除的代码", en: "lines deleted", ja: "行のコード削除" },
    repos: { fmt: "int", max: 1e5, zh: "个仓库", en: "repos", ja: "リポジトリ" },
    days: { fmt: "int", max: 366, zh: "个活跃日", en: "active days", ja: "日アクティブに活動" },
    streak: { fmt: "int", max: 366, zh: "天最长连续", en: "day streak", ja: "日連続" },
    growth: { fmt: "x", max: 1e4, zh: "月代码产量最大跃升", en: "jump in monthly output", ja: "月間コード量の伸び" },
    lateNight: { fmt: "pct", max: 1, zh: "的提问在午夜之后", en: "of prompts after midnight", ja: "のプロンプトが深夜" },
    peakHour: { fmt: "hour", max: 23, zh: "最常和 AI 对话的时刻", en: "my hour with AI", ja: "AIと一番話す時間" },
    cacheShare: { fmt: "pct", max: 1, zh: "的 token 来自缓存复用", en: "of tokens re-read from cache", ja: "がキャッシュ再利用" },
    devices: { fmt: "int", max: 100, zh: "台开发设备", en: "machines", ja: "台の開発マシン" },
    peakDevices: { fmt: "int", max: 100, zh: "台设备同时在跑", en: "machines running at once", ja: "台が同時に稼働" },
    mainShare: { fmt: "pct", max: 1, zh: "的用量来自主力设备", en: "of usage on the main machine", ja: "がメインマシンでの利用" },
  };

  // Each template tells one kind of story. `stats` is the default order: the
  // first is the big figure, the rest are tiles.
  const TEMPLATES = {
    tokens: {
      stats: ["tokens", "models", "tools", "peakDay", "days"], colors: ["#0b1026", "#3b1d6e"], accent: "#c4b5fd",
      name: { zh: "算力富豪", en: "Compute Tycoon", ja: "計算資源の富豪" },
      lead: { zh: "今年，我和 AI 一起用掉了", en: "This year my AIs and I went through", ja: "今年、AIと一緒に使ったのは" },
    },
    conductor: {
      stats: ["peakAgents", "steps", "longestRun", "sessions", "devices"], colors: ["#04131f", "#0f4c75"], accent: "#7dd3fc",
      name: { zh: "Agent 指挥家", en: "Agent Conductor", ja: "エージェント指揮者" },
      lead: { zh: "最忙的时候，我有", en: "At my busiest, I was conducting", ja: "いちばん忙しい時、同時に指揮していたのは" },
    },
    solo: {
      stats: ["projects", "commits", "days", "newProjects", "streak"], colors: ["#1c0726", "#6b1d5c"], accent: "#f0abfc",
      name: { zh: "超级个体", en: "One-Person Team", ja: "ひとりチーム" },
      lead: { zh: "一个人，一整年，推进了", en: "One person. One year.", ja: "ひとりで一年、動かしたのは" },
    },
    engineer: {
      stats: ["lines", "commits", "deleted", "repos", "streak"], colors: ["#04140f", "#0f5c4a"], accent: "#6ee7b7",
      name: { zh: "硬核工程师", en: "The Engineer", ja: "職人エンジニア" },
      lead: { zh: "今年，我和 AI 一起写下了", en: "This year my AI and I wrote", ja: "今年、AIと一緒に書いたのは" },
    },
    growth: {
      stats: ["growth", "lines", "newProjects", "days", "commits"], colors: ["#07122a", "#1d4f91"], accent: "#93c5fd",
      name: { zh: "成长型开发者", en: "Level Up", ja: "急成長デベロッパー" },
      lead: { zh: "今年，我的月代码产量跃升了", en: "This year my monthly output jumped", ja: "今年、月間のコード量が伸びた" },
    },
    efficiency: {
      stats: ["steps", "turns", "longestRun", "prompts", "peakAgents"], colors: ["#06160c", "#1f6b3a"], accent: "#86efac",
      name: { zh: "放手派", en: "The Delegator", ja: "任せ上手" },
      lead: { zh: "我说一句，AI 平均接着做", en: "One sentence from me, and my AI takes", ja: "ひと言の依頼で、AIが進めるのは" },
    },
    fun: {
      stats: ["peakHour", "lateNight", "prompts", "days", "streak"], colors: ["#22060f", "#7a1f3d"], accent: "#fda4af",
      name: { zh: "AI 搭子", en: "AI Buddy", ja: "AIの相棒" },
      lead: { zh: "我和 AI 最常见面的时刻", en: "When my AI and I meet most", ja: "AIと一番よく会う時間" },
      phraseLead: { zh: "今年，我对 AI 说得最多的话是", en: "What I said to my AI most this year", ja: "今年いちばんAIに言った言葉" },
    },
    cluster: {
      stats: ["devices", "peakDevices", "peakAgents", "mainShare", "tokens"], colors: ["#0c0c0c", "#3a3a3a"], accent: "#fde68a",
      name: { zh: "多机指挥官", en: "Machine Fleet", ja: "マルチマシン使い" },
      lead: { zh: "今年，我的 AI 开发团队分布在", en: "This year my AI dev team ran on", ja: "今年、AI開発チームが動いたのは" },
    },
    starter: {
      stats: ["days", "prompts", "sessions", "projects", "tokens"], colors: ["#1f1200", "#8a5a00"], accent: "#fde68a",
      name: { zh: "AI 编程新星", en: "Rising Star", ja: "期待の新星" },
      lead: { zh: "今年，我和 AI 一起写代码的日子", en: "Days I coded with AI this year", ja: "今年、AIとコードを書いた日" },
    },
  };
  const TEMPLATE_IDS = Object.keys(TEMPLATES);

  const UI = {
    zh: { title: "年度称号", custom: "自定义称号", projects: "主要项目", times: "次", scan: "扫码生成你的", lang: "主力语言", year: "年度名片" },
    en: { title: "Title of the year", custom: "Self-titled", projects: "Projects", times: "times", scan: "Make yours", lang: "Top language", year: "Wrapped" },
    ja: { title: "今年の称号", custom: "自称", projects: "主なプロジェクト", times: "回", scan: "あなたのも作る", lang: "主な言語", year: "年間カード" },
  };

  // ---------------------------------------------------------------- text

  function esc(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f\u3040-\u30ff]/;

  /** Rough advance width in ems: CJK is square, Latin about half. */
  function units(text) {
    let n = 0;
    for (const ch of String(text)) {
      if (WIDE.test(ch)) n += 1;
      else if (ch === " ") n += 0.3;
      else if (/[A-Z0-9%@]/.test(ch)) n += 0.66;
      else n += 0.56;
    }
    return n;
  }

  /** Greedy wrap at `maxEm`: CJK breaks anywhere, Latin at spaces. */
  function wrap(text, maxEm) {
    const tokens = String(text).match(/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f\u3040-\u30ff][，。、」』！？：；）]*|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f\u3040-\u30ff]+\s*|\s+/g) || [String(text)];
    const lines = [];
    let line = "";
    for (const token of tokens) {
      if (line && units(line + token.trimEnd()) > maxEm) {
        lines.push(line.trimEnd());
        line = token.trimStart();
      } else line += token;
    }
    if (line.trim()) lines.push(line.trimEnd());
    return lines;
  }

  function fit(text, width, max) {
    return Math.max(12, Math.min(max, Math.floor(width / Math.max(1, units(text) * 1.1))));
  }

  /** User text: no control or bidi characters, single line, at most `max` characters. */
  function cleanText(value, max) {
    if (typeof value !== "string") return "";
    const chars = [...value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim()];
    return chars.slice(0, max).join("");
  }

  // ---------------------------------------------------------------- numbers

  /** The person's own words, never translated, in the card language's quotation marks. */
  function quote(text, lang) {
    return lang === "en" ? `“${text}”` : `「${text}」`;
  }

  function group(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function fixed(v) {
    return v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, "");
  }

  function big(n, lang) {
    if (lang !== "en") {
      const yi = lang === "ja" ? "億" : "亿";
      if (n >= 1e8) return fixed(n / 1e8) + yi;
      if (n >= 1e4) return fixed(n / 1e4) + "万";
      return group(n);
    }
    for (const [size, suffix] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (n >= size) return fixed(n / size) + suffix;
    return group(n);
  }

  function duration(ms, lang) {
    const minutes = Math.max(1, Math.round(ms / 60000));
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (lang === "zh") return h ? (m ? `${h} 小时 ${m} 分` : `${h} 小时`) : `${m} 分钟`;
    if (lang === "ja") return h ? (m ? `${h}時間${m}分` : `${h}時間`) : `${m}分`;
    return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m} min`;
  }

  function hour(h, lang) {
    if (lang === "en") return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
    if (lang === "ja") return `${h < 12 ? "午前" : "午後"}${h % 12 || (h < 12 ? 0 : 12)}時`;
    const part = h < 6 ? "凌晨" : h < 12 ? "上午" : h < 14 ? "中午" : h < 18 ? "下午" : "晚上";
    return `${part} ${h > 12 ? h - 12 : h} 点`;
  }

  function percent(share) {
    const p = share * 100;
    return (p < 10 ? p.toFixed(1).replace(/\.0$/, "") : String(Math.round(p))) + "%";
  }

  /** A stat's value as shown on a card. */
  function format(id, value, lang) {
    const stat = STATS[id];
    if (!stat) return "";
    switch (stat.fmt) {
      case "big": return big(value, lang);
      case "dur": return duration(value, lang);
      case "pct": return percent(value);
      case "x": return `${fixed(value)}×`;
      case "hour": return hour(value, lang);
      default: return group(value);
    }
  }

  // Figures that take in the usage estimated for a period whose logs are gone.
  const ESTIMATED = ["tokens", "mainShare"];

  function label(id, lang, estimated) {
    if (!STATS[id]) return "";
    return STATS[id][lang] + (estimated && ESTIMATED.includes(id) ? { zh: "（含估算）", en: " (incl. estimate)", ja: "（推定を含む）" }[lang] : "");
  }

  // ---------------------------------------------------------------- data

  /**
   * The canonical ShareData, or null. Unknown fields are dropped, every value
   * is range-checked, every string trimmed to length. Accepts its own output.
   */
  function sanitize(input) {
    if (!input || typeof input !== "object" || input.v !== 1) return null;
    const year = Number(input.year);
    if (!Number.isInteger(year) || year < 2020 || year > 2100) return null;
    const lang = LANGS.includes(input.lang) ? input.lang : "en";
    const template = TEMPLATE_IDS.includes(input.template) ? input.template : "starter";
    const theme = THEMES.includes(input.theme) ? input.theme : "classic";
    const ratio = RATIO_KEYS.includes(input.ratio) ? input.ratio : "4:5";
    const stats = [];
    for (const item of Array.isArray(input.stats) ? input.stats : []) {
      if (stats.length >= MAX_STATS) break;
      const id = item && item.id;
      const value = Number(item && item.value);
      const stat = STATS[id];
      if (!stat || stats.some((s) => s.id === id) || !Number.isFinite(value) || value < 0 || value > stat.max) continue;
      stats.push({ id, value: stat.fmt === "pct" || stat.fmt === "x" ? Math.round(value * 1000) / 1000 : Math.round(value) });
    }
    const out = {
      v: 1, year, lang, template, theme, ratio,
      nick: cleanText(typeof input.nick === "string" ? input.nick.replace(/^\s*@+/, "") : "", 24),
      title: cleanText(input.title, 16),
      stats,
      qr: input.qr === true,
    };
    const phrase = input.phrase;
    if (phrase && typeof phrase === "object") {
      const text = cleanText(phrase.text, 12);
      const count = Number(phrase.count);
      if (text && Number.isInteger(count) && count > 0 && count < 1e7) out.phrase = { text, count };
    }
    if (Array.isArray(input.projects)) {
      const projects = input.projects.map((p) => cleanText(p, 24)).filter(Boolean).slice(0, 3);
      if (projects.length) out.projects = projects;
    }
    if (CODE_LANGS.includes(input.topLang)) out.topLang = input.topLang;
    if (input.estimated === true && stats.some((s) => ESTIMATED.includes(s.id))) out.estimated = true;
    return out;
  }

  function toBase64Url(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(text) {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  }

  /** Compact link payload: positions instead of names keep the QR code small. */
  function encode(input) {
    const d = sanitize(input);
    if (!d) return null;
    const packed = [1, d.year, LANGS.indexOf(d.lang), d.template, THEMES.indexOf(d.theme), RATIO_KEYS.indexOf(d.ratio), d.nick, d.title,
      d.stats.map((s) => [s.id, s.value]), d.phrase ? [d.phrase.text, d.phrase.count] : 0, d.projects || 0, d.qr ? 1 : 0, d.topLang || 0, ...(d.estimated ? [1] : [])];
    return toBase64Url(JSON.stringify(packed));
  }

  function decode(text) {
    if (typeof text !== "string" || !text || text.length > MAX_LINK || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
    try {
      const p = JSON.parse(fromBase64Url(text));
      if (!Array.isArray(p) || p[0] !== 1) return null;
      return sanitize({
        v: 1, year: p[1], lang: LANGS[p[2]], template: p[3], theme: THEMES[p[4]], ratio: RATIO_KEYS[p[5]], nick: p[6], title: p[7],
        stats: Array.isArray(p[8]) ? p[8].map((s) => (Array.isArray(s) ? { id: s[0], value: s[1] } : null)) : [],
        phrase: Array.isArray(p[9]) ? { text: p[9][0], count: p[9][1] } : undefined,
        projects: Array.isArray(p[10]) ? p[10] : undefined, qr: p[11] === 1, topLang: p[12], estimated: p[13] === 1,
      });
    } catch (e) {
      return null;
    }
  }

  /** Link that rebuilds this card on the public page, or null when it is too long for a QR code. */
  function shareUrl(data) {
    const code = encode(data);
    return code && code.length <= MAX_LINK ? `${SITE}#${code}` : null;
  }

  function cardTitle(d) {
    return d.title || TEMPLATES[d.template].name[d.lang];
  }

  /** Text to paste beside the card: only what the card itself shows. */
  function shareText(input) {
    const d = sanitize(input);
    if (!d) return "";
    const L = d.lang;
    const lines = [];
    const head = { zh: `我的 ${d.year} AI 编程年度名片：${cardTitle(d)}`, en: `My ${d.year} AI coding Wrapped: ${cardTitle(d)}`, ja: `私の ${d.year} AIコーディング年間カード：${cardTitle(d)}` }[L];
    lines.push(head, "");
    if (d.template === "fun" && d.phrase) {
      lines.push(`${TEMPLATES.fun.phraseLead[L]}${L === "en" ? " " : ""}${quote(d.phrase.text, L)}${L === "en" ? ` (${group(d.phrase.count)} times)` : ` ${group(d.phrase.count)} ${UI[L].times}`}`);
    }
    for (const s of d.stats) lines.push(`· ${format(s.id, s.value, L)} ${label(s.id, L, d.estimated)}`);
    if (d.topLang) lines.push(`· ${UI[L].lang}: ${d.topLang}`);
    lines.push("", { zh: "在本机生成你自己的（无需注册，不上传编程记录）：", en: "Make yours on your own machine (no sign-up, nothing uploaded):", ja: "自分のPCで作れます（登録不要・履歴はアップロードされません）：" }[L]);
    lines.push(SITE);
    return lines.join("\n");
  }

  // ---------------------------------------------------------------- QR

  /** QR code as SVG rects in a `size`-pixel square at (x, y), with a white quiet zone. */
  function qrSvg(text, x, y, size, level) {
    const qr = qrcode(0, level || "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const cell = size / (n + 4);
    let path = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) path += `M${(x + (c + 2) * cell).toFixed(2)} ${(y + (r + 2) * cell).toFixed(2)}h${cell.toFixed(2)}v${cell.toFixed(2)}h-${cell.toFixed(2)}z`;
      }
    }
    return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size * 0.06)}" fill="#fff"/><path d="${path}" fill="#111"/>`;
  }

  /** QR modules as rows of booleans (for drawing in a terminal). */
  function qrMatrix(text) {
    const qr = qrcode(0, "L");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const rows = [];
    for (let r = 0; r < n; r++) {
      const row = [];
      for (let c = 0; c < n; c++) row.push(qr.isDark(r, c));
      rows.push(row);
    }
    return rows;
  }

  /** A standalone QR code SVG, for showing a link on screen. */
  function qrImage(text, size) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${qrSvg(text, 0, 0, size, "M")}</svg>`;
  }

  // ---------------------------------------------------------------- card

  const THEME_STYLE = {
    classic: (t) => ({ bg: [t.colors[0], t.colors[1]], ink: "#fff", sub: "rgba(255,255,255,0.72)", accent: t.accent, tile: "#fff", tileOp: 0.08, chip: "#000", chipOp: 0.34, line: "#fff" }),
    mono: () => ({ bg: ["#f4f1ea", "#e9e4d8"], ink: "#111111", sub: "#55524a", accent: "#111111", tile: "#000", tileOp: 0.05, chip: "#111", chipOp: 1, line: "#111" }),
    festive: () => ({ bg: ["#ff2e63", "#6a2cf5"], ink: "#fff", sub: "rgba(255,255,255,0.85)", accent: "#ffe14d", tile: "#fff", tileOp: 0.16, chip: "#000", chipOp: 0.3, line: "#fff" }),
  };

  function brandMark(x, cy, r) {
    return `<circle cx="${x + r}" cy="${cy}" r="${r}" fill="#338ced"/><circle cx="${x + r * 2.3}" cy="${cy}" r="${r}" fill="#e76624" fill-opacity="0.92"/>`;
  }

  function confetti(W, H) {
    // Fixed positions: the same card always draws the same way.
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const colors = ["#ffe14d", "#00e0ff", "#ffffff", "#7cff8a", "#ff9ad5"];
    let out = "";
    for (let i = 0; i < 46; i++) {
      const x = Math.round(rand() * W);
      const y = Math.round(rand() * H);
      const c = colors[i % colors.length];
      const o = (0.25 + rand() * 0.45).toFixed(2);
      out += i % 3 === 0
        ? `<circle cx="${x}" cy="${y}" r="${4 + Math.round(rand() * 6)}" fill="${c}" fill-opacity="${o}"/>`
        : `<rect x="${x}" y="${y}" width="${8 + Math.round(rand() * 10)}" height="${4 + Math.round(rand() * 4)}" fill="${c}" fill-opacity="${o}" transform="rotate(${Math.round(rand() * 180)} ${x} ${y})"/>`;
    }
    return out;
  }

  function txt(x, y, content, attrs) {
    return `<text x="${x}" y="${Math.round(y)}" ${attrs}>${esc(content)}</text>`;
  }

  let renderCount = 0;

  /** The card as an SVG string. */
  function render(input) {
    const d = sanitize(input);
    if (!d) return "";
    const L = d.lang;
    const t = TEMPLATES[d.template];
    const s = THEME_STYLE[d.theme](t);
    const [W, H] = RATIOS[d.ratio];
    const PAD = 80;
    const inner = W - 2 * PAD;
    const square = d.ratio === "1:1";
    const tall = d.ratio === "9:16";
    const parts = [];
    // Several cards can share one page: each needs its own gradient id.
    const bg = `wk${++renderCount}`;

    parts.push(`<defs><linearGradient id="${bg}" x1="0" y1="0" x2="0.7" y2="1"><stop offset="0" stop-color="${s.bg[0]}"/><stop offset="1" stop-color="${s.bg[1]}"/></linearGradient></defs>`);
    parts.push(`<rect width="${W}" height="${H}" fill="url(#${bg})"/>`);
    if (d.theme === "classic") {
      parts.push(`<circle cx="${W - 60}" cy="150" r="270" fill="${s.accent}" fill-opacity="0.09"/><circle cx="60" cy="${H - 160}" r="210" fill="${s.accent}" fill-opacity="0.06"/>`);
    } else if (d.theme === "festive") {
      parts.push(`<circle cx="${W - 40}" cy="${Math.round(H * 0.18)}" r="300" fill="#00d4ff" fill-opacity="0.28"/>`, confetti(W, H));
    } else {
      parts.push(`<rect x="28" y="28" width="${W - 56}" height="${H - 56}" fill="none" stroke="#111" stroke-width="3"/>`);
    }

    // Header: what this is, and whose.
    parts.push(txt(PAD, 108, `${d.year} ${UI[L].year}`.toUpperCase(), `font-size="28" font-weight="700" letter-spacing="4" fill="${s.accent}"`));
    if (d.nick) parts.push(txt(W - PAD, 108, `@${d.nick}`, `font-size="${fit("@" + d.nick, inner * 0.5, 32)}" font-weight="700" text-anchor="end" fill="${s.ink}"`));

    // Footer band first: everything else fits above it.
    const footerTop = H - (d.qr ? 220 : 170);
    let y = tall ? 260 : square ? 190 : 210;
    const gap = tall ? 1.5 : square ? 0.75 : 1;

    // Lead line and the big figure. On a tall card the block is centred later.
    const contentStart = parts.length;
    const hero = d.stats[0];
    const usePhrase = d.template === "fun" && d.phrase;
    const leadText = usePhrase ? t.phraseLead[L] : t.lead[L];
    const leadSize = square ? 44 : 52;
    for (const line of wrap(leadText, inner / leadSize / 1.05).slice(0, 2)) {
      parts.push(txt(PAD, y + leadSize, line, `font-size="${leadSize}" font-weight="600" fill="${s.ink}" fill-opacity="0.92"`));
      y += Math.round(leadSize * 1.3);
    }
    y += Math.round(16 * gap);
    let heroValue = "";
    let heroLabel = "";
    if (usePhrase) {
      heroValue = quote(d.phrase.text, L);
      heroLabel = L === "en" ? `${group(d.phrase.count)} times` : `${group(d.phrase.count)} ${UI[L].times}`;
    } else if (hero) {
      heroValue = format(hero.id, hero.value, L);
      heroLabel = label(hero.id, L, d.estimated);
    }
    if (heroValue) {
      const size = fit(heroValue, inner, tall ? 230 : square ? 160 : 200);
      parts.push(txt(PAD - 4, y + size * 0.86, heroValue, `font-size="${size}" font-weight="900" letter-spacing="-2" fill="${s.accent}"`));
      y += Math.round(size * 0.86) + Math.round(20 * gap);
      if (heroLabel) {
        parts.push(txt(PAD, y + 40, heroLabel, `font-size="${fit(heroLabel, inner, 40)}" font-weight="600" fill="${s.ink}" fill-opacity="0.85"`));
        y += 40;
      }
    }
    y += Math.round(44 * gap);

    // Title of the year: the person's own words are marked as such.
    const title = cardTitle(d);
    const titleTag = d.title ? UI[L].custom : UI[L].title;
    const titleSize = square ? 40 : 46;
    const titleW = Math.min(inner, Math.round(units(title) * titleSize * 1.08 + 64));
    parts.push(`<rect x="${PAD}" y="${y}" width="${titleW}" height="${titleSize + 40}" rx="${(titleSize + 40) / 2}" fill="${s.accent}" fill-opacity="${d.theme === "mono" ? 1 : 0.18}" stroke="${s.accent}" stroke-opacity="0.7" stroke-width="2"/>`);
    parts.push(txt(PAD + 32, y + titleSize + 8, title, `font-size="${fit(title, titleW - 64, titleSize)}" font-weight="800" fill="${d.theme === "mono" ? "#f4f1ea" : s.ink}"`));
    parts.push(txt(PAD + titleW + 20, y + titleSize + 6, titleTag, `font-size="24" fill="${s.sub}"`));
    y += titleSize + 40;

    // Tiles fill the band between the title and the footer.
    const tiles = (usePhrase ? d.stats : d.stats.slice(1)).slice(0, 4);
    const extra = [];
    if (d.topLang) extra.push(`${UI[L].lang} · ${d.topLang}`);
    if (d.projects) extra.push(`${UI[L].projects} · ${d.projects.join(" · ")}`);
    const extraH = extra.length * 42;
    const bottom = footerTop - 36 - extraH;
    const top = y + Math.round(40 * gap);
    if (tiles.length) {
      const cols = tiles.length === 1 ? 1 : 2;
      const rows = Math.ceil(tiles.length / cols);
      const tileGap = 20;
      const tileH = Math.max(96, Math.min(tall ? 170 : 150, Math.floor((bottom - top - tileGap * (rows - 1)) / rows)));
      const tileW = (inner - tileGap * (cols - 1)) / cols;
      const gridTop = top;
      tiles.forEach((stat, i) => {
        const tx = PAD + (i % cols) * (tileW + tileGap);
        const ty = gridTop + Math.floor(i / cols) * (tileH + tileGap);
        const value = format(stat.id, stat.value, L);
        const lab = label(stat.id, L, d.estimated);
        const vSize = fit(value, tileW - 48, Math.min(64, Math.round(tileH * 0.42)));
        const lSize = fit(lab, tileW - 48, 24);
        parts.push(`<rect x="${tx}" y="${ty}" width="${tileW}" height="${tileH}" rx="20" fill="${s.tile}" fill-opacity="${s.tileOp}"/>`);
        const block = vSize + 14 + lSize;
        const vy = ty + (tileH - block) / 2 + vSize * 0.85;
        parts.push(txt(tx + 24, vy, value, `font-size="${vSize}" font-weight="800" fill="${s.ink}"`));
        parts.push(txt(tx + 24, vy + 14 + lSize, lab, `font-size="${lSize}" fill="${s.sub}"`));
      });
      y = gridTop + rows * tileH + (rows - 1) * tileGap;
    }
    const slack = bottom - y;
    if (tall && slack > 40) {
      parts.splice(contentStart, 0, `<g transform="translate(0 ${Math.round(slack / 2)})">`);
      parts.push("</g>");
    }
    extra.forEach((line, i) => {
      parts.push(txt(PAD, footerTop - 30 - (extra.length - 1 - i) * 42, line, `font-size="${fit(line, inner, 28)}" fill="${s.sub}"`));
    });

    // Footer: brand, command, and (interactive version) a QR code of the public page.
    parts.push(`<line x1="${PAD}" x2="${W - PAD}" y1="${footerTop}" y2="${footerTop}" stroke="${s.line}" stroke-opacity="0.2"/>`);
    const brandY = footerTop + 52;
    parts.push(brandMark(PAD, brandY - 12, 15));
    parts.push(`<text x="${PAD + 56}" y="${brandY}" font-size="34"><tspan font-weight="800" fill="${s.ink}">${esc(BRAND)}</tspan><tspan fill="${s.ink}" fill-opacity="0.72"> · ${d.year} Wrapped</tspan></text>`);
    const chipY = footerTop + 72;
    const footerLink = "github.com/Holden-Lin/claudex-switch";
    const chipW = Math.round(footerLink.length * 22 * 0.6 + 48);
    parts.push(`<rect x="${PAD}" y="${chipY}" width="${chipW}" height="52" rx="14" fill="${s.chip}" fill-opacity="${s.chipOp}" stroke="${s.accent}" stroke-opacity="0.55" stroke-width="2"/>`);
    parts.push(txt(PAD + 24, chipY + 36, footerLink, `font-size="22" font-weight="600" fill="${d.theme === "mono" ? "#f4f1ea" : "#fff"}" font-family="${MONO}"`));
    if (d.qr) {
      const size = 150;
      const qx = W - PAD - size + 10;
      parts.push(txt(qx + size / 2, footerTop + 34, UI[L].scan, `font-size="22" font-weight="700" text-anchor="middle" fill="${s.ink}"`));
      parts.push(qrSvg(SITE, qx, footerTop + 50, size, "M"));
    }

    const aria = `${cardTitle(d)} · ${heroValue} ${heroLabel}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family='${FONT}' role="img" aria-label="${esc(aria)}">${parts.join("")}</svg>`;
  }

  /** Browser only: an SVG string as a PNG Blob. */
  function toPng(svg, width, height) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("export failed"))), "image/png");
      };
      img.onerror = () => reject(new Error("render failed"));
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  }

  function size(input) {
    const d = sanitize(input);
    return d ? RATIOS[d.ratio] : RATIOS["4:5"];
  }

  function fileName(input, index) {
    const d = sanitize(input);
    const year = d ? d.year : "";
    return `Claudex-Switch-Wrapped-${year}-${d ? d.template : "card"}${index ? "-" + index : ""}.png`;
  }

  return {
    BRAND, COMMAND, SITE, REPO, LANGS, THEMES, RATIOS: RATIO_KEYS, STATS, TEMPLATES, UI, CODE_LANGS,
    sanitize, encode, decode, shareUrl, shareText, render, format, label, size, fileName, qrImage, qrMatrix, toPng, esc, cardTitle,
  };
}
