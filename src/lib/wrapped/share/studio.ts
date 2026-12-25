import { KIT_SCRIPT, recommended, templateStats, type ShareSource } from "./share";

// The share card inside the private report: the deck's "share" slide shows it,
// and the "Make my card" panel edits it: pick a template, figures,
// nickname, theme, size and language, then save a PNG, copy the text, or
// carry the card to a phone through a QR code. The page holds a ShareSource
// (figures plus the few strings a person can opt into); everything public is
// drawn by the kit from the ShareData the panel assembles.

type UiLang = "zh" | "en";

const T = {
  zh: {
    open: "制作我的年度名片", heading: "制作我的年度名片", sub: "今年的你，想怎样被记住？", close: "关闭",
    template: "模板", recommended: "推荐", nick: "昵称或 GitHub 用户名", nickPh: "可不填", title: "年度称号", titlePh: "留空用模板称号",
    stats: "展示的数字（第一个最大，最多 5 个）", up: "上移", theme: "主题", ratio: "尺寸", lang: "卡片语言",
    themes: { classic: "品牌", mono: "极简黑白", festive: "庆典" }, ratios: { "1:1": "1:1 朋友圈", "4:5": "4:5 默认", "9:16": "9:16 Stories" },
    showProjects: "显示项目名", showPhrase: "显示口头禅", qr: "互动版：卡片上加「扫码生成你的」二维码",
    save: "保存图片", copyText: "复制分享文案", phone: "在手机上分享",
    privacy: "分享出去的只有预览里的数字和文字。项目名、口头禅默认隐藏，打开后才会出现在图片、文案和二维码里。",
    phoneTitle: "在手机上分享", phoneBody: "用手机扫码，打开这张卡片，保存图片或直接分享。无需登录，卡片内容在链接里，不经过服务器存储。",
    phoneWarn: "拿到这个二维码或链接的人，也能看到这张卡片。", copyLink: "复制链接", tooLong: "这张卡片内容太多，放不进二维码。请先保存图片，再发到手机。",
    min: "至少保留一个数字",
  },
  en: {
    open: "Make my card", heading: "Make my card", sub: "How do you want this year to be remembered?", close: "Close",
    template: "Template", recommended: "Recommended", nick: "Nickname or GitHub username", nickPh: "Optional", title: "Title", titlePh: "Leave empty for the template's",
    stats: "Figures (the first is the big one, up to 5)", up: "Move up", theme: "Theme", ratio: "Size", lang: "Card language",
    themes: { classic: "Brand", mono: "Minimal", festive: "Party" }, ratios: { "1:1": "1:1 square", "4:5": "4:5 default", "9:16": "9:16 Stories" },
    showProjects: "Show project names", showPhrase: "Show my catchphrase", qr: "Interactive: add a “make yours” QR code to the card",
    save: "Save image", copyText: "Copy share text", phone: "Share from my phone",
    privacy: "Only the figures and words in the preview are shared. Project names and your catchphrase stay hidden until you turn them on.",
    phoneTitle: "Share from your phone", phoneBody: "Scan with your phone to open this card, then save it or share it. No sign-in; the card lives in the link, nothing is stored on a server.",
    phoneWarn: "Anyone with this QR code or link can see this card.", copyLink: "Copy link", tooLong: "This card holds too much for a QR code. Save the image and send that to your phone instead.",
    min: "Keep at least one figure",
  },
};

export const STUDIO_CSS = `
.studio { position: fixed; inset: 0; z-index: 20; background: rgba(5,6,10,.97); display: none; overflow-y: auto; }
.studio.open { display: block; }
.studio .wrap { max-width: 1180px; margin: 0 auto; padding: 18px; display: grid; grid-template-columns: minmax(0, 1fr) 400px; gap: 22px; align-items: start; }
.studio header { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.studio header h2 { margin: 0; font-size: 22px; } .studio header p { margin: 2px 0 0; color: rgba(255,255,255,.6); }
.studio .preview { position: sticky; top: 12px; display: flex; justify-content: center; }
.studio .preview svg { width: 100%; height: auto; max-height: calc(100vh - 120px); border-radius: 14px; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
.own svg { max-width: 100%; max-height: 100%; width: auto; height: auto; display: block; border-radius: 10px; }
.studio .panel { display: flex; flex-direction: column; gap: 14px; }
.studio fieldset { border: 1px solid rgba(255,255,255,.14); border-radius: 12px; padding: 10px 12px; margin: 0; }
.studio legend { color: rgba(255,255,255,.65); font-size: 12px; padding: 0 4px; }
.studio .chips { display: flex; flex-wrap: wrap; gap: 6px; }
.studio .chips button { padding: 6px 12px; font-size: 13px; }
.studio .chips button.on { background: #fff; color: #05060a; font-weight: 700; }
.studio .chips button .star { color: #f59e0b; margin-left: 4px; }
.studio input[type=text] { width: 100%; background: rgba(0,0,0,.4); border: 1px solid rgba(255,255,255,.2); color: #fff; border-radius: 8px; padding: 8px 10px; font: inherit; }
#stStats { max-height: 300px; overflow-y: auto; }
.studio .stat { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: 13px; }
.studio .stat .v { margin-left: auto; color: rgba(255,255,255,.6); font-variant-numeric: tabular-nums; }
.studio .stat button { padding: 2px 8px; font-size: 12px; }
.studio .row { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.studio .actions { display: flex; flex-wrap: wrap; gap: 8px; }
.studio .privacy { font-size: 12px; color: rgba(255,255,255,.55); }
.studio .qrbox { display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center; }
.studio .qrbox svg { width: min(70vw, 280px); height: auto; }
@media (max-width: 860px) { .studio .wrap { grid-template-columns: 1fr; } .studio .preview { position: static; } .studio .preview svg { max-height: 70vh; width: auto; max-width: 100%; } }
`;

