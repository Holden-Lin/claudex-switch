import { spawn } from "child_process";
import { existsSync } from "fs";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { delimiter, join } from "path";
import { pathToFileURL } from "url";

// SVG cards to PNG files without shipping a renderer: a browser most machines
// already have (Chrome, Edge, Chromium, Brave) takes a headless screenshot,
// else librsvg's rsvg-convert. Neither is downloaded; with none of them the
// caller keeps the SVG files.

export interface Renderer {
  kind: "browser" | "rsvg";
  path: string;
}

function onPath(names: string[], env: NodeJS.ProcessEnv): string | null {
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd"] : [""];
  for (const name of names) {
    for (const dir of dirs) {
      for (const ext of exts) {
        const candidate = join(dir, name + ext);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

export function browserCandidates(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string[] {
  if (platform === "darwin") {
    return ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser", "Google Chrome Canary"]
      .flatMap((app) => [`/Applications/${app}.app/Contents/MacOS/${app}`, join(env.HOME ?? "", `Applications/${app}.app/Contents/MacOS/${app}`)]);
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return roots.flatMap((root) => [
      join(root, "Google", "Chrome", "Application", "chrome.exe"),
      join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
      join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    ]);
  }
  return [];
}

export function findRenderer(env: NodeJS.ProcessEnv = process.env): Renderer | null {
  const override = env.CLAUDEX_WRAPPED_BROWSER?.trim() || env.CHROME_PATH?.trim();
  if (override === "none") return null;
  if (override && existsSync(override)) return { kind: "browser", path: override };
  const known = browserCandidates(env).find((path) => existsSync(path));
  if (known) return { kind: "browser", path: known };
  const onPathBrowser = onPath(["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "msedge", "brave-browser"], env);
  if (onPathBrowser) return { kind: "browser", path: onPathBrowser };
  const rsvg = onPath(["rsvg-convert"], env);
  return rsvg ? { kind: "rsvg", path: rsvg } : null;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "ignore", windowsHide: true });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", () => { clearTimeout(timer); resolve(false); });
    child.on("exit", (code) => { clearTimeout(timer); resolve(code === 0); });
  });
}

/** A PNG of exactly this size. */
export function isPng(bytes: Buffer | null, width: number, height: number): boolean {
  return !!bytes && bytes.length > 24 && bytes.subarray(1, 4).toString() === "PNG" && bytes.readUInt32BE(16) === width && bytes.readUInt32BE(20) === height;
}

export interface PngJob {
  svg: string;
  width: number;
  height: number;
  out: string;
}

/** Writes each job's PNG; returns which ones made it. */
export async function renderPngs(jobs: PngJob[], renderer: Renderer): Promise<boolean[]> {
  const work = await mkdtemp(join(tmpdir(), "claudex-wrapped-png-"));
  try {
    const results: boolean[] = [];
    for (const [index, job] of jobs.entries()) {
      await rm(job.out, { force: true });
      const svgFile = join(work, `card-${index}.svg`);
      await writeFile(svgFile, job.svg);
      if (renderer.kind === "rsvg") {
        await run(renderer.path, ["-w", String(job.width), "-h", String(job.height), "-o", job.out, svgFile], 60_000);
      } else {
        const page = join(work, `card-${index}.html`);
        await writeFile(page, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}svg{display:block}</style></head><body>${job.svg}</body></html>`);
        await run(renderer.path, [
          // Each browser uses a disposable profile and renders local cards only.
          ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
          "--headless=new", "--disable-gpu", "--hide-scrollbars", "--mute-audio", "--no-first-run", "--no-default-browser-check",
          "--disable-extensions", "--disable-background-networking", "--disable-component-update", "--disable-sync",
          "--force-device-scale-factor=1", `--user-data-dir=${join(work, `profile-${index}`)}`,
          `--window-size=${job.width},${job.height}`, `--screenshot=${job.out}`, pathToFileURL(page).href,
        ], 90_000);
      }
      // Chrome can write the image and still exit non-zero while tearing down: trust the file.
      results.push(isPng(await readFile(job.out).catch(() => null), job.width, job.height));
    }
    return results;
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
