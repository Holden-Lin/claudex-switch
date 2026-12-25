import chalk from "chalk";
import { mkdir, readdir, writeFile } from "fs/promises";
import { homedir, tmpdir } from "os";
import { join, resolve } from "path";
import { pathToFileURL } from "url";
import packageJson from "../../package.json";
import { openExternalUrl } from "../lib/browser";
import { blank, error, hint } from "../lib/ui";
import { collectWrappedData } from "../lib/wrapped/collect";
import { analyzeWrapped, type WrappedReport } from "../lib/wrapped/analyze";
import { renderCardSvg, renderHtml, renderTerminal } from "../lib/wrapped/cards";
import { BRAND, fileStem, REPO_URL, WRAPPED_COMMAND } from "../lib/wrapped/brand";
import { buildStory, multiNote, topStats, withoutPhrases, type Lang } from "../lib/wrapped/story";
import { detectLang } from "../lib/wrapped/locale";
import { exportData, localDevice, mergeData, readExport, writeExport, type ExportFile } from "../lib/wrapped/devices";
import { canReach, collectRemote, discoverHosts, HOST_PATTERN, remotePlan } from "../lib/wrapped/remote";
import { buildShareSource, loadKit, recommended, shareFor, type Ratio, type ShareLang, type TemplateId, type Theme } from "../lib/wrapped/share/share";
import { findRenderer, renderPngs, type PngJob } from "../lib/wrapped/png";

export interface WrappedOptions {
  year: number;
  out?: string;
  open: boolean;
  json: boolean;
  scan: string[];
  /** Language of the story and the terminal. */
  lang: Lang;
  /** Language of share cards: also Japanese. */
  shareLang: ShareLang;
  /** The language was given with --lang, not detected. */
  langChosen: boolean;
  /** Write share cards as PNG files into this folder ("" = the default folder). */
  png?: string;
  all: boolean;
  template?: TemplateId;
  theme: Theme;
  ratio: Ratio;
  nick: string;
  /** The person's own remark on the figures, for the report only: never on a share card. */
  note?: string;
  qr: boolean;
  showProjects: boolean;
  showPhrase: boolean;
  exportTo?: string;
  imports: string[];
  hosts: string[];
  multi: boolean;
  serve: boolean;
  serveMinutes: number;
}

export const WRAPPED_USAGE = "wrapped [--year <yyyy>] [--lang zh|en|ja] [--png [dir]] [--export <file>] [--import <file>] [--host <name>] [--multi] [--serve] [--no-open] [--json]";

/** The story and terminal speak Chinese or English; Japanese cards come with English around them. */
const storyLang = (lang: ShareLang): Lang => (lang === "ja" ? "en" : lang);

const TEMPLATES: TemplateId[] = ["tokens", "conductor", "solo", "engineer", "growth", "efficiency", "fun", "cluster", "starter"];

