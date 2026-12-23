import { DIRECT_COMMAND, INSTALLED_COMMAND, REPO_URL, WRAPPED_COMMAND } from "../brand";
import { KIT_SCRIPT, type ShareData } from "./share";

// The public page, served from GitHub Pages at /claudex-switch/wrapped/.
// Two jobs: a landing page for someone who saw a card and wants their own,
// and a viewer that rebuilds a card from the link a phone scanned (the card's
// figures live in the URL fragment, which browsers never send to the server).
// Static, no analytics, no third-party requests.

export const PNG_COMMAND = `npx -y @claudex-switch/wrapped --png`;

/** What to paste to an agent that can reach the person's development machine. */
export const AGENT_PROMPTS = {
  zh: `请在我的开发电脑上生成我的 AI 编程年度报告（Claudex Switch Wrapped）。
项目：${REPO_URL}（npm 包 @claudex-switch/wrapped）
1. 核实程序来自上面的 GitHub 项目。
2. 若 npm 包尚未发布，运行：${DIRECT_COMMAND} --png
   npm 发布后可运行：${PNG_COMMAND}
3. 把输出里列出的年度名片 PNG，通过我们现在的私聊发给我。
不要上传原始日志、代码、密钥或完整的私人报告，只发名片图片。`,
  en: `Please make my AI coding year-in-review (Claudex Switch Wrapped) on my development machine.
Project: ${REPO_URL} (npm package @claudex-switch/wrapped)
1. First check that the program comes from that GitHub project.
2. If npm is not published yet, run: ${DIRECT_COMMAND} --png
   After publication: ${PNG_COMMAND}
3. Send me the card PNGs it lists, in this private chat.
Do not upload raw logs, code, keys or the full private report. Only send the card images.`,
  ja: `私の開発用PCで、AIコーディングの年間レポート（Claudex Switch Wrapped）を作ってください。
プロジェクト：${REPO_URL}（npm パッケージ @claudex-switch/wrapped）
1. まず、この npm パッケージが上の GitHub プロジェクトのものか確認してください。
2. npm公開前は直接実行：${DIRECT_COMMAND} --png
   公開後：${PNG_COMMAND}
3. 出力に表示された年間カードの PNG を、このプライベートチャットで送ってください。
生のログ、コード、キー、レポート全体はアップロードしないでください。送るのはカード画像だけです。`,
};

const SAMPLE_BASE = { v: 1 as const, year: 2026, theme: "classic" as const, ratio: "4:5" as const, nick: "", title: "", qr: false };

/** Made-up cards for the landing page, never a real person's year. */
export const SAMPLE_CARDS: Array<Omit<ShareData, "lang" | "phrase"> & { phrase?: { text: Record<ShareData["lang"], string>; count: number } }> = [
  { ...SAMPLE_BASE, template: "conductor", theme: "festive", stats: [{ id: "peakAgents", value: 12 }, { id: "steps", value: 14 }, { id: "longestRun", value: 11_520_000 }, { id: "sessions", value: 1_284 }] },
  { ...SAMPLE_BASE, template: "tokens", stats: [{ id: "tokens", value: 18_600_000_000 }, { id: "models", value: 14 }, { id: "tools", value: 3 }, { id: "days", value: 287 }] },
  { ...SAMPLE_BASE, template: "fun", theme: "mono", phrase: { text: { zh: "继续", en: "continue", ja: "続けて" }, count: 1_284 }, stats: [{ id: "peakHour", value: 23 }, { id: "lateNight", value: 0.27 }, { id: "prompts", value: 6_420 }, { id: "streak", value: 41 }] },
  { ...SAMPLE_BASE, template: "solo", stats: [{ id: "projects", value: 47 }, { id: "commits", value: 3_842 }, { id: "days", value: 287 }, { id: "newProjects", value: 11 }] },
  { ...SAMPLE_BASE, template: "cluster", stats: [{ id: "devices", value: 4 }, { id: "peakDevices", value: 3 }, { id: "peakAgents", value: 17 }, { id: "mainShare", value: 0.74 }] },
];

