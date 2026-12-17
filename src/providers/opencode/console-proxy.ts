import { spawn } from "child_process";
import { randomBytes } from "crypto";
import { createServer } from "http";
import { mkdir, readFile, rm } from "fs/promises";
import { join } from "path";
import { fileURLToPath } from "url";
import { readJson, writeJsonSecure, writeTextAtomic } from "../../lib/fs";
import { openCodeProfileConsoleLock, openCodeProfileV2DatabaseFile, openCodeProfileV2RuntimeDir, openCodeProfileV2SessionsDir } from "../../lib/paths";
import { acquireProfileLock, acquireSessionLease, hasLiveSessionLeases } from "./lock";
import { readOpenCodeConsoleCredentials, type OpenCodeConsoleCredential } from "./native";

type ProxyState = { pid: number; port: number; secret: string; credentialId: string; upstream: string };
const stateFile = (id: string) => join(openCodeProfileV2RuntimeDir(id), "console-proxy.json");
const proxyLock = (id: string) => join(openCodeProfileV2RuntimeDir(id), "console-proxy.lock");
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CONTROL_PATHS = new Set(["/api/v2/config", "/api/user", "/api/orgs"]);

function validateProxyTarget(profileId: string, credentialId: string): void {
  if (!/^go-[0-9a-f-]{36}$/i.test(profileId) || !credentialId) throw new Error("Invalid private OpenCode refresh proxy target.");
}

function proxyCommand(args: string[]): string[] {
  const entry = import.meta.url.includes("/$bunfs/") ? null
    : import.meta.url.endsWith(".ts") ? fileURLToPath(new URL("../../index.ts", import.meta.url)) : fileURLToPath(import.meta.url);
  return [entry ? "bun" : process.execPath, ...(entry ? [entry] : []), ...args];
}

function proxyWorker(profileId: string, credentialId: string, recover = false) {
  const [command, ...args] = proxyCommand(["__opencode-console-proxy", profileId, credentialId, ...(recover ? ["--recover"] : [])]);
  return spawn(command!, args,
    { detached: true, stdio: "ignore", env: process.env, cwd: openCodeProfileV2RuntimeDir(profileId) });
}

/** Session-only plugin retries via the launcher before a native refresh.
 * Built-in pre plugins run first; launch admission already starts the broker
 * for that phase. Later refreshes can recover a killed broker themselves.
 */
export async function installConsoleRefreshPlugin(env: NodeJS.ProcessEnv, profileId: string, credentialId: string): Promise<void> {
  const directory = join(openCodeProfileV2RuntimeDir(profileId), "console-refresh-plugin");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const command = proxyCommand(["__opencode-console-proxy-ensure", profileId, credentialId]);
  const source = `import {execFile} from "node:child_process";
import {promisify} from "node:util";
const command=${JSON.stringify(command)};
export default {id:"claudex.console-refresh",async setup(ctx){
 await ctx.integration.transform(editor=>{
  const method=editor.method.list("opencode").find(item=>item.id==="device");
  if(!method)throw new Error("OpenCode Console device refresh is unavailable; retry after updating claudex-switch.");
  editor.method.update({integrationID:"opencode",method,
   authorize:async()=>{throw new Error("This account is running. Exit its windows, then run claudex-switch refresh <alias>.")},
   refresh:async value=>{
    try{await promisify(execFile)(command[0],command.slice(1),{timeout:15000,cwd:${JSON.stringify(openCodeProfileV2RuntimeDir(profileId))}})}
    catch{throw new Error("Local OpenCode refresh proxy could not start; retry this request or claudex-switch <alias> --run. Direct upstream refresh is disabled.")}
    const response=await fetch(value.metadata.server+"/auth/device/token",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({grant_type:"refresh_token",refresh_token:value.refresh,client_id:"opencode-cli"}),signal:AbortSignal.timeout(20000),redirect:"error"});
    if(!response.ok)throw new Error("Local OpenCode refresh proxy could not renew this account; retry this request or claudex-switch list.");
    const token=await response.json();
    return {...value,access:token.access_token,refresh:token.refresh_token,expires:Date.now()+token.expires_in*1000};
   }});
 });
}};
`;
  for (const [name, content] of [["package.json", JSON.stringify({ name: "claudex-console-refresh", type: "module", exports: { "./server": "./server.mjs" } })], ["server.mjs", source]]) {
    const path = join(directory, name!);
    if (await readFile(path, "utf8").catch(() => "") !== content) await writeTextAtomic(path, content!, 0o600);
  }
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "{}");
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) throw new Error("Invalid OpenCode plugins configuration.");
  config.plugins = [...(config.plugins ?? []).filter((item: unknown) => item !== directory), directory];
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
}

