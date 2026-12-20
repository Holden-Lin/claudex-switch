import chalk from "chalk";
import { readdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { pathToFileURL } from "url";
import { openExternalUrl } from "../lib/browser";
import { blank, error, hint } from "../lib/ui";
import { collectWrappedData } from "../lib/wrapped/collect";
import { analyzeWrapped } from "../lib/wrapped/analyze";
import { renderHtml, renderTerminal } from "../lib/wrapped/render";

export interface WrappedOptions {
  year: number;
  out?: string;
  open: boolean;
  json: boolean;
  scan: string[];
}

export const WRAPPED_USAGE = "wrapped [--year <yyyy>] [--scan <dir>] [--out <file.html>] [--no-open] [--json]";

export function parseWrappedArgs(args: string[], now = new Date()): WrappedOptions {
  const options: WrappedOptions = { year: now.getFullYear(), open: true, json: false, scan: [] };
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

export async function wrapped(args: string[] = []): Promise<void> {
  let options: WrappedOptions;
  try {
    options = parseWrappedArgs(args);
  } catch (err) {
    blank();
    error(err instanceof Error ? err.message : String(err));
    hint(`Usage: ${chalk.cyan(`claudex-switch ${WRAPPED_USAGE}`)}`);
    blank();
    process.exit(1);
  }

  const progress = (message: string) => process.stderr.write(chalk.dim(`  ${message}…\n`));
  const extraDirs = (await Promise.all(options.scan.map((dir) => findRepos(dir)))).flat();
  const data = await collectWrappedData(options.year, { progress, extraDirs });
  const report = analyzeWrapped(data);

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const out = options.out ?? join(tmpdir(), `claudex-wrapped-${options.year}.html`);
  await writeFile(out, renderHtml(report));
  for (const line of renderTerminal(report)) console.log(line);
  blank();
  if (!options.scan.length) {
    hint(`Counted the repos your AI tools worked in. Add ${chalk.cyan("--scan <dir>")} to include every repo under a folder.`);
  }
  hint(`Report: ${chalk.cyan(out)}`);
  if (options.open && !openExternalUrl(pathToFileURL(out).href)) {
    hint("Could not open a browser automatically — open the file above.");
  }
  blank();
}