export function parseWrappedArgs(args: string[], now = new Date(), lang: ShareLang = detectLang()): WrappedOptions {
  const options: WrappedOptions = {
    year: now.getFullYear(), open: true, json: false, scan: [], lang: storyLang(lang), shareLang: lang, langChosen: false, all: false, theme: "classic", ratio: "4:5",
    nick: "", qr: true, showProjects: false, showPhrase: false, imports: [], hosts: [], multi: false, serve: false, serveMinutes: 30,
  };
  let isPrivate = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = () => {
      const next = args[++i];
      if (!next || (next.startsWith("-") && next !== "-")) throw new Error(`${arg} needs a value.`);
      return next;
    };
    const oneOf = <T extends string>(allowed: readonly T[]): T => {
      const v = value();
      if (!allowed.includes(v as T)) throw new Error(`${arg} needs one of: ${allowed.join(", ")}.`);
      return v as T;
    };
    if (arg === "--no-open") options.open = false;
    else if (arg === "--json") options.json = true;
    else if (arg === "--year") {
      const year = Number(value());
      if (!Number.isInteger(year) || year < 2000 || year > now.getFullYear()) {
        throw new Error(`--year needs a year between 2000 and ${now.getFullYear()}.`);
      }
      options.year = year;
    } else if (arg === "--out" || arg === "-o") options.out = resolve(value());
    else if (arg === "--scan") options.scan.push(resolve(value()));
    else if (arg === "--lang") {
      const picked = oneOf(["zh", "en", "ja"] as const);
      options.shareLang = picked;
      options.lang = storyLang(picked);
      options.langChosen = true;
    } else if (arg === "--png") {
      const next = args[i + 1];
      options.png = next && !next.startsWith("-") ? resolve(args[++i]!) : "";
    } else if (arg === "--all") options.all = true;
    else if (arg === "--template") options.template = oneOf(TEMPLATES);
    else if (arg === "--theme") options.theme = oneOf(["classic", "mono", "festive"] as const);
    else if (arg === "--ratio") options.ratio = oneOf(["1:1", "4:5", "9:16"] as const);
    else if (arg === "--nick") options.nick = value();
    else if (arg === "--note") options.note = value().replace(/\s+/g, " ").trim().slice(0, 160);
    else if (arg === "--qr") options.qr = true;
    else if (arg === "--no-qr") options.qr = false;
    else if (arg === "--show-projects") options.showProjects = true;
    else if (arg === "--show-phrase") options.showPhrase = true;
    else if (arg === "--private") isPrivate = true;
    else if (arg === "--export") options.exportTo = value() === "-" ? "-" : resolve(args[i]!);
    else if (arg === "--import") options.imports.push(resolve(value()));
    else if (arg === "--host") {
      const host = value();
      if (!HOST_PATTERN.test(host)) throw new Error(`--host needs a host name, not ${JSON.stringify(host)}.`);
      options.hosts.push(host);
    } else if (arg === "--multi") options.multi = true;
    else if (arg === "--serve") options.serve = true;
    else if (arg === "--serve-minutes") {
      const minutes = Number(value());
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) throw new Error("--serve-minutes needs 1–240.");
      options.serveMinutes = minutes;
    } else throw new Error(`Unknown option: ${arg}`);
  }
  // --private: nothing beyond figures, whatever else was asked.
  if (isPrivate) {
    options.showProjects = false;
    options.showPhrase = false;
  }
  if (options.exportTo && (options.png !== undefined || options.serve || options.json)) {
    throw new Error("--export only writes the export file; run the report separately.");
  }
  return options;
}

const SKIP_DIRS = new Set(["node_modules", ".venv", "venv", "vendor", "dist", "build", "Library", ".Trash"]);

/** Git repos at most `depth` levels below `root` (a repo's own subfolders are not searched). */
export async function findRepos(root: string, depth = 3): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  if (entries.some((e) => e.name === ".git")) return [root];
  if (depth === 0) return [];
  const nested = await Promise.all(entries
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name))
    .map((e) => findRepos(join(root, e.name), depth - 1)));
  return nested.flat();
}

/** How the report was started: from the npm package, or by an installed claudex-switch. */
export type WrappedEntry = "npx" | "installed";

/** Detection can guess wrong: tell a Chinese reader who got English how to switch. */
export function chineseHint(options: WrappedOptions, entry: WrappedEntry): string | null {
  if (options.langChosen || options.shareLang !== "en" || options.json || options.exportTo) return null;
  return `中文版：${entry === "npx" ? WRAPPED_COMMAND : "claudex-switch wrapped"} --lang zh`;
}

const say = (line = "") => process.stderr.write(`${line}\n`);