const T = {
  zh: {
    title: "2026 AI 编程年度报告 · Claudex Switch Wrapped", hero: "What did you build with AI in 2026?",
    sub: "生成属于你的 AI 编程年度报告。", sub2: "无需注册，在你自己的电脑上分析编程历史，不上传任何记录。",
    cta: "生成我的年度报告", samples: "看看别人能生成什么", sampleNote: "示例数据，不是真实用户",
    metrics: "本浏览器统计", metricsNote: "仅保存在本浏览器，不上传。计数是访问和按钮操作，不代表成功生成或安装。", metricsExport: "导出统计 JSON", direct: "直接从 GitHub 下载并运行（需要 Node.js 18+）；npm 发布后也可用下方命令。", desktopTitle: "在电脑上：一条命令", copy: "复制", copied: "已复制",
    steps: ["打开终端（macOS「终端」、Windows「PowerShell」）", "粘贴并运行上面的命令（需要 Node.js 18+）", "浏览器里会打开你的报告，挑一张年度名片保存或分享"],
    sources: "统计来源：Claude Code、Codex、OpenCode、Antigravity、Cursor、CodeBuddy 的本地记录，以及 git 提交。",
    privacy: "隐私：只读本机记录，不读密钥和账号凭据，不联网上传。分享出去的只有你选中的数字。",
    installed: "已经装了 Claudex Switch？运行", mobileTitle: "在手机上？三种方式",
    mobileNote: "年度报告要读取电脑上的 AI 编程记录，手机浏览器本身读不到。需要一台保存着这些记录的电脑，或一个能操作那台电脑的 AI Agent。",
    m1: "让我的 AI 帮我生成", m1d: "把下面这段话发给能操作你开发电脑的 Agent（Claude Code、Codex、OpenClaw、Telegram Bot 等）。",
    m2: "把命令发给自己，稍后在电脑上运行", m2d: "发到微信文件传输助手、邮件或备忘录。", send: "发给自己", mail: "用邮件发送",
    m3: "先看看示例", projectTitle: "Wrapped 是 Claudex Switch 的一个功能",
    project: ["一个终端里管理多个 Claude Code、Codex、OpenCode 账号", "随时查看每个账号剩余额度和重置时间", "观察近期 AI 编程用量和代码产出趋势"],
    github: "在 GitHub 上查看 Claudex Switch",
    viewerTitle: "这是一张 AI 编程年度名片", save: "保存图片", share: "分享图片", copyText: "复制分享文案", copyCmd: "复制生成命令",
    longPress: "手机上也可以长按图片保存到相册。", interactive: "互动版（加「扫码生成你的」二维码）", mine: "生成我自己的",
    bad: "这个链接里的卡片无法识别，已为你打开活动首页。", sendText: "在电脑上运行，生成我的 AI 编程年度报告：",
    theme: "主题", ratio: "尺寸", themes: { classic: "品牌", mono: "极简", festive: "庆典" },
  },
  en: {
    title: "2026 AI Coding Wrapped · Claudex Switch", hero: "What did you build with AI in 2026?",
    sub: "Make your own AI coding year in review.", sub2: "No sign-up. It reads your coding history on your own computer and uploads nothing.",
    cta: "Make my Wrapped", samples: "See what people get", sampleNote: "Sample data, not a real person",
    metrics: "This browser’s metrics", metricsNote: "Stored only in this browser. Actions do not confirm a successful report or installation.", metricsExport: "Export metrics JSON", direct: "Download and run from GitHub (Node.js 18+). After npm publication, the command below also works.", desktopTitle: "On a computer: one command", copy: "Copy", copied: "Copied",
    steps: ["Open a terminal (Terminal on macOS, PowerShell on Windows)", "Paste and run the command above (needs Node.js 18+)", "Your report opens in the browser: pick a card to save or share"],
    sources: "Counts: local history of Claude Code, Codex, OpenCode, Antigravity, Cursor and CodeBuddy, plus your git commits.",
    privacy: "Privacy: reads only local history, never keys or account credentials, uploads nothing. Only the figures you pick are shared.",
    installed: "Already have Claudex Switch? Run", mobileTitle: "On your phone? Three ways",
    mobileNote: "The report reads AI coding history stored on a computer; a phone browser can't see it. You need the computer that has that history, or an AI agent that can work on it.",
    m1: "Ask my AI to make it", m1d: "Send this to an agent that can work on your dev machine (Claude Code, Codex, OpenClaw, a Telegram bot…).",
    m2: "Send the command to myself for later", m2d: "To your notes, email or a chat with yourself.", send: "Send to myself", mail: "Email it",
    m3: "See samples first", projectTitle: "Wrapped is one feature of Claudex Switch",
    project: ["Manage several Claude Code, Codex and OpenCode accounts from one terminal", "See each account's remaining quota and reset time", "Watch your recent AI coding usage and output trends"],
    github: "See Claudex Switch on GitHub",
    viewerTitle: "An AI coding Wrapped card", save: "Save image", share: "Share image", copyText: "Copy share text", copyCmd: "Copy the command",
    longPress: "On a phone you can also long-press the image to save it.", interactive: "Interactive (adds a “make yours” QR code)", mine: "Make my own",
    bad: "That link's card couldn't be read, so here's the main page.", sendText: "Run on a computer to make my AI coding Wrapped:",
    theme: "Theme", ratio: "Size", themes: { classic: "Brand", mono: "Minimal", festive: "Party" },
  },
  ja: {
    title: "2026 AIコーディング年間レポート · Claudex Switch Wrapped", hero: "What did you build with AI in 2026?",
    sub: "あなただけのAIコーディング年間レポートを。", sub2: "登録不要。自分のPCでコーディング履歴を分析し、何もアップロードしません。",
    cta: "年間レポートを作る", samples: "どんなカードができる？", sampleNote: "サンプルデータです",
    metrics: "このブラウザの統計", metricsNote: "ブラウザ内のみ保存。操作回数は生成やインストールの成功を示しません。", metricsExport: "統計JSONを保存", direct: "GitHubから直接実行できます（Node.js 18+）。npm公開後は下のコマンドも利用できます。", desktopTitle: "PCで：コマンドひとつ", copy: "コピー", copied: "コピーしました",
    steps: ["ターミナルを開く（macOS は「ターミナル」、Windows は PowerShell）", "上のコマンドを貼り付けて実行（Node.js 18 以上）", "ブラウザでレポートが開くので、カードを選んで保存・共有"],
    sources: "集計対象：Claude Code・Codex・OpenCode・Antigravity・Cursor・CodeBuddy のローカル履歴と git コミット。",
    privacy: "プライバシー：ローカルの履歴だけを読み、キーや認証情報は読まず、何もアップロードしません。共有されるのは選んだ数字だけです。",
    installed: "Claudex Switch をインストール済みなら", mobileTitle: "スマホから？3つの方法",
    mobileNote: "レポートはPCに保存されたAIコーディング履歴を読みます。スマホのブラウザからは読めないため、履歴のあるPCか、そのPCを操作できるAIエージェントが必要です。",
    m1: "自分のAIに作ってもらう", m1d: "開発用PCを操作できるエージェント（Claude Code、Codex、OpenClaw、Telegram ボットなど）に送ってください。",
    m2: "コマンドを自分に送って後でPCで実行", m2d: "メモ、メール、自分宛てチャットへ。", send: "自分に送る", mail: "メールで送る",
    m3: "まずサンプルを見る", projectTitle: "Wrapped は Claudex Switch の機能のひとつです",
    project: ["Claude Code・Codex・OpenCode の複数アカウントをひとつのターミナルで管理", "各アカウントの残り枠とリセット時刻を確認", "最近のAIコーディング利用量とアウトプットの推移"],
    github: "GitHub で Claudex Switch を見る",
    viewerTitle: "AIコーディング年間カード", save: "画像を保存", share: "画像を共有", copyText: "共有テキストをコピー", copyCmd: "コマンドをコピー",
    longPress: "スマホでは画像を長押しして写真に保存することもできます。", interactive: "インタラクティブ版（「あなたのも作る」QR付き）", mine: "自分のを作る",
    bad: "リンクのカードを読み取れなかったため、トップページを表示しています。", sendText: "PCで実行して、AIコーディング年間レポートを作る：",
    theme: "テーマ", ratio: "サイズ", themes: { classic: "ブランド", mono: "ミニマル", festive: "お祝い" },
  },
};