export function consoleUpstream(value: OpenCodeConsoleCredential["value"]): string {
  return typeof value.metadata.claudexUpstream === "string" ? value.metadata.claudexUpstream : value.metadata.server;
}

/** One admission path for native windows and short-lived quota readers.
 * The caller holds the account admission lock until preparation completes.
 */
export async function acquireConsoleSession(profileId: string, credentialId: string): Promise<() => Promise<void>> {
  if (!(await hasLiveSessionLeases(openCodeProfileV2SessionsDir(profileId)))) await stopConsoleProxy(profileId);
  const release = await acquireSessionLease(openCodeProfileV2SessionsDir(profileId));
  try {
    await ensureConsoleProxy(profileId, credentialId);
    await refreshConsoleProxy(profileId, credentialId);
    return release;
  } catch (error) { await release(); throw error; }
}

/** The launcher's admission lock must be held and its session lease recorded. */
export async function ensureConsoleProxy(profileId: string, credentialId: string): Promise<void> {
  validateProxyTarget(profileId, credentialId);
  const release = await acquireProfileLock(proxyLock(profileId), "subscription refresh proxy");
  try {
    const state = await readJson<ProxyState | null>(stateFile(profileId), null);
    if (state && state.credentialId === credentialId) {
      try {
        const response = await fetch(`http://127.0.0.1:${state.port}/${state.secret}/health`, { signal: AbortSignal.timeout(1000), redirect: "error" });
        if (response.ok) return;
      } catch {}
    }
    const child = proxyWorker(profileId, credentialId);
    let spawnFailed = false;
    child.once("error", () => { spawnFailed = true; });
    child.unref();
    const deadline = Date.now() + 10_000;
    while (!spawnFailed && Date.now() < deadline) {
      const next = await readJson<ProxyState | null>(stateFile(profileId), null);
      if (next && child.pid && next.pid === child.pid) {
        const response = await fetch(`http://127.0.0.1:${next.port}/${next.secret}/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
        if (response?.ok) return;
      }
      if (child.exitCode !== null) break;
      await delay(50);
    }
    child.kill();
    throw new Error("Could not start this account's local OpenCode refresh proxy; retry --run or list. Direct upstream refresh is disabled.");
  } finally { await release(); }
}

export function watchConsoleProxy(profileId: string, credentialId: string): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await ensureConsoleProxy(profileId, credentialId); }
    catch { /* A foreground refresh reports the failure; never bypass locally. */ }
    finally { running = false; }
  }, 1000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function refreshConsoleProxy(profileId: string, credentialId: string): Promise<void> {
  const credential = (await readOpenCodeConsoleCredentials(openCodeProfileV2DatabaseFile(profileId))).find((item) => item.id === credentialId);
  const state = await readJson<ProxyState | null>(stateFile(profileId), null);
  if (!credential || !state || credential.value.metadata.server !== `http://127.0.0.1:${state.port}/${state.secret}`) {
    throw new Error("OpenCode local refresh proxy is unavailable; retry --run or list. Direct upstream refresh is disabled.");
  }
  if (credential.value.expires > Date.now() + 5 * 60_000) return;
  const response = await fetch(`${credential.value.metadata.server}/auth/device/token`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ grant_type: "refresh_token", refresh_token: credential.value.refresh, client_id: "opencode-cli" }),
    signal: AbortSignal.timeout(20_000), redirect: "error",
  }).catch(() => null);
  if (!response?.ok) throw new Error("OpenCode local refresh proxy could not renew this account; retry --run or list.");
  await response.arrayBuffer();
}

/** Stop only an idle broker, before a login replaces its native credential. */
export async function stopConsoleProxy(profileId: string): Promise<void> {
  const state = await readJson<ProxyState | null>(stateFile(profileId), null);
  if (!state) return;
  let reachable = false;
  try {
    await fetch(`http://127.0.0.1:${state.port}/${state.secret}/stop`, { method: "POST", signal: AbortSignal.timeout(3000) });
    reachable = true;
  } catch {}
  if (!reachable) {
    try { process.kill(state.pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") {
        const child = proxyWorker(profileId, state.credentialId, true);
        const code = await new Promise<number | null>((resolve, reject) => { child.once("close", resolve); child.once("error", reject); });
        if (code === 0) return;
      }
    }
  }
  // Never kill an unverified PID from stale state: it may have been reused.
  for (let attempt = 0; attempt < 60; attempt++) {
    if (!(await readJson<ProxyState | null>(stateFile(profileId), null))) return;
    await delay(50);
  }
  throw new Error(`Could not stop this account's local OpenCode refresh proxy (PID ${state.pid}); retry after that process exits.`);
}