export function studioMarkup(lang: UiLang): string {
  const t = T[lang];
  return `<div class="studio" id="studio" role="dialog" aria-modal="true" aria-label="${t.heading}">
  <div class="wrap">
    <header><div><h2>${t.heading}</h2><p>${t.sub}</p></div><button id="studioClose">${t.close}</button></header>
    <div class="preview" id="studioPreview"></div>
    <div class="panel">
      <fieldset><legend>${t.template}</legend><div class="chips" id="stTemplates"></div></fieldset>
      <fieldset><legend>${t.nick} · ${t.title}</legend><div class="row">
        <input type="text" id="stNick" maxlength="24" placeholder="${t.nick}（${t.nickPh}）">
        <input type="text" id="stTitle" maxlength="16" placeholder="${t.title}：${t.titlePh}">
      </div></fieldset>
      <fieldset><legend>${t.stats}</legend><div id="stStats"></div></fieldset>
      <fieldset><legend>${t.theme} · ${t.ratio} · ${t.lang}</legend><div class="row">
        <div class="chips" id="stThemes"></div><div class="chips" id="stRatios"></div><div class="chips" id="stLangs"></div>
      </div></fieldset>
      <fieldset><div class="row">
        <label><input type="checkbox" id="stProjects"> ${t.showProjects}</label>
        <label id="stPhraseRow"><input type="checkbox" id="stPhrase"> ${t.showPhrase}</label>
        <label><input type="checkbox" id="stQr" checked> ${t.qr}</label>
      </div></fieldset>
      <div class="actions"><button class="primary" id="stSave">${t.save}</button><button id="stCopy">${t.copyText}</button><button id="stPhone">${t.phone}</button></div>
      <div class="privacy">${t.privacy}</div>
    </div>
  </div>
</div>
<dialog id="phoneDialog"><div class="qrbox"><h3 style="margin:0">${t.phoneTitle}</h3><div id="phoneQr"></div><p id="phoneBody" style="margin:0">${t.phoneBody}</p><p style="margin:0;color:#fbbf24">${t.phoneWarn}</p><div class="actions"><button id="phoneCopy">${t.copyLink}</button><button id="phoneClose">${t.close}</button></div></div></dialog>`;
}

/**
 * The panel's script. Defines `__wrappedStudioFor(root, lang, ui)`, which runs
 * the panel inside `root`; `ui` is `copy(text)`, `toast(text)` and
 * `download(blob, name)` from the page around it.
 */
