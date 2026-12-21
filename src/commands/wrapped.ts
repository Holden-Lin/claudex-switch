import chalk from "chalk";
import { readdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { pathToFileURL } from "url";
import { openExternalUrl } from "../lib/browser";
import { blank, error, hint } from "../lib/ui";
import { collectWrappedData } from "../lib/wrapped/collect";
import { analyzeWrapped } from "../lib/wrapped/analyze";
import { renderHtml, renderTerminal } from "../lib/wrapped/cards";
import { BRAND, fileStem, REPO_URL, WRAPPED_COMMAND } from "../lib/wrapped/brand";
import { detectLang, topStats, type Lang } from "../lib/wrapped/story";

export interface WrappedOptions {
  year: number;
  out?: string;
  open: boolean;
  json: boolean;
  scan: string[];
  lang: Lang;
}

export const WRAPPED_USAGE = "wrapped [--year <yyyy>] [--scan <dir>] [--lang zh|en] [--out <file.html>] [--no-open] [--json]";

export function parseWrappedArgs(args: string[], now = new Date(), lang: Lang = detectLang()): WrappedOptions {
  const options: WrappedOptions = { year: now.getFullYear(), open: true, json: false, scan: [], lang };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = () => {
      const next = args[++i];
      if (!next || next.startsWith("-")) throw new Error(`${arg} needs a value.`);
      return next;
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
      const lang = value();
      if (lang !== "zh" && lang !== "en") throw new Error("--lang needs zh or en.");
      options.lang = lang;
    }
    else throw new Error(`Unknown option: ${arg}`);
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
  // Banner and progress go to stderr, so `--json` output stays clean.
  process.stderr.write([
    "",
    `  ${chalk.bold(`${BRAND} · ${options.year} Wrapped`)}`,
    "",
    chalk.dim(zh ? "  你的 AI 编程年度报告，在本机由你的编程记录生成。" : "  Your AI coding year in review."),
    chalk.dim(zh ? "  不上传任何数据。" : "  Generated locally from your coding history."),
    "",
    "",
  ].join("\n"));
  const progress = (message: string) => process.stderr.write(chalk.dim(`  ${message}…\n`));
  const extraDirs = (await Promise.all(options.scan.map((dir) => findRepos(dir)))).flat();
  const data = await collectWrappedData(options.year, { progress, extraDirs });
  const report = analyzeWrapped(data);

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const out = options.out ?? join(tmpdir(), `${fileStem(options.year)}.html`);
  await writeFile(out, renderHtml(report, options.lang));
  for (const line of renderTerminal(report, options.lang)) console.log(line);
  blank();
  const stats = topStats(report, options.lang).map((s) => s.short).join(" · ");
  console.log(`  ${chalk.green("✓")} ${chalk.bold(zh ? `你的 ${options.year} Wrapped 已生成！` : `Your ${options.year} Wrapped is ready!`)}`);
  if (stats) console.log(`    ${stats}`);
  blank();
  console.log(`    ${zh ? "报告：" : "Report saved to "}${chalk.cyan(out)}`);
  console.log(chalk.dim(zh ? "    逐张翻看，每张都能存成图片分享。" : "    Flip through the cards; each one saves as an image."));
  if (!options.scan.length) {
    console.log(chalk.dim(zh
      ? `    只统计了 AI 工具用过的仓库；加 --scan <目录> 可把某个目录下的仓库都算进来。`
      : "    Counted the repos your AI tools worked in; add --scan <dir> to include every repo under a folder."));
  }
  if (options.open && !openExternalUrl(pathToFileURL(out).href)) {
    console.log(chalk.dim(zh ? "    没能自动打开浏览器，请手动打开上面的文件。" : "    Could not open a browser automatically; open the file above."));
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