export function renderSite(): string {
  const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">
<title>Claudex Switch · 2026 Wrapped</title>
<meta name="description" content="Make your AI coding year in review: one command, made on your own machine, nothing uploaded.">
<style>
* { box-sizing: border-box; }
html, body { margin: 0; background: #05060a; color: #fff; font: 16px/1.55 "PingFang SC","Hiragino Sans","Noto Sans CJK SC","Microsoft YaHei",system-ui,-apple-system,"Segoe UI",sans-serif; }
a { color: #c4b5fd; }
main { max-width: 1080px; margin: 0 auto; padding: 20px 18px 60px; }
nav { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.brand { display: flex; align-items: center; gap: 8px; font-weight: 800; }
.brand i { width: 14px; height: 14px; border-radius: 50%; display: inline-block; background: #338ced; } .brand i + i { margin-left: -12px; background: #e76624; }
.langs button { background: none; border: 0; color: rgba(255,255,255,.6); font: inherit; cursor: pointer; padding: 4px 6px; } .langs button.on { color: #fff; font-weight: 700; }
h1 { font-size: clamp(34px, 7vw, 64px); line-height: 1.08; margin: 34px 0 12px; letter-spacing: -.02em; }
.sub { font-size: clamp(17px, 2.6vw, 21px); color: rgba(255,255,255,.86); margin: 0; } .sub2 { color: rgba(255,255,255,.6); margin: 6px 0 0; }
.ctas { display: flex; flex-wrap: wrap; gap: 10px; margin: 22px 0 8px; }
.btn { display: inline-block; background: rgba(255,255,255,.1); color: #fff; border: 1px solid rgba(255,255,255,.2); border-radius: 999px; padding: 10px 18px; font: inherit; cursor: pointer; text-decoration: none; }
.btn.primary { background: #fff; color: #05060a; font-weight: 700; border-color: #fff; }
.strip { display: flex; gap: 14px; overflow-x: auto; scroll-snap-type: x mandatory; padding: 18px 2px 8px; }
.strip figure { margin: 0; flex: 0 0 min(72vw, 300px); scroll-snap-align: start; }
.strip svg, .viewer svg, .viewer img { width: 100%; height: auto; display: block; border-radius: 14px; box-shadow: 0 16px 40px rgba(0,0,0,.45); }
.note { color: rgba(255,255,255,.5); font-size: 13px; }
section { margin-top: 40px; }
h2 { font-size: 24px; margin: 0 0 12px; }
.cmd { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.cmd code { flex: 1 1 260px; padding: 12px 14px; border-radius: 12px; background: #11131c; border: 1px solid rgba(196,181,253,.45); font: 600 15px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; overflow-x: auto; white-space: nowrap; }
ol { padding-left: 20px; } li { margin: 4px 0; }
.cards3 { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
.box { background: #0d0f17; border: 1px solid rgba(255,255,255,.12); border-radius: 14px; padding: 16px; }
.box h3 { margin: 0 0 6px; font-size: 17px; }
.box p { margin: 0 0 10px; color: rgba(255,255,255,.72); font-size: 14px; }
pre.prompt { white-space: pre-wrap; background: #05060a; border: 1px solid rgba(255,255,255,.14); border-radius: 10px; padding: 10px; font: 13px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; max-height: 220px; overflow-y: auto; margin: 0 0 10px; }
.mobile-first { display: none; }
body.touch .mobile-first { display: block; } body.touch .desktop-first { order: 2; }
.flow { display: flex; flex-direction: column; }
ul.pitch { padding-left: 20px; color: rgba(255,255,255,.82); }
.viewer { display: none; max-width: 560px; margin: 0 auto; }
body.viewing .viewer { display: block; } body.viewing .landing { display: none; }
.viewer .controls { display: flex; flex-wrap: wrap; gap: 6px; margin: 14px 0; }
.viewer .controls button { padding: 6px 12px; font-size: 14px; } .viewer .controls button.on { background: #fff; color: #05060a; font-weight: 700; }
.toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); background: #fff; color: #05060a; padding: 8px 18px; border-radius: 999px; font-weight: 700; opacity: 0; transition: opacity .2s; pointer-events: none; z-index: 5; }
.toast.show { opacity: 1; }
textarea.manual { width: 100%; height: 140px; background: #05060a; color: #fff; border: 1px solid rgba(255,255,255,.2); border-radius: 8px; padding: 8px; display: none; margin-top: 8px; font: 13px/1.5 ui-monospace,Menlo,monospace; }
</style>
</head>
<body>
<main>
  <nav><div class="brand"><i></i><i></i>&nbsp;Claudex Switch · 2026 Wrapped</div><div class="langs" id="langs"></div></nav>

  <div class="viewer" id="viewer">
    <h1 style="font-size:28px;margin:22px 0 4px" data-t="viewerTitle"></h1>
    <div id="cardBox"></div>
    <p class="note" data-t="longPress"></p>
    <div class="controls" id="vThemes"></div>
    <div class="controls" id="vRatios"></div>
    <label class="note"><input type="checkbox" id="vQr"> <span data-t="interactive"></span></label>
    <div class="ctas">
      <button class="btn primary" id="vShare" data-t="share"></button>
      <button class="btn" id="vSave" data-t="save"></button>
      <button class="btn" id="vCopyText" data-t="copyText"></button>
      <button class="btn" id="vCopyCmd" data-t="copyCmd"></button>
    </div>
    <div class="ctas"><a class="btn primary" href="#" id="vMine" data-t="mine"></a><a class="btn" href="${REPO_URL}" rel="noopener" data-t="github"></a></div>
    <textarea class="manual" id="manual" readonly></textarea>
  </div>

  <div class="landing">
    <h1 data-t="hero"></h1>
    <p class="sub" data-t="sub"></p>
    <p class="sub2" data-t="sub2"></p>
    <div class="ctas"><a class="btn primary" href="#make" data-t="cta"></a><a class="btn" href="#samples" data-t="samples"></a></div>
    <div id="samples"><div class="strip" id="strip"></div><div class="note" data-t="sampleNote"></div></div>

    <div class="flow" id="make">
      <section class="mobile-first box">
        <h2 data-t="mobileTitle"></h2>
        <p class="note" data-t="mobileNote"></p>
        <div class="cards3">
          <div class="box"><h3>1 · <span data-t="m1"></span></h3><p data-t="m1d"></p><pre class="prompt" id="prompt"></pre><button class="btn primary" id="copyPrompt" data-t="copy"></button></div>
          <div class="box"><h3>2 · <span data-t="m2"></span></h3><p data-t="m2d"></p><button class="btn primary" id="sendSelf" data-t="send"></button> <a class="btn" id="mailSelf" data-t="mail"></a></div>
          <div class="box"><h3>3 · <span data-t="m3"></span></h3><a class="btn" href="#samples" data-t="samples"></a></div>
        </div>
      </section>
      <section class="desktop-first">
        <h2 data-t="desktopTitle"></h2>
        <p data-t="direct"></p><div class="cmd"><code id="directCmd">${DIRECT_COMMAND}</code><button class="btn primary" id="copyDirect" data-t="copy"></button></div>
        <div class="cmd"><code id="cmd">${WRAPPED_COMMAND}</code><button class="btn primary" id="copyCmd" data-t="copy"></button></div>
        <ol id="steps"></ol>
        <p class="note" data-t="sources"></p>
        <p class="note" data-t="privacy"></p>
        <p class="note"><span data-t="installed"></span> <code>${INSTALLED_COMMAND}</code></p>
      </section>
      <section class="box" style="display:block;order:3">
        <h2 data-t="projectTitle"></h2>
        <ul class="pitch" id="pitch"></ul>
        <a class="btn primary" id="productLink" href="${REPO_URL}#-极速安装" rel="noopener" data-t="github"></a>
      </section>
    </div>
  </div>
<details><summary data-t="metrics"></summary><p data-t="metricsNote"></p><button class="btn" id="exportMetrics" data-t="metricsExport"></button></details></main>
<div class="toast" id="toast"></div>
<script>
${KIT_SCRIPT}
(() => {
  const K = WrappedKit(qrcode);
  const T = ${json(T)};
  const PROMPTS = ${json(AGENT_PROMPTS)};
  const SAMPLES = ${json(SAMPLE_CARDS)};
  const COMMAND = ${json(WRAPPED_COMMAND)};
  const count = (event) => {
    try { const key = "wrapped-funnel-v1"; const counts = JSON.parse(localStorage.getItem(key) || "{}"); counts[event] = (counts[event] || 0) + 1; localStorage.setItem(key, JSON.stringify(counts)); } catch {}
  };
  count(location.hash ? "cardView" : "landingView");
  const $ = (id) => document.getElementById(id);
  const pickLang = () => {
    const asked = new URLSearchParams(location.search).get("lang");
    if (["zh", "en", "ja"].includes(asked)) return asked;
    for (const l of navigator.languages || [navigator.language || "en"]) {
      if (/^zh/i.test(l)) return "zh";
      if (/^ja/i.test(l)) return "ja";
      if (/^en/i.test(l)) return "en";
    }
    return "en";
  };
  let lang = pickLang();
  let card = null;
  if (matchMedia("(pointer: coarse)").matches) document.body.classList.add("touch");

  const toast = (m) => { const el = $("toast"); el.textContent = m; el.classList.add("show"); setTimeout(() => el.classList.remove("show"), 1800); };
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); return toast(T[lang].copied); } catch (e) {}
    const area = $("manual");
    area.value = text; area.style.display = "block"; area.focus(); area.select();
    try { if (document.execCommand("copy")) return toast(T[lang].copied); } catch (e) {}
  };

  const chips = (el, items, current, pick) => {
    el.replaceChildren(...items.map(([value, label]) => {
      const b = document.createElement("button");
      b.className = "btn" + (value === current ? " on" : ""); b.type = "button"; b.textContent = label;
      b.onclick = () => pick(value);
      return b;
    }));
  };

  const pngOf = async (d) => { const [w, h] = K.size(d); return K.toPng(K.render(d), w, h); };
  let shownUrl = null;
  const showCard = async () => {
    const d = K.sanitize(card);
    history.replaceState(null, "", "#" + K.encode(d));
    // An <img> of the PNG, so a long press offers "Save to Photos".
    try {
      const blob = await pngOf(d);
      if (shownUrl) URL.revokeObjectURL(shownUrl);
      shownUrl = URL.createObjectURL(blob);
      const img = document.createElement("img");
      img.alt = K.cardTitle(d);
      img.src = shownUrl;
      $("cardBox").replaceChildren(img);
    } catch (e) {
      $("cardBox").innerHTML = K.render(d);
    }
    chips($("vThemes"), K.THEMES.map((t) => [t, T[lang].theme + " · " + T[lang].themes[t]]), d.theme, (t) => { card.theme = t; showCard(); });
    chips($("vRatios"), K.RATIOS.map((r) => [r, T[lang].ratio + " · " + r]), d.ratio, (r) => { card.ratio = r; showCard(); });
    $("vQr").checked = d.qr;
  };

  const fill = () => {
    const t = T[lang];
    document.documentElement.lang = lang === "zh" ? "zh-CN" : lang;
    document.title = t.title;
    for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
    $("steps").replaceChildren(...t.steps.map((s) => { const li = document.createElement("li"); li.textContent = s; return li; }));
    $("pitch").replaceChildren(...t.project.map((s) => { const li = document.createElement("li"); li.textContent = s; return li; }));
    $("prompt").textContent = PROMPTS[lang];
    const body = t.sendText + "\\n" + COMMAND + "\\n" + K.SITE;
    $("mailSelf").href = "mailto:?subject=" + encodeURIComponent("Claudex Switch Wrapped") + "&body=" + encodeURIComponent(body);
    $("strip").replaceChildren(...SAMPLES.map((s) => {
      const f = document.createElement("figure");
      f.innerHTML = K.render(Object.assign({}, s, { lang }, s.phrase ? { phrase: { text: s.phrase.text[lang], count: s.phrase.count } } : {}));
      return f;
    }));
    chips($("langs"), [["zh", "中文"], ["en", "EN"], ["ja", "日本語"]], lang, (l) => { lang = l; if (card) card.lang = l; fill(); if (card) showCard(); });
  };

  $("productLink").onclick = () => count("productClick");
  $("exportMetrics").onclick = () => { const blob = new Blob([localStorage.getItem("wrapped-funnel-v1") || "{}"], {type:"application/json"}); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href=url; a.download="wrapped-local-metrics.json"; a.click(); URL.revokeObjectURL(url); };
  $("copyDirect").onclick = () => { count("directCopy"); return copy(${json(DIRECT_COMMAND)}); };
  $("copyCmd").onclick = () => { count("commandCopy"); return copy(COMMAND); };
  $("copyPrompt").onclick = () => { count("agentCopy"); return copy(PROMPTS[lang]); };
  $("sendSelf").onclick = async () => {
    const text = T[lang].sendText + "\\n" + ${json(DIRECT_COMMAND)} + "\\n" + K.SITE;
    if (navigator.share) { try { await navigator.share({ title: "Claudex Switch Wrapped", text }); return; } catch (e) { if (e && e.name === "AbortError") return; } }
    copy(text);
  };
  $("vCopyText").onclick = () => copy(K.shareText(card));
  $("vCopyCmd").onclick = () => copy(COMMAND);
  $("vQr").onchange = (e) => { card.qr = e.target.checked; showCard(); };
  const download = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };
  $("vSave").onclick = async () => download(await pngOf(card), K.fileName(card));
  $("vShare").onclick = async () => {
    const blob = await pngOf(card);
    const file = new File([blob], K.fileName(card), { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], text: K.shareText(card) }); return; } catch (e) { if (e && e.name === "AbortError") return; }
    }
    download(blob, K.fileName(card));
    copy(K.shareText(card));
  };
  $("vMine").onclick = (e) => { e.preventDefault(); count("makeMine"); card = null; history.replaceState(null, "", location.pathname + location.search); route(); scrollTo(0, 0); };

  const route = () => {
    const hash = location.hash.slice(1);
    const anchor = hash === "" || hash === "make" || hash === "samples";
    card = anchor ? null : K.decode(hash);
    if (card) lang = card.lang;
    document.body.classList.toggle("viewing", !!card);
    fill();
    if (card) showCard();
    else if (!anchor) { history.replaceState(null, "", location.pathname + location.search); toast(T[lang].bad); }
  };
  addEventListener("hashchange", route);
  route();
})();
</script>
</body>
</html>
`;
}