export async function wrapped(args: string[] = [], entry: WrappedEntry = "installed"): Promise<void> {
  let options: WrappedOptions;
  try {
    options = parseWrappedArgs(args);
  } catch (err) {
    blank();
    error(err instanceof Error ? err.message : String(err));
    hint(`Usage: ${chalk.cyan(entry === "npx" ? `${WRAPPED_COMMAND} ${WRAPPED_USAGE.replace(/^wrapped /, "")}` : `claudex-switch ${WRAPPED_USAGE}`)}`);
    blank();
    process.exit(1);
  }

  const zh = options.lang === "zh";
  const switchHint = chineseHint(options, entry);
  // Banner and progress go to stderr, so `--json` and `--export -` output stays clean.
  process.stderr.write([
    "",
    `  ${chalk.bold(`${BRAND} · ${options.year} Wrapped`)}`,
    "",
    chalk.dim(zh ? "  你的 AI 编程年度报告，在本机由你的编程记录生成。" : "  Your AI coding year in review."),
    chalk.dim(zh ? "  不上传任何数据。" : "  Generated locally from your coding history."),
    ...(switchHint ? [chalk.dim(`  ${switchHint}`)] : []),
    "",
    "",
  ].join("\n"));
  const progress = (message: string) => process.stderr.write(chalk.dim(`  ${message}…\n`));
  const extraDirs = (await Promise.all(options.scan.map((dir) => findRepos(dir)))).flat();
  let data = await collectWrappedData(options.year, { progress, extraDirs, lang: options.lang });
  const here = localDevice();

  if (options.exportTo) {
    await writeExport(options.exportTo, exportData(data, here));
    if (options.exportTo !== "-") {
      say();
      say(`  ${chalk.green("✓")} ${zh ? "已导出本机数据：" : "Exported this machine's data to "}${chalk.cyan(options.exportTo)}`);
      say(chalk.dim(zh
        ? "    只含数字、时间和项目名，不含对话、代码、路径和账号。把它拷到主力电脑上，用 --import 合并。"
        : "    Figures, times and project names only: no conversations, code, paths or accounts. Copy it to your main machine and add it with --import."));
      say();
    }
    return;
  }

  // Other machines: export files, and hosts reached over SSH.
  const imports: ExportFile[] = [];
  for (const file of options.imports) {
    try {
      imports.push(await readExport(file));
    } catch (err) {
      say(`  ${chalk.yellow("!")} ${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const hosts = [...options.hosts];
  if (options.multi) hosts.push(...(await chooseHosts(zh)).filter((h) => !hosts.includes(h)));
  if (hosts.length) {
    const plan = await remotePlan(options.year, packageJson.version);
    const results = await Promise.all(hosts.map(async (host) => {
      progress(zh ? `正在读取 ${host}` : `Reading ${host}`);
      try {
        return { host, file: await collectRemote(host, plan) };
      } catch (err) {
        return { host, error: err instanceof Error ? err.message : String(err) };
      }
    }));
    for (const r of results) {
      if ("file" in r && r.file) imports.push(r.file);
      else say(`  ${chalk.yellow("!")} ${r.host}: ${"error" in r ? r.error : ""}${chalk.dim(zh ? `（可在那台电脑上运行 ${WRAPPED_COMMAND} --export <文件>，再用 --import 合并）` : ` (on that machine run ${WRAPPED_COMMAND} --export <file>, then --import it here)`)}`);
    }
  }
  if (imports.length) {
    const merged = mergeData(data, here, imports);
    data = merged.data;
    for (const s of merged.skipped) {
      const why = { "this-machine": zh ? "是本机自己的导出" : "is this machine's own export", "same-device": zh ? "这台设备已经导入过" : "that machine is already included", "other-year": zh ? "年份不同" : "is from another year" }[s.reason];
      say(`  ${chalk.yellow("!")} ${s.device.kind} · ${s.device.label}: ${why}`);
    }
  }
  const report = { ...analyzeWrapped(data), ...(options.note ? { note: options.note } : {}) };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  // One output: the report page holds every story card and the share card, and
  // the image files are the same cards beside it.
  const pngDir = options.png === undefined ? null : options.png || join(tmpdir(), fileStem(options.year));
  const out = options.out ?? join(pngDir ?? tmpdir(), `${fileStem(options.year)}.html`);
  const html = renderHtml(report, options.lang);
  if (pngDir) await mkdir(pngDir, { recursive: true });
  await writeFile(out, html);
  if (pngDir) await exportPngs(report, options, pngDir, out);
  if (options.png === undefined) {
    for (const line of renderTerminal(report, options.lang)) console.log(line);
    blank();
    const stats = topStats(report, options.lang).map((s) => s.short).join(" · ");
    console.log(`  ${chalk.green("✓")} ${chalk.bold(zh ? `你的 ${options.year} Wrapped 已生成！` : `Your ${options.year} Wrapped is ready!`)}`);
    if (stats) console.log(`    ${stats}`);
    const merged = multiNote(report, options.lang);
    if (merged) console.log(chalk.dim(`    ${merged}`));
    blank();
  }
  console.log(`    ${zh ? "报告：" : "Report saved to "}${chalk.cyan(out)}`);
  if (pngDir) console.log(chalk.dim(zh ? "    报告页含项目名，只给自己看；分享请发上面的图片。" : "    The report page names your projects, so keep it to yourself; share the images above."));
  if (options.png === undefined) {
    console.log(chalk.dim(zh ? "    逐张翻看，最后一张就是可以发出去的年度名片，模板和数字都能换。" : "    Flip through: the last card is the one to share, and its template and figures are yours to change."));
    if (!options.scan.length) {
      console.log(chalk.dim(zh
        ? `    只统计了 AI 工具用过的仓库；加 --scan <目录> 可把某个目录下的仓库都算进来。`
        : "    Counted the repos your AI tools worked in; add --scan <dir> to include every repo under a folder."));
    }
    if (!report.devices) {
      console.log(chalk.dim(zh
        ? `    有多台电脑？在另一台上运行 ${WRAPPED_COMMAND} --export 那台.wrapped，拷过来加 --import 那台.wrapped。`
        : `    More than one computer? Run ${WRAPPED_COMMAND} --export other.wrapped there, copy it here and add --import other.wrapped.`));
    }
  }
  if (options.serve) {
    await serveOnTailnet(html, options, zh);
    return;
  }
  if (options.open && options.png === undefined) {
    console.log(chalk.dim(openExternalUrl(pathToFileURL(out).href)
      ? (zh ? "    已在浏览器中打开。" : "    Opened in your browser.")
      : (zh ? "    没能自动打开浏览器，请手动打开上面的文件。" : "    Could not open a browser automatically; open the file above.")));
  }
  if (pngDir) {
    blank();
    return;
  }
  if (entry === "npx") {
    blank();
    console.log(zh ? "  用 Claudex Switch 管理你的 AI 编程账号与额度：" : "  Manage your AI coding accounts and quotas");
    console.log(zh ? `  ${chalk.cyan(REPO_URL)}` : `  with Claudex Switch: ${chalk.cyan(REPO_URL)}`);
  } else {
    blank();
    console.log(chalk.dim(zh ? `  分享给朋友：${WRAPPED_COMMAND}（无需安装）` : `  Share it: ${WRAPPED_COMMAND} (no install needed)`));
  }
  blank();
}

/** Share cards as PNG files: the recommended templates, or the one asked for; the story too with --all. */
async function exportPngs(report: WrappedReport, options: WrappedOptions, dir: string, reportFile: string): Promise<void> {
  const zh = options.lang === "zh";
  const kit = loadKit();
  const source = buildShareSource(report);
  let templates = recommended(source);
  if (options.template) {
    if (!source.templates.some((t) => t.id === options.template)) {
      error(zh
        ? `这份数据撑不起「${options.template}」模板。可用：${source.templates.map((t) => t.id).join(", ")}`
        : `Your data does not support the "${options.template}" template. Available: ${source.templates.map((t) => t.id).join(", ")}`);
      process.exit(1);
    }
    templates = [options.template];
  }
  const cards = templates.map((template) => shareFor(source, template, {
    lang: options.shareLang, theme: options.theme, ratio: options.ratio, nick: options.nick,
    showProjects: options.showProjects, showPhrase: options.showPhrase, qr: options.qr,
  }));
  const jobs: PngJob[] = cards.map((card) => {
    const [width, height] = kit.size(card);
    return { svg: kit.render(card), width, height, out: join(dir, kit.fileName(card)) };
  });
  if (options.all) {
    // Files meant for sharing: catchphrases only when asked for, like project names.
    const shown = options.showPhrase ? report : withoutPhrases(report);
    const story = buildStory(shown, options.lang);
    story.forEach((card, index) => jobs.push({
      svg: renderCardSvg(card, index, story.length, options.lang, report.year, { anon: !options.showProjects }),
      width: 1080, height: 1350, out: join(dir, `${fileStem(report.year)}-${String(index + 1).padStart(2, "0")}.png`),
    }));
  }
  const renderer = findRenderer();
  const done = renderer ? await renderPngs(jobs, renderer) : jobs.map(() => false);
  const files: string[] = [];
  for (const [i, job] of jobs.entries()) {
    if (done[i]) files.push(job.out);
    else {
      const svg = job.out.replace(/\.png$/, ".svg");
      await writeFile(svg, job.svg);
      files.push(svg);
    }
  }
  const text = kit.shareText(cards[0]!);
  await writeFile(join(dir, "share.txt"), `${text}\n`);
  const summary = {
    year: report.year,
    report: reportFile,
    cards: cards.map((card, i) => ({ file: files[i], template: card.template, title: kit.cardTitle(card), theme: card.theme, ratio: card.ratio, lang: card.lang })),
    story: files.slice(cards.length),
    shareText: text,
    shareUrl: kit.shareUrl(cards[0]!),
    renderer: renderer ? renderer.kind : null,
    containsProjectNames: options.showProjects,
  };
  await writeFile(join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);

  const stats = topStats(report, options.lang).map((s) => s.short).join(" · ");
  console.log(`  ${chalk.green("✓")} ${chalk.bold(zh ? `你的 ${report.year} 年度名片已生成！` : `Your ${report.year} Wrapped cards are ready!`)}`);
  if (stats) console.log(`    ${stats}`);
  const merged = multiNote(report, options.lang);
  if (merged) console.log(chalk.dim(`    ${merged}`));
  blank();
  for (const [i, card] of cards.entries()) console.log(`    ${chalk.cyan(files[i]!)}  ${chalk.dim(kit.cardTitle(card))}`);
  if (options.all) console.log(`    ${chalk.cyan(join(dir, `${fileStem(report.year)}-01…${String(jobs.length - cards.length).padStart(2, "0")}`))}  ${chalk.dim(zh ? "完整故事卡" : "the full story")}`);
  console.log(`    ${chalk.cyan(join(dir, "share.txt"))}  ${chalk.dim(zh ? "分享文案" : "share text")}`);
  console.log(`    ${chalk.cyan(join(dir, "summary.json"))}  ${chalk.dim(zh ? "机器可读摘要" : "machine-readable summary")}`);
  if (!renderer || done.some((ok) => !ok)) {
    blank();
    console.log(chalk.yellow(zh
      ? "    没找到可用的 Chrome / Edge（或 rsvg-convert），部分卡片存成了 SVG。装一个浏览器后重新运行，或用浏览器打开 SVG 另存为图片。"
      : "    No Chrome / Edge (or rsvg-convert) found, so some cards were saved as SVG. Install a browser and run again, or open the SVG in a browser to save it as an image."));
  }
  console.log(chalk.dim(options.showProjects
    ? zh ? "    卡片里含项目名，分享前请确认。" : "    These cards include project names: check before sharing."
    : zh ? "    卡片只含数字，不含项目名、路径和口头禅。" : "    Cards hold figures only: no project names, paths or prompts."));
}

/** Lets the person pick machines found through Tailscale and SSH config. */
async function chooseHosts(zh: boolean): Promise<string[]> {
  const candidates = await discoverHosts(homedir());
  if (!candidates.length) {
    say(zh ? "  没找到 Tailscale 设备或 SSH 主机。" : "  No Tailscale machines or SSH hosts found.");
    return [];
  }
  say(chalk.dim(zh ? "  正在检查哪些设备能免密 SSH 连接…" : "  Checking which machines answer over SSH…"));
  const reachable = await Promise.all(candidates.map((c) => (c.online === false ? Promise.resolve(false) : canReach(c.host))));
  if (!process.stdin.isTTY) {
    for (const [i, c] of candidates.entries()) say(`  ${reachable[i] ? "✓" : "·"} ${c.host}${c.os ? ` (${c.os})` : ""}`);
    say(zh ? "  非交互终端：请用 --host <名字> 指定要纳入的设备。" : "  Not interactive: name the machines with --host <name>.");
    return [];
  }
  const { checkbox } = await import("@inquirer/prompts");
  return checkbox({
    message: zh ? "选择要纳入年度报告的设备" : "Machines to include in your Wrapped",
    choices: candidates.map((c, i) => ({
      value: c.host,
      name: `${c.host}${c.os ? ` · ${c.os}` : ""} · ${c.online === false ? (zh ? "离线" : "offline") : reachable[i] ? (zh ? "可连接" : "reachable") : (zh ? "SSH 不通" : "no SSH")}`,
      checked: reachable[i] === true,
      disabled: reachable[i] ? false : (zh ? "不可用" : "unavailable"),
    })),
  });
}

/** Terminal QR code from half blocks: two module rows per line. */
function terminalQr(text: string): string[] {
  const m = loadKit().qrMatrix(text);
  const n = m.length;
  const dark = (r: number, c: number) => r >= 0 && r < n && c >= 0 && c < n && m[r]![c]!;
  const lines: string[] = [];
  for (let r = -2; r < n + 2; r += 2) {
    let line = "";
    for (let c = -2; c < n + 2; c++) {
      const top = dark(r, c);
      const bottom = dark(r + 1, c);
      line += top && bottom ? " " : top ? "▄" : bottom ? "▀" : "█";
    }
    lines.push(line);
  }
  return lines;
}

async function serveOnTailnet(html: string, options: WrappedOptions, zh: boolean): Promise<void> {
  const { serveReport } = await import("../lib/wrapped/serve");
  let session;
  try {
    session = await serveReport(html, options.serveMinutes);
  } catch (err) {
    blank();
    error(err instanceof Error ? err.message : String(err));
    hint(zh ? "报告文件已经写好，也可以存到同步盘再用手机打开。" : "The report file is written; you can also put it in a synced folder and open it on your phone.");
    process.exitCode = 1;
    return;
  }
  blank();
  console.log(`  ${chalk.green("✓")} ${zh ? "手机（同一个 Tailscale 网络、同一账号）打开：" : "Open on your phone (same tailnet, same account):"}`);
  console.log(`    ${chalk.cyan(session.url)}`);
  for (const line of terminalQr(session.url)) console.log(`    ${line}`);
  console.log(chalk.dim(zh
    ? `    只在你的 tailnet 内可见，不经公网（未开启 Funnel）。${options.serveMinutes} 分钟后自动停止，按 Ctrl-C 立即停止。`
    : `    Only inside your tailnet, never public (no Funnel). Stops in ${options.serveMinutes} minutes; Ctrl-C stops it now.`));
  const stop = () => { void session!.stop(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await session.done;
  console.log(chalk.dim(zh ? "    已停止，临时的 Tailscale Serve 设置已移除。" : "    Stopped; the temporary Tailscale Serve entry is removed."));
}
