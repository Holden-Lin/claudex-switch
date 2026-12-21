import { spawn, type ChildProcess } from "child_process";
import { randomBytes } from "crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "http";
import { execFile } from "child_process";
import { promisify } from "util";
import { tailscaleCli, tailscaleStatus } from "./remote";

// Read the private report on a phone in the same tailnet. The report is served
// on 127.0.0.1 only; `tailscale serve` (foreground, so it removes its own
// entry when it stops) proxies one spare HTTPS port to it inside the tailnet.
// Never Funnel. Requests must carry the secret path and come through
// Tailscale as the machine's own user. GET only: nothing on the page can run
// a collection or a command. Stops after a fixed time or Ctrl-C.

const execFileAsync = promisify(execFile);
const CANDIDATE_PORTS = [8444, 8445, 9444, 10444, 11444];

export interface ServeSession {
  url: string;
  stop: () => Promise<void>;
  done: Promise<void>;
}

export async function usedServePorts(cli: string): Promise<Set<number>> {
  try {
    const { stdout } = await execFileAsync(cli, ["serve", "status", "--json"], { timeout: 8000 });
    const status = JSON.parse(stdout || "{}");
    // Saved entries, plus those of foreground `tailscale serve` sessions (ours included).
    const ports = Object.keys(status?.TCP ?? {});
    for (const session of Object.values<any>(status?.Foreground ?? {})) ports.push(...Object.keys(session?.TCP ?? {}));
    return new Set(ports.map(Number));
  } catch {
    return new Set();
  }
}

/** The tailnet login of this machine's user, which every request must come from. */
function ownerLogin(status: any): string | null {
  const userId = status?.Self?.UserID;
  const login = status?.User?.[String(userId)]?.LoginName;
  return typeof login === "string" && login ? login : null;
}

/** Serves `page` at /<token>/ to GET or HEAD requests from `owner` through Tailscale; 404 for anything else. */
export function reportHandler(token: string, owner: string, page: Buffer): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    const login = req.headers["tailscale-user-login"];
    const ok = (req.method === "GET" || req.method === "HEAD") && req.url === `/${token}/` && login === owner;
    if (!ok) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found\n");
      return;
    }
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    res.end(req.method === "HEAD" ? undefined : page);
  };
}

export async function serveReport(html: string, minutes: number): Promise<ServeSession> {
  const cli = tailscaleCli();
  const status = await tailscaleStatus();
  if (!cli || !status) throw new Error("Tailscale is not installed or not running on this machine.");
  if (status.BackendState && status.BackendState !== "Running") throw new Error(`Tailscale is ${status.BackendState}.`);
  const dns = String(status?.Self?.DNSName ?? "").replace(/\.$/, "");
  const owner = ownerLogin(status);
  if (!dns || !owner) throw new Error("Could not read this machine's Tailscale name or user.");
  const used = await usedServePorts(cli);
  const port = CANDIDATE_PORTS.find((p) => !used.has(p));
  if (!port) throw new Error("No spare Tailscale Serve port; existing serve settings were left alone.");

  const token = randomBytes(18).toString("base64url");
  const page = Buffer.from(html);
  const server: Server = createServer(reportHandler(token, owner, page));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const local = (server.address() as { port: number }).port;

  const proxy: ChildProcess = spawn(cli, ["serve", `--https=${port}`, `http://127.0.0.1:${local}`], { stdio: ["ignore", "pipe", "pipe"] });
  let proxyLog = "";
  proxy.stdout?.on("data", (c) => { proxyLog = (proxyLog + c).slice(-2000); });
  proxy.stderr?.on("data", (c) => { proxyLog = (proxyLog + c).slice(-2000); });

  let finish!: () => void;
  const done = new Promise<void>((resolve) => { finish = resolve; });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    proxy.kill("SIGINT");
    await new Promise((r) => setTimeout(r, 800));
    if (proxy.exitCode === null) proxy.kill("SIGKILL");
    // If the foreground serve left its entry behind, remove exactly that port.
    if ((await usedServePorts(cli)).has(port)) await execFileAsync(cli, ["serve", `--https=${port}`, "off"], { timeout: 8000 }).catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
    finish();
  };
  const timer = setTimeout(stop, minutes * 60_000);
  proxy.on("exit", () => { if (!stopped) void stop(); });

  // Wait until Tailscale has the port, or give up with what it said.
  for (let i = 0; i < 20 && !(await usedServePorts(cli)).has(port); i++) {
    if (proxy.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!(await usedServePorts(cli)).has(port)) {
    await stop();
    throw new Error(`tailscale serve did not start${proxyLog.trim() ? `: ${proxyLog.trim().split("\n").slice(-2).join(" ")}` : ""}`);
  }
  return { url: `https://${dns}:${port}/${token}/`, stop, done };
}