/** Internal Bun worker. Only alias-private SQLite is writable here.
 * Target: credential row + our canonical journal/trigger in that same DB.
 * Context: inherited HOME, cwd at the private runtime, explicit profile DB, no global CLI
 * auth store or Keychain. Remote effect: one rotating Console grant exchange.
 * Consumers: all native windows + quota; admission/leases protect login/purge.
 */
export async function runConsoleProxy(profileId: string, credentialId: string, recoverOnly = false): Promise<void> {
  validateProxyTarget(profileId, credentialId);
  const { Database } = await import(["bun", "sqlite"].join(":"));
  const db = new Database(openCodeProfileV2DatabaseFile(profileId));
  db.exec("PRAGMA busy_timeout=10000; PRAGMA synchronous=FULL");
  const previous = await readJson<ProxyState | null>(stateFile(profileId), null);
  const row = db.query("SELECT value FROM credential WHERE id=? AND integration_id='opencode'").get(credentialId) as { value: string } | null;
  if (!row) throw new Error("OpenCode subscription credential disappeared.");
  const initial = JSON.parse(row.value) as OpenCodeConsoleCredential["value"];
  const upstream = consoleUpstream(initial);
  const origin = new URL(upstream);
  if (origin.username || origin.password || origin.search || origin.hash ||
      (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)))) {
    throw new Error("Invalid OpenCode Console issuer.");
  }
  // Native resolve writes again after the HTTP exchange. Keep the canonical
  // value in the SAME transaction, and reject delayed native snapshots. A
  // shorter new TTL is valid; expiry timestamps cannot order generations.
  db.exec(`CREATE TABLE IF NOT EXISTS claudex_console_token (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS claudex_console_no_regression BEFORE UPDATE OF value ON credential
    WHEN EXISTS (SELECT 1 FROM claudex_console_token WHERE id=NEW.id AND (
      json_extract(value,'$.refresh') IS NOT json_extract(NEW.value,'$.refresh') OR
      json_extract(value,'$.access') IS NOT json_extract(NEW.value,'$.access') OR
      json_extract(value,'$.expires') IS NOT json_extract(NEW.value,'$.expires') OR
      json_extract(value,'$.metadata.server') IS NOT json_extract(NEW.value,'$.metadata.server')))
    BEGIN SELECT RAISE(IGNORE); END;`);
  const canonicalRow = db.query("SELECT value FROM claudex_console_token WHERE id=?").get(credentialId) as { value: string } | null;
  let current: OpenCodeConsoleCredential["value"] = canonicalRow ? JSON.parse(canonicalRow.value) : initial;
  const secret = previous?.credentialId === credentialId ? previous.secret : randomBytes(24).toString("base64url");
  let state: ProxyState;
  let closing = false;
  let queue = Promise.resolve();
  function persist(value: OpenCodeConsoleCredential["value"], retire = false) {
    db.transaction(() => {
      const serialized = JSON.stringify(value);
      db.query("INSERT OR REPLACE INTO claudex_console_token VALUES (?,?)").run(credentialId, serialized);
      const updated = db.query("UPDATE credential SET value=? WHERE id=? RETURNING id").get(serialized, credentialId);
      if (!updated) throw new Error("OpenCode subscription disappeared during refresh.");
      if (retire) db.query("DELETE FROM claudex_console_token WHERE id=?").run(credentialId);
    })();
    current = value;
  }
  if (recoverOnly) {
    if (await hasLiveSessionLeases(openCodeProfileV2SessionsDir(profileId))) throw new Error("Cannot recover a live OpenCode account.");
    const metadata = { ...current.metadata, server: upstream };
    delete metadata.claudexUpstream;
    persist({ ...current, metadata }, true);
    await rm(stateFile(profileId), { force: true });
    db.close();
    return;
  }
  async function exchange(body: Record<string, unknown>) {
    // A stale caller receives the newest durable grant, never reuses its old
    // refresh token. Only a caller holding the current token exchanges it;
    // expired canonical state also renews for a delayed caller.
    if (body.refresh_token === current.refresh || current.expires <= Date.now()) {
      const response = await fetch(`${upstream.replace(/\/$/, "")}/auth/device/token`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, refresh_token: current.refresh }),
        signal: AbortSignal.timeout(15_000), redirect: "error",
      });
      if (!response.ok) throw new Error("Console token exchange failed.");
      const token = await response.json() as Record<string, unknown>;
      if (typeof token.access_token !== "string" || !token.access_token || typeof token.refresh_token !== "string" || !token.refresh_token ||
          typeof token.expires_in !== "number" || !Number.isFinite(token.expires_in) || token.expires_in <= 0 ||
          (token.org_id != null && token.org_id !== current.metadata.orgID)) throw new Error("Invalid Console token exchange response.");
      persist({ ...current, access: token.access_token, refresh: token.refresh_token, expires: Date.now() + token.expires_in * 1000 });
    }
    return { access_token: current.access, refresh_token: current.refresh,
      expires_in: Math.max(0, Math.floor((current.expires - Date.now()) / 1000)), org_id: current.metadata.orgID };
  }
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const prefix = `/${secret}`;
    if (!url.pathname.startsWith(`${prefix}/`)) { response.writeHead(404).end(); return; }
    const path = url.pathname.slice(prefix.length);
    if (path === "/health") { response.writeHead(closing ? 503 : 200).end(); return; }
    if (path === "/stop" && request.method === "POST") {
      if (await hasLiveSessionLeases(openCodeProfileV2SessionsDir(profileId))) { response.writeHead(409).end(); return; }
      response.writeHead(204).end(); void close(); return;
    }
    if (path !== "/auth/device/token") {
      // Native uses one origin for refresh/discovery. Cross-origin redirects
      // strip Authorization, so relay only these native read-only endpoints.
      // Provider baseURLs remain untouched: inference never enters this server.
      if (request.method !== "GET" || !CONTROL_PATHS.has(path)) { response.writeHead(404).end(); return; }
      try {
        const headers = new Headers();
        for (const name of ["authorization", "x-org-id", "accept", "user-agent"]) {
          const value = request.headers[name];
          if (typeof value === "string") headers.set(name, value);
        }
        const result = await fetch(`${upstream.replace(/\/$/, "")}${path}${url.search}`, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
        response.writeHead(result.status, { "content-type": result.headers.get("content-type") ?? "application/json", "cache-control": "no-store" });
        response.end(Buffer.from(await result.arrayBuffer()));
      } catch { response.writeHead(503).end(); }
      return;
    }
    if (closing || request.method !== "POST") { response.writeHead(503).end(); return; }
    try {
      let raw = "";
      for await (const chunk of request) { raw += chunk; if (raw.length > 16384) throw new Error("Oversized exchange."); }
      const body = JSON.parse(raw) as Record<string, unknown>;
      if (body.grant_type !== "refresh_token" || typeof body.refresh_token !== "string") throw new Error("Invalid exchange.");
      let result: Awaited<ReturnType<typeof exchange>>;
      const work = queue.then(async () => { result = await exchange(body); });
      queue = work.catch(() => {});
      await work;
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(result!));
    } catch { response.writeHead(503, { "content-type": "application/json" }).end('{"error":"local_refresh_unavailable"}'); }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(previous?.credentialId === credentialId ? previous.port : 0, "127.0.0.1", resolve);
  });
  const port = (server.address() as { port: number }).port;
  state = { pid: process.pid, port, secret, credentialId, upstream };
  persist({ ...current, metadata: { ...current.metadata, server: `http://127.0.0.1:${port}/${secret}`, claudexUpstream: upstream } });
  await writeJsonSecure(stateFile(profileId), state);
  const idleTimer = setInterval(async () => {
    const release = await acquireProfileLock(openCodeProfileConsoleLock(profileId), "subscription account", 100).catch(() => null);
    if (!release) return;
    try { if (!(await hasLiveSessionLeases(openCodeProfileV2SessionsDir(profileId)))) await close(); }
    finally { await release(); }
  }, 1000);
  async function close(retire = true) {
    if (closing) return;
    closing = true;
    clearInterval(idleTimer);
    await queue;
    if (retire) {
      const metadata = { ...current.metadata, server: upstream };
      delete metadata.claudexUpstream;
      persist({ ...current, metadata }, true);
      await rm(stateFile(profileId), { force: true });
    }
    server.close(() => { db.close(); });
    server.closeIdleConnections();
  }
  // A terminated broker is a crash, not evidence that its windows exited.
  // Keep the local endpoint and canonical guard for the next refresh/restart.
  process.once("SIGTERM", () => { void close(false); });
}
