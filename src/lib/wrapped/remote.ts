import { execFile, spawn } from "child_process";
import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { join } from "path";
import { promisify } from "util";
import { parseExport, type ExportFile } from "./devices";

// Collecting another machine over SSH the person already uses. The remote
// side runs this same collector (piped in, or the same pinned npm version),
// read-only, and sends back only an export. Nothing is installed or left on
// the remote, no SSH setting or key is touched, host keys are checked as
// usual (BatchMode: an unknown host fails instead of prompting).

const execFileAsync = promisify(execFile);

/** Host names as SSH config or Tailscale knows them; nothing that could pass for an option. */
export const HOST_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._@-]{0,252}$/;

/** POSIX shell run on the remote: finds Node where common installers put it, then runs `run`. */
export function remoteScript(run: string): string {
  return [
    `PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.local/bin:$HOME/.bun/bin"`,
    `for d in "$HOME"/.nvm/versions/node/*/bin "$HOME"/.local/share/fnm/aliases/default/bin "$HOME"/.asdf/shims; do [ -d "$d" ] && PATH="$PATH:$d"; done`,
    "export PATH",
    `command -v node >/dev/null 2>&1 || { echo "claudex-wrapped: Node.js 18+ is not installed on this machine" >&2; exit 127; }`,
    `exec ${run}`,
  ].join("; ");
}

export interface RemotePlan {
  /** Command line the remote shell runs. */
  command: string;
  /** Script fed to `node -` on stdin, when this run has one to send. The bundle is an ES module, so stdin is read as one. */
  stdin: Buffer | null;
}

/**
 * Same code on both ends: the running Wrapped bundle when there is one (npx
 * or a checkout), else the published package at this exact version.
 */
export async function remotePlan(year: number, version: string, script = process.argv[1]): Promise<RemotePlan> {
  const args = `--export - --year ${Math.trunc(year)}`;
  if (script && /(^|[\\/])cli\.js$/.test(script) && existsSync(script)) {
    return { command: remoteScript(`node --input-type=module - ${args}`), stdin: await readFile(script) };
  }
  const bundled = script ? join(script, "..", "..", "packages", "claudex-wrapped", "cli.js") : "";
  if (bundled && existsSync(bundled)) return { command: remoteScript(`node --input-type=module - ${args}`), stdin: await readFile(bundled) };
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("unknown version");
  return { command: remoteScript(`npx -y @claudex-switch/wrapped@${version} ${args}`), stdin: null };
}

/** The ssh program, overridable for tests. */
function sshProgram(env: NodeJS.ProcessEnv): string {
  return env.CLAUDEX_WRAPPED_SSH?.trim() || "ssh";
}

export async function collectRemote(host: string, plan: RemotePlan, env: NodeJS.ProcessEnv = process.env, timeoutMs = 10 * 60_000): Promise<ExportFile> {
  if (!HOST_PATTERN.test(host)) throw new Error(`not a host name: ${host}`);
  const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-T", host, `exec /bin/sh -c '${plan.command}'`];
  return new Promise((resolve, reject) => {
    const child = spawn(sshProgram(env), args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => { err = (err + chunk.toString()).slice(-4000); });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const reason = err.split("\n").map((l) => l.trim()).filter((l) => l && !/…$/.test(l)).slice(-2).join(" ");
        return reject(new Error(reason || `ssh exited with ${code}`));
      }
      try {
        resolve(parseExport(Buffer.concat(out)));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(plan.stdin ?? undefined);
  });
}

export interface Candidate {
  host: string;
  /** Where the name came from. */
  source: "tailscale" | "ssh-config";
  os?: string;
  online?: boolean;
}

function tailscaleCli(): string | null {
  for (const path of ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale", "/usr/bin/tailscale"]) {
    if (existsSync(path)) return path;
  }
  return null;
}

export async function tailscaleStatus(): Promise<any | null> {
  const cli = tailscaleCli() ?? "tailscale";
  try {
    const { stdout } = await execFileAsync(cli, ["status", "--json"], { timeout: 8000, maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

export { tailscaleCli };

/** Machines the person may want to include: Tailscale peers and SSH config hosts (names only). */
export async function discoverHosts(home: string): Promise<Candidate[]> {
  const found: Candidate[] = [];
  const status = await tailscaleStatus();
  for (const peer of Object.values<any>(status?.Peer ?? {})) {
    const host = typeof peer?.HostName === "string" ? peer.HostName : "";
    const os = typeof peer?.OS === "string" ? peer.OS : "";
    if (!HOST_PATTERN.test(host) || !["macOS", "linux", "windows"].includes(os)) continue;
    found.push({ host, source: "tailscale", os, online: peer.Online === true });
  }
  const config = await readFile(join(home, ".ssh", "config"), "utf-8").catch(() => "");
  for (const line of config.split("\n")) {
    const m = /^\s*Host\s+(.+)$/i.exec(line);
    if (!m) continue;
    for (const host of m[1]!.trim().split(/\s+/)) {
      if (!HOST_PATTERN.test(host) || /[*?]/.test(host) || host === "github.com" || found.some((c) => c.host === host)) continue;
      found.push({ host, source: "ssh-config" });
    }
  }
  return found;
}

/** Whether a host answers over SSH without a prompt, in a few seconds. */
export function canReach(host: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!HOST_PATTERN.test(host)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn(sshProgram(env), ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-T", host, "true"], { stdio: "ignore", windowsHide: true });
    const timer = setTimeout(() => child.kill("SIGKILL"), 8000);
    child.on("error", () => { clearTimeout(timer); resolve(false); });
    child.on("close", (code) => { clearTimeout(timer); resolve(code === 0); });
  });
}