export function studioScript(source: ShareSource): string {
  const defaults = Object.fromEntries(source.templates.map((tpl) => [tpl.id, templateStats(source, tpl.id)]));
  const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
  return `${KIT_SCRIPT}
(() => {
  const K = WrappedKit(qrcode);
  const SRC = ${json(source)};
  const DEFAULTS = ${json(defaults)};
  const REC = ${json(recommended(source))};
  const TEXT = ${json(T)};
  window.__wrappedStudioFor = (root, lang, { copy, toast, download }) => {
  const T = TEXT[lang];
  const $ = (id) => root.querySelector("#" + id);
  const state = { template: REC[0], stats: DEFAULTS[REC[0]].slice(), lang, theme: "classic", ratio: "4:5", nick: "", title: "", projects: false, phrase: false, qr: true };
  const data = () => K.sanitize({
    v: 1, year: SRC.year, lang: state.lang, template: state.template, theme: state.theme, ratio: state.ratio,
    nick: state.nick, title: state.title, qr: state.qr,
    stats: state.stats.filter((id) => id in SRC.values).map((id) => ({ id, value: SRC.values[id] })),
    phrase: state.phrase && state.template === "fun" && SRC.phrase ? SRC.phrase : undefined,
    projects: state.projects ? SRC.projects : undefined,
    topLang: state.template === "engineer" && SRC.topLang ? SRC.topLang : undefined,
    estimated: SRC.estimated,
  });
  const chips = (el, items, current, pick) => {
    el.replaceChildren(...items.map(([value, label, star]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (star) { const s = document.createElement("span"); s.className = "star"; s.textContent = "★"; s.title = T.recommended; b.append(s); }
      b.className = value === current ? "on" : "";
      b.onclick = () => pick(value);
      return b;
    }));
  };
  const statRows = () => {
    const others = Object.keys(SRC.values).filter((id) => !state.stats.includes(id) && K.STATS[id]);
    const box = $("stStats");
    box.replaceChildren(...[...state.stats, ...others].map((id) => {
      const row = document.createElement("label");
      row.className = "stat";
      const on = state.stats.includes(id);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = on;
      box.disabled = !on && state.stats.length >= 5;
      box.onchange = () => {
        if (box.checked) state.stats.push(id);
        else if (state.stats.length > 1) state.stats = state.stats.filter((s) => s !== id);
        else { box.checked = true; toast(T.min); }
        update();
      };
      const name = document.createElement("span");
      name.textContent = K.STATS[id][state.lang];
      const value = document.createElement("span");
      value.className = "v";
      value.textContent = K.format(id, SRC.values[id], state.lang);
      row.append(box, name, value);
      const i = state.stats.indexOf(id);
      if (i > 0) {
        const up = document.createElement("button");
        up.type = "button"; up.textContent = "↑"; up.title = T.up;
        up.onclick = (e) => { e.preventDefault(); state.stats.splice(i - 1, 0, state.stats.splice(i, 1)[0]); update(); };
        row.append(up);
      }
      return row;
    }));
  };
  const update = () => {
    chips($("stTemplates"), SRC.templates.map((tpl) => [tpl.id, K.TEMPLATES[tpl.id].name[state.lang], REC.includes(tpl.id)]), state.template, (id) => {
      state.template = id; state.stats = DEFAULTS[id].slice(); update();
    });
    chips($("stThemes"), K.THEMES.map((id) => [id, T.themes[id]]), state.theme, (id) => { state.theme = id; update(); });
    chips($("stRatios"), K.RATIOS.map((id) => [id, T.ratios[id]]), state.ratio, (id) => { state.ratio = id; update(); });
    chips($("stLangs"), [["zh", "中文"], ["en", "English"], ["ja", "日本語"]], state.lang, (id) => { state.lang = id; update(); });
    $("stPhraseRow").style.display = state.template === "fun" && SRC.phrase ? "" : "none";
    $("stProjects").parentElement.style.display = SRC.projects.length ? "" : "none";
    statRows();
    $("studioPreview").innerHTML = K.render(data());
    // The same card on its slide in the report.
    $("shareSlide").innerHTML = K.render(data());
  };
  $("stNick").oninput = (e) => { state.nick = e.target.value; update(); };
  $("stTitle").oninput = (e) => { state.title = e.target.value; update(); };
  $("stProjects").onchange = (e) => { state.projects = e.target.checked; update(); };
  $("stPhrase").onchange = (e) => { state.phrase = e.target.checked; update(); };
  $("stQr").onchange = (e) => { state.qr = e.target.checked; update(); };
  const open = () => { $("studio").classList.add("open"); update(); };
  for (const id of ["openStudio", "openStudioShare", "openStudioEnd"]) { const el = $(id); if (el) el.onclick = open; }
  $("studioClose").onclick = () => $("studio").classList.remove("open");
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("studio").classList.remove("open"); }, true);
  const save = async () => {
    const d = data();
    const [w, h] = K.size(d);
    download(await K.toPng(K.render(d), w, h), K.fileName(d));
  };
  $("stSave").onclick = save;
  $("saveShare").onclick = save;
  $("stCopy").onclick = () => copy(K.shareText(data()));
  $("stPhone").onclick = () => {
    const url = K.shareUrl(data());
    $("phoneQr").innerHTML = url ? K.qrImage(url, 280) : "";
    $("phoneBody").textContent = url ? T.phoneBody : T.tooLong;
    $("phoneCopy").style.display = url ? "" : "none";
    $("phoneCopy").onclick = () => copy(url);
    $("phoneDialog").showModal();
  };
  $("phoneClose").onclick = () => $("phoneDialog").close();
  update();
  // Take over the edits made in the page's other language.
  const restore = (from, cardLang) => {
    Object.assign(state, from, { stats: from.stats.slice(), lang: cardLang });
    $("stNick").value = state.nick;
    $("stTitle").value = state.title;
    $("stProjects").checked = state.projects;
    $("stPhrase").checked = state.phrase;
    $("stQr").checked = state.qr;
    update();
  };
  return { data, save, render: () => K.render(data()), state, update, restore, kit: K };
  };
})();`;
}
