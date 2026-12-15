/**
 * Real OpenCode 2.x acceptance: fake only Console/browser/TUI transport.
 * Run after `bun run build`: `bun scripts/verify-opencode-subscription.ts`.
 * OPENCODE_BIN may name an installed native binary. All writes use temporary HOME.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, chmod, copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Database } from "bun:sqlite";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nativeBinary = Bun.which(process.env.OPENCODE_BIN ?? "opencode");
assert(nativeBinary, "Install OpenCode 2.x or set OPENCODE_BIN");
const home = await mkdtemp(join(tmpdir(), "claudex-console-acceptance-"));
process.chdir(home);
const version = Bun.spawnSync([nativeBinary, "--version"], {
  env: { ...process.env, HOME: home, XDG_DATA_HOME: join(home, "version-data"),
    XDG_STATE_HOME: join(home, "version-state"), XDG_CACHE_HOME: join(home, "version-cache") },
});
assert(/opencode v2\./.test(version.stdout.toString()), "This fixture requires OpenCode 2.x");
const evidence = process.env.CLAUDEX_ACCEPTANCE_LOG ?? join(tmpdir(), "claudex-console-portable.txt");
await writeFile(evidence, `Native binary: ${nativeBinary}\nTemporary HOME: ${home}\n`);
async function report(message: string) {
  console.log(message);
  await appendFile(evidence, `${message}\n`);
}
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const profileA = `go-${randomUUID()}`;
const profileB = `go-${randomUUID()}`;
const helper = join(repoRoot, "tests", "fixtures", "opencode-console-login.ts");
const capture = join(home, "tui-capture.json");
const productCLI = join(home, "claudex-switch.js");
await copyFile(join(repoRoot, "dist", "claudex-switch.js"), productCLI);
await chmod(productCLI, 0o755); // Bun install makes the package bin executable.
const bin = join(home, "bin");
await mkdir(bin);
await writeFile(join(bin, "opencode"), `#!/bin/sh
if [ "$1" = auth ] && [ "$2" = login ]; then
  exec ${quote(process.execPath)} ${quote(helper)}
fi
if [ "$1" = serve ] || [ "$1" = --version ]; then
  exec ${quote(nativeBinary)} "$@"
fi
exec ${quote(process.execPath)} ${quote(helper)} capture "$@"
`);
await chmod(join(bin, "opencode"), 0o755);
Object.assign(process.env, {
  HOME: home,
  CLAUDEX_TEST_HOME: home,
  XDG_CONFIG_HOME: join(home, "config"),
  CLAUDEX_DISABLE_AUTO_UPDATE: "1",
  OPENCODE_CONFIG_CONTENT: "{}",
  OPENCODE_CONFIG_PROJECT_DISABLE: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_FILEWATCHER: "1",
  FAKE_TUI_CAPTURE: capture,
  PATH: `${bin}:${process.env.PATH}`,
});
for (const key of ["OPENCODE_DB", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME",
  "OPENCODE_API_KEY", "OPENCODE_AUTH_CONTENT", "OPENCODE_PASSWORD", "OPENCODE_CONFIG", "OPENCODE_CONFIG_DIR"]) delete process.env[key];

// Deterministic public catalog transport; no official service requests are made.
const catalog = { object: "list", data: [{ id: "minimax-m3", object: "model", owned_by: "opencode" }] };
const preload = join(home, "catalog-preload.mjs");
await writeFile(preload, `const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.href === "https://opencode.ai/zen/go/v1/models") return Promise.resolve(Response.json(${JSON.stringify(catalog)}));
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Acceptance fixture forbids external requests: " + url.hostname);
  return originalFetch(input, init);
};
`);
await import(preload);

let selectedAccount = "A";
let hasSubscription = true;
let sequence = 0;
let tokenLifetime = 3600;
let grantSequence = 0;
const tokens = new Map<string, string>();
const tokenGrant = new Map<string, number>();
const grants = new Map<number, { access: string; refresh: string; expires: number }>();
const events: { path: string; account: string; org: string | null; grant?: string }[] = [];
const fake = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const body = request.method === "POST" ? await request.json() as Record<string, string> : {};
    const bearer = (request.headers.get("authorization") ?? "").replace("Bearer ", "");
    const account = tokens.get(bearer) ?? selectedAccount;
    events.push({ path, account, org: request.headers.get("x-org-id"), grant: body.grant_type });
    if (path === "/auth/device/code") return Response.json({
      device_code: `device-${selectedAccount}`, user_code: "TEST-CODE",
      verification_uri_complete: `http://127.0.0.1:${fake.port}/authorize`, expires_in: 600, interval: 0.01,
    });
    if (path === "/auth/device/token") {
      const owner = body.grant_type === "refresh_token"
        ? tokens.get(body.refresh_token) : body.device_code.slice(-1);
      assert(owner, "Unknown fake token owner");
      const grant = body.grant_type === "refresh_token" ? tokenGrant.get(body.refresh_token)! : ++grantSequence;
      if (body.grant_type === "refresh_token" && grants.get(grant)?.refresh !== body.refresh_token) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      const access = `fake-access-${owner}-${++sequence}`;
      const refresh = `fake-refresh-${owner}-${sequence}`;
      tokens.set(access, owner); tokens.set(refresh, owner);
      tokenGrant.set(access, grant); tokenGrant.set(refresh, grant);
      grants.set(grant, { access, refresh, expires: Date.now() + tokenLifetime * 1000 });
      return Response.json({ access_token: access, refresh_token: refresh, expires_in: tokenLifetime, org_id: `wrk_${owner}` });
    }
    if (path === "/api/inference/go/chat/completions") {
      const grant = grants.get(tokenGrant.get(bearer)!);
      if (!grant || grant.access !== bearer || grant.expires <= Date.now()) return Response.json({ error: "expired" }, { status: 401 });
      const chunk = { id: "chat-multi", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "minimax-m3", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
      return new Response(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { role: "assistant", content: "fake-model-ok" }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    }
    if (path === "/api/user") return Response.json({ id: `user_${account}`, email: `${account}@example.test` });
    if (path === "/api/orgs") return Response.json([{ id: `wrk_${account}`, name: `Workspace ${account}` }]);
    if (path === "/api/v2/config" && !tokens.has(bearer)) return new Response("", { status: 401 });
    if (path === "/api/v2/config") return Response.json({ providers: {
      // Production Console declares Zen and Go separately, often with the
      // same model IDs. Subscription access must never select the Zen route.
      opencode: {
        name: "Console Zen", package: "aisdk:@ai-sdk/openai-compatible",
        settings: { baseURL: `http://127.0.0.1:${fake.port}/api/inference/zen` },
        models: { "minimax-m3": { name: "MiniMax M3 Zen",
          capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 200000, output: 8000 } } },
      },
      "opencode-go": {
        name: "Console Go", package: "aisdk:@ai-sdk/openai-compatible",
        settings: { baseURL: `http://127.0.0.1:${fake.port}/api/inference/go` },
        models: {
          "minimax-m3": { modelID: "minimax-m3", name: `MiniMax M3 Go ${account}`,
            capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 200000, output: 8000 } },
          // A paid Console alias must not become Go merely because its upstream modelID matches.
          "zen-copy": { modelID: "minimax-m3", name: "Paid Zen Copy",
            capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 200000, output: 8000 } },
        },
    } } });
    if (path === "/api/go/status") return Response.json(!hasSubscription ? null : {
      product: "go", access: {
        startsAt: new Date(Date.now() - 86400000).toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString(),
        meters: {
          fiveHour: { startsAt: null, resetsAt: null, limitMicroCents: "1200", usedMicroCents: account === "A" ? "120" : "240" },
          week: { limitMicroCents: "3000", usedMicroCents: "750", resetsAt: new Date(Date.now() + 3600000).toISOString() },
          month: { limitMicroCents: "6000", usedMicroCents: "1800" },
        },
      },
    });
    return Response.json({ error: `Unexpected fake Console request: ${path}` }, { status: 404 });
  },
});
process.env.FAKE_CONSOLE_URL = `http://127.0.0.1:${fake.port}`;
// Import only after replacing HOME: source path constants are evaluated at module load.
const consoleProvider = await import("../src/providers/opencode/console");
const broker = await import("../src/providers/opencode/console-proxy");
const paths = await import("../src/lib/paths");
const runtime = await import("../src/providers/opencode/runtime");
const native = await import("../src/providers/opencode/native");
const profiles = await import("../src/providers/opencode/profiles");
const aliases = await import("../src/alias/store");
async function runCli(args: string[]) {
  const executable = productCLI;
  // Exercise the installed script's shebang for list, including SQLite reads.
  // Run needs the test-only public catalog transport preloaded before launch.
  const command = args[0] === "list" ? [executable, ...args]
    : [process.execPath, "--preload", preload, executable, ...args];
  const child = Bun.spawn(command, {
    env: process.env, cwd: home, stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  assert(!/fake-(?:access|refresh)-/.test(stdout + stderr), "CLI output leaked fake OAuth secrets");
  assert(!/ExperimentalWarning|SQLite is an experimental feature/.test(stderr), "Installed CLI emitted a SQLite warning");
  assert.equal(code, 0, `CLI ${args.join(" ")} failed: ${stderr}\n${stdout}`);
  return stdout;
}
try {
  selectedAccount = "A";
  const accountA = await consoleProvider.loginOpenCodeConsole(profileA);
  assert.equal(accountA.console?.accountId, "user_A");
  assert.equal(accountA.defaultModel, "opencode-go/minimax-m3");
  await report("PASS login A through real native device OAuth and save private marker");
  selectedAccount = "B";
  const accountB = await consoleProvider.loginOpenCodeConsole(profileB);
  assert.equal(accountB.console?.accountId, "user_B");
  await report("PASS login B uses independent private account/workspace database");
  await aliases.addAlias("goa", { provider: "opencode", profileId: profileA });
  await aliases.addAlias("gob", { provider: "opencode", profileId: profileB });

  const prepared = await consoleProvider.prepareOpenCodeConsoleRun(profileA);
  const config = JSON.parse(prepared.env.OPENCODE_CONFIG_CONTENT!);
  assert.equal(config.model, "opencode-go/minimax-m3");
  assert.deepEqual(config.enabled_providers, ["opencode-go", "opencode"]);
  assert.equal(config.providers["opencode-go"].models["zen-copy"].disabled, true);
  try {
    await runtime.withOpenCodePrivateServer(prepared.env, async (baseUrl, password) => {
      const routing = await runtime.verifyEffectiveOpenCodeRouting(fetch, baseUrl, password, ["opencode-go/minimax-m3"], "opencode-go");
      assert(routing.freeModelIds?.length, "Console launch omitted native free models");
      const inventory = await runtime.fetchOpenCodeApi(fetch, baseUrl, "/api/model", password);
      const native = (runtime.locationData(await inventory.json()) as Record<string, unknown>[])
        .filter((model) => model.providerID === "opencode" && model.enabled !== false);
      assert(native.every(runtime.isOpenCodeFreeModel), "Console launch exposed a paid native model");
      const response = await runtime.fetchOpenCodeApi(fetch, baseUrl, "/api/provider/opencode-go", password);
      assert.equal(response.status, 200);
      const provider = runtime.locationData(await response.json()) as { integrationID: string; settings: { baseURL: string } };
      assert.equal(provider.integrationID, "opencode");
      assert.equal(provider.settings.baseURL, `http://127.0.0.1:${fake.port}/api/inference/go`);
    });
  } finally { await prepared.release(); }
  await assert.rejects(() => consoleProvider.prepareOpenCodeConsoleRun(profileA, "opencode/zen-copy"), /unavailable/);
  await report("PASS native Go provider uses Console OAuth and Go endpoint, excluding matching Zen IDs and paid aliases");
  await profiles.updateOpenCodeProfileDefaultModel(profileA, "opencode/minimax-m3");
  const legacy = await consoleProvider.prepareOpenCodeConsoleRun(profileA);
  try { assert.equal(JSON.parse(legacy.env.OPENCODE_CONFIG_CONTENT!).model, "opencode-go/minimax-m3"); }
  finally { await legacy.release(); }
  await report("PASS v1.18.0 stored Zen prefix is routed to Go without another account login");
  const usageA = await consoleProvider.fetchOpenCodeConsoleUsage(profileA);
  const usageB = await consoleProvider.fetchOpenCodeConsoleUsage(profileB);
  assert.equal(usageA.usage?.fiveHourUsedPercent, 10);
  assert.equal(usageB.usage?.fiveHourUsedPercent, 20);
  await report("PASS own account/workspace quota is 10% for A and 20% for B");

  const jsonList = JSON.parse(await runCli(["list", "--json"]));
  await writeFile(join(home, "list.json"), JSON.stringify(jsonList, null, 2));
  const rows = Array.isArray(jsonList) ? jsonList : jsonList.accounts;
  assert.equal(rows.find((row: { alias: string }) => row.alias === "goa").authMode, "subscription");
  assert.equal(rows.find((row: { alias: string }) => row.alias === "goa").defaultModel, "opencode-go/minimax-m3");
  assert.equal(rows.find((row: { alias: string }) => row.alias === "gob").usage.fiveHourUsedPercent, 20);
  const textList = await runCli(["list"]);
  assert(textList.includes("goa") && textList.includes("gob") && /subscription/i.test(textList));
  await writeFile(join(home, "list.json"), JSON.stringify(jsonList, null, 2));
  await writeFile(join(home, "list.txt"), textList);
  await report("PASS built CLI JSON and rendered text list show both subscription accounts and quota");
  await runCli(["goa", "--run"]);
  const launch = JSON.parse(await readFile(capture, "utf8"));
  assert.equal(launch.database, paths.openCodeProfileV2DatabaseFile(profileA));
  assert.equal(launch.config.model, "opencode-go/minimax-m3");
  assert(launch.args.includes("--standalone"));
  await report("PASS built CLI --run reaches TUI with A private database and selected Go model");

  const databaseA = paths.openCodeProfileV2DatabaseFile(profileA);
  await broker.stopConsoleProxy(profileA);
  const sqlite = new Database(databaseA);
  const stored = sqlite.query("SELECT value FROM credential WHERE id=?").get(accountA.console!.credentialId) as { value: string };
  const expired = JSON.parse(stored.value); expired.expires = 1;
  sqlite.transaction(() => {
    sqlite.query("UPDATE claudex_console_token SET value=? WHERE id=?").run(JSON.stringify(expired), accountA.console!.credentialId);
    sqlite.query("UPDATE credential SET value=? WHERE id=?").run(JSON.stringify(expired), accountA.console!.credentialId);
  })();
  sqlite.close();
  const before = await consoleProvider.readPinnedConsoleCredential(profileA);
  assert.equal((await consoleProvider.fetchOpenCodeConsoleUsage(profileA)).usage?.fiveHourUsedPercent, 10);
  const after = await consoleProvider.readPinnedConsoleCredential(profileA);
  assert.notEqual(after.value.refresh, before.value.refresh);
  assert.notEqual(after.value.access, before.value.access);
  await report("PASS native expiry refresh rotates and persists both OAuth tokens");

  // Full built launch path: fake only the terminal UI, retaining its real
  // native API process, private DB, actual model resolver and inference HTTP.
  const windows: { child: ReturnType<typeof Bun.spawn>; capture: { baseUrl: string; password: string }; stop: string; output: Promise<string>[] }[] = [];
  const brokerStateFile = join(paths.openCodeProfileV2RuntimeDir(profileA), "console-proxy.json");
  const readBrokerState = async () => JSON.parse(await readFile(brokerStateFile, "utf8")) as { pid: number };
  async function generate(window: typeof windows[number]) {
    const response = await fetch(`${window.capture.baseUrl}/api/experimental/generate`, {
      keepalive: false,
      headers: { authorization: `Basic ${Buffer.from(`opencode:${window.capture.password}`).toString("base64")}`, "content-type": "application/json", connection: "close" },
      signal: AbortSignal.timeout(30_000), method: "POST", body: JSON.stringify({ prompt: "reply fake-model-ok", model: { providerID: "opencode-go", id: "minimax-m3" } }),
    });
    const body = await response.text();
    assert.equal(response.status, 200, body);
    assert(body.includes("fake-model-ok"), body);
  }
  try {
    for (let i = 0; i < 3; i++) {
      const directory = join(home, `window-${i}`);
      const windowCapture = join(directory, "capture.json");
      const stop = join(directory, "stop");
      await mkdir(directory);
      const child = Bun.spawn([process.execPath, "--preload", preload, productCLI, "goa", "--run"], {
        env: { ...process.env, FAKE_TUI_CAPTURE: windowCapture, FAKE_TUI_STOP: stop },
        cwd: directory, detached: true, stdout: "pipe", stderr: "pipe",
      });
      const output = [new Response(child.stdout).text(), new Response(child.stderr).text()];
      let captured: typeof windows[number]["capture"] | undefined;
      for (let attempt = 0; attempt < 300; attempt++) {
        try { captured = JSON.parse(await readFile(windowCapture, "utf8")); break; } catch {}
        if (child.exitCode !== null) throw new Error(`Window ${i} exited before native startup: ${(await Promise.all(output)).join("\n")}`);
        await Bun.sleep(50);
      }
      assert(captured, `Window ${i} failed to start`);
      windows.push({ child, capture: captured, stop, output });
    }
    await Promise.all(windows.map(generate));
    const sessionIds = await Promise.all(windows.map(async (window, index) => {
      const response = await runtime.fetchOpenCodeApi(fetch, window.capture.baseUrl, "/api/session", window.capture.password, {
        method: "POST", body: JSON.stringify({ title: `Independent window ${index}`, model: { providerID: "opencode-go", id: "minimax-m3" } }),
      });
      assert.equal(response.status, 200);
      const session = (await response.json() as { data: { id: string } }).data;
      const prompt = await runtime.fetchOpenCodeApi(fetch, window.capture.baseUrl, `/api/session/${session.id}/prompt`, window.capture.password, {
        method: "POST", body: JSON.stringify({ text: "reply fake-model-ok" }),
      });
      assert.equal(prompt.status, 200);
      for (let attempt = 0; attempt < 100; attempt++) {
        const messages = await runtime.fetchOpenCodeApi(fetch, window.capture.baseUrl, `/api/session/${session.id}/message`, window.capture.password);
        const body = await messages.json() as { data: { type: string; content?: { type: string; text?: string }[] }[] };
        if (body.data.some((message) => message.type === "assistant" && message.content?.some((part) => part.type === "text" && part.text === "fake-model-ok"))) return session.id;
        await Bun.sleep(50);
      }
      throw new Error(`Window ${index} session prompt did not produce its assistant reply`);
    }));
    assert.equal(new Set(sessionIds).size, 3);
    assert.equal((await consoleProvider.fetchOpenCodeConsoleUsage(profileA)).usage?.fiveHourUsedPercent, 10);
    await assert.rejects(() => consoleProvider.loginOpenCodeConsole(profileA, accountA), /PID/);
    await assert.rejects(() => profiles.removeOpenCodeProfile(profileA), /PID/);
    await report("PASS three built CLI windows in different directories generate as A; quota works; login/purge name owning PIDs");

    // Crash the refresh worker, then use the production quota entry to
    // restart on its stable address with a genuinely short-lived grant.
    const oldBroker = await readBrokerState();
    process.kill(oldBroker.pid, "SIGKILL");
    const sleepDb = new Database(databaseA);
    const short = (await consoleProvider.readPinnedConsoleCredential(profileA)).value;
    short.expires = 1;
    sleepDb.transaction(() => {
      sleepDb.query("UPDATE claudex_console_token SET value=? WHERE id=?").run(JSON.stringify(short), accountA.console!.credentialId);
      sleepDb.query("UPDATE credential SET value=? WHERE id=?").run(JSON.stringify(short), accountA.console!.credentialId);
    })();
    sleepDb.close();
    tokenLifetime = 8;
    assert.equal((await consoleProvider.fetchOpenCodeConsoleUsage(profileA)).usage?.fiveHourUsedPercent, 10);
    assert.notEqual((await readBrokerState()).pid, oldBroker.pid);
    const pausedBroker = await readBrokerState();
    for (const window of windows) process.kill(-window.child.pid, "SIGSTOP");
    process.kill(pausedBroker.pid, "SIGSTOP");
    tokenLifetime = 3600;
    await Bun.sleep(9000);
    const exchangesBeforeWake = events.filter((event) => event.grant === "refresh_token").length;
    process.kill(pausedBroker.pid, "SIGCONT");
    for (const window of windows) process.kill(-window.child.pid, "SIGCONT");
    await Promise.all(windows.map(generate));
    assert.equal(events.filter((event) => event.grant === "refresh_token").length - exchangesBeforeWake, 1);
    const durable = await consoleProvider.readPinnedConsoleCredential(profileA);
    assert.equal(grants.get(tokenGrant.get(durable.value.refresh)!)?.refresh, durable.value.refresh);
    await report("PASS broker SIGKILL recovers through quota; sleeping all window groups and broker past expiry resumes three real generations with one exchange and newest durable token");

    const killedOnRefresh = await readBrokerState();
    process.kill(killedOnRefresh.pid, "SIGKILL");
    const restartDb = new Database(databaseA);
    const restartExpired = { ...(await consoleProvider.readPinnedConsoleCredential(profileA)).value, expires: 1 };
    restartDb.transaction(() => {
      restartDb.query("UPDATE claudex_console_token SET value=? WHERE id=?").run(JSON.stringify(restartExpired), accountA.console!.credentialId);
      restartDb.query("UPDATE credential SET value=? WHERE id=?").run(JSON.stringify(restartExpired), accountA.console!.credentialId);
    })();
    restartDb.close();
    await Promise.all(windows.map(generate));
    assert.notEqual((await readBrokerState()).pid, killedOnRefresh.pid);
    await report("PASS next real native model refresh after broker SIGKILL restarts it without quota/new launch or direct upstream fallback");

    await writeFile(windows[0]!.stop, "");
    assert.equal(await windows[0]!.child.exited, 0);
    await generate(windows[2]!);
    process.kill(-windows[1]!.child.pid, "SIGKILL");
    await windows[1]!.child.exited;
    await generate(windows[2]!);
    await writeFile(windows[2]!.stop, "");
    assert.equal(await windows[2]!.child.exited, 0);
    for (let attempt = 0; attempt < 100 && (await consoleProvider.readPinnedConsoleCredential(profileA)).value.metadata.claudexUpstream; attempt++) await Bun.sleep(50);
    assert.equal((await consoleProvider.readPinnedConsoleCredential(profileA)).value.metadata.server, process.env.FAKE_CONSOLE_URL);
    await assert.rejects(() => stat(brokerStateFile));
    await report("PASS first window exit and second window SIGKILL leave third working; final exit retires broker, removes dead leases, and restores original issuer");
    const directDb = new Database(databaseA);
    assert.equal((directDb.query("SELECT count(*) AS n FROM claudex_console_token").get() as { n: number }).n, 0);
    const directBefore = (await consoleProvider.readPinnedConsoleCredential(profileA)).value;
    directDb.query("UPDATE credential SET value=? WHERE id=?").run(JSON.stringify({ ...directBefore, expires: 1 }), accountA.console!.credentialId);
    directDb.close();
    const directEnv = await consoleProvider.openCodeConsoleEnvironment(profileA);
    await runtime.withOpenCodePrivateServer(directEnv, async (baseUrl, password) => {
      const response = await runtime.fetchOpenCodeApi(fetch, baseUrl, "/api/experimental/generate", password, {
        method: "POST", body: JSON.stringify({ prompt: "reply fake-model-ok", model: { providerID: "opencode-go", id: "minimax-m3" } }),
      });
      assert.equal(response.status, 200, await response.text());
    });
    assert.notEqual((await consoleProvider.readPinnedConsoleCredential(profileA)).value.refresh, directBefore.refresh);
    assert.equal((await consoleProvider.readPinnedConsoleCredential(profileA)).value.metadata.server, process.env.FAKE_CONSOLE_URL);
    await report("PASS after every window exits native OpenCode refreshes, persists and generates directly through original Console without broker");

    const interrupted = await consoleProvider.prepareOpenCodeConsoleRun(profileA);
    const interruptedValue = (await consoleProvider.readPinnedConsoleCredential(profileA)).value;
    process.kill((await readBrokerState()).pid, "SIGKILL");
    await interrupted.release();
    // The already-killed window PID models a stale lease after OS restart.
    await writeFile(join(paths.openCodeProfileV2SessionsDir(profileA), "crashed-window.json"), JSON.stringify({ pid: windows[1]!.child.pid }));
    const recovered = await consoleProvider.prepareOpenCodeConsoleRun(profileA);
    try {
      assert.equal((await consoleProvider.readPinnedConsoleCredential(profileA)).value.refresh, interruptedValue.refresh);
      await runtime.withOpenCodePrivateServer(recovered.env, async (baseUrl, password) => {
        const response = await runtime.fetchOpenCodeApi(fetch, baseUrl, "/api/experimental/generate", password, {
          method: "POST", body: JSON.stringify({ prompt: "reply fake-model-ok", model: { providerID: "opencode-go", id: "minimax-m3" } }),
        });
        assert.equal(response.status, 200, await response.text());
      });
    } finally { await recovered.release(); }
    await broker.stopConsoleProxy(profileA);
    assert.equal((await consoleProvider.readPinnedConsoleCredential(profileA)).value.metadata.server, process.env.FAKE_CONSOLE_URL);
    await report("PASS stale loopback marker plus dead-window lease after broker/launcher death recovers on next launch with newest token and restores original issuer on exit");
  } finally {
    tokenLifetime = 3600;
    for (const window of windows) {
      try { process.kill(-window.child.pid, "SIGCONT"); } catch {}
      if (window.child.exitCode === null) { try { process.kill(-window.child.pid, "SIGKILL"); } catch {} }
      await window.child.exited;
      const output = (await Promise.all(window.output)).join("\n");
      assert(!/fake-(?:access|refresh)-/.test(output), "Window output leaked OAuth secrets");
    }
  }

  let sessionId = "";
  const environmentA = await consoleProvider.openCodeConsoleEnvironment(profileA);
  environmentA.OPENCODE_CONFIG_CONTENT = "{}";
  const credentialB = (await native.readOpenCodeConsoleCredentials(paths.openCodeProfileV2DatabaseFile(profileB)))[0]!;
  await runtime.withOpenCodePrivateServer(environmentA, async (baseUrl, password) => {
    const session = await runtime.fetchOpenCodeApi(fetch, baseUrl, "/api/session", password, {
      method: "POST", body: JSON.stringify({ title: "Acceptance history retained" }),
    });
    assert.equal(session.status, 200);
    sessionId = (await session.json() as { data: { id: string } }).data.id;
    const connected = await runtime.fetchOpenCodeApi(fetch, baseUrl, "/api/credential", password, {
      method: "POST", body: JSON.stringify({ id: credentialB.id, integrationID: "opencode",
        label: credentialB.label, value: credentialB.value, activate: true }),
    });
    assert.equal(connected.status, 200);
  });
  assert.equal((await native.readOpenCodeConsoleCredentials(databaseA)).find((entry) => entry.active)?.value.metadata.accountID, "user_B");
  const repinned = await consoleProvider.prepareOpenCodeConsoleRun(profileA);
  await repinned.release();
  assert.equal((await native.readOpenCodeConsoleCredentials(databaseA)).find((entry) => entry.active)?.id, accountA.console!.credentialId);
  await report("PASS alternate native /connect account is restored to pinned A on next launch");

  selectedAccount = "B";
  await assert.rejects(() => consoleProvider.loginOpenCodeConsole(profileA, accountA), /different account/);
  assert.equal((await consoleProvider.readPinnedConsoleCredential(profileA)).id, accountA.console!.credentialId);
  await report("PASS wrong-account refresh refuses replacement and preserves A");
  selectedAccount = "A";
  await assert.rejects(() => stat(brokerStateFile));
  const refreshed = await consoleProvider.loginOpenCodeConsole(profileA, accountA);
  await assert.rejects(() => stat(brokerStateFile));
  await runtime.withOpenCodePrivateServer(environmentA, async (baseUrl, password) => {
    const session = await runtime.fetchOpenCodeApi(fetch, baseUrl, `/api/session/${sessionId}`, password);
    assert.equal(session.status, 200);
  });
  await report("PASS native device login without broker preserves same-account session history");

  hasSubscription = false;
  await assert.rejects(() => consoleProvider.loginOpenCodeConsole(profileA, refreshed), /no active Go/);
  assert.equal((await consoleProvider.readPinnedConsoleCredential(profileA)).id, refreshed.console!.credentialId);
  const refusedProfile = `go-${randomUUID()}`;
  await assert.rejects(() => consoleProvider.loginOpenCodeConsole(refusedProfile), /no active Go/);
  await assert.rejects(() => stat(paths.openCodeProfileDataFile(refusedProfile)));
  await report("PASS no-subscription add creates no profile; refresh preserves saved account");
  hasSubscription = true;
  process.env.FAKE_LOGIN_MODE = "cancel";
  const cancelledProfile = `go-${randomUUID()}`;
  await assert.rejects(() => consoleProvider.loginOpenCodeConsole(cancelledProfile), /cancelled or failed/);
  await assert.rejects(() => stat(paths.openCodeProfileV2DatabaseFile(cancelledProfile)));
  delete process.env.FAKE_LOGIN_MODE;
  await report("PASS cancelled authorization creates no saved profile/database");

  await assert.rejects(() => stat(join(home, ".local", "share", "opencode", "opencode.db")));
  const marker = await readFile(paths.openCodeProfileDataFile(profileA), "utf8");
  assert(!/fake-(?:access|refresh)-/.test(marker));
  await writeFile(join(home, "events.json"), JSON.stringify(events, null, 2));
  await report("PASS no shared native database, no marker/CLI output token leakage");
  await report(`ALL ACCEPTANCE CHECKS PASSED; retained review artifacts: ${home}`);
} catch (error) {
  await report(`FAIL ${String(error)}`);
  throw error;
} finally {
  fake.stop(true);
}
