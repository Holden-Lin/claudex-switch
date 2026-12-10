import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { saveAliases } from "../src/alias/store";
import { claudeProfileDir, cliProxyAPIProfileDir } from "../src/lib/paths";
import { saveLocalCLIProxyAPIProfile } from "../src/providers/claude/profiles";
import { hasActiveManagedCLIProxyAPI, initializeManagedCLIProxyAPI, stopManagedCLIProxyAPI } from "../src/providers/cliproxyapi/managed";
import { NATIVE_AGY_TOKEN_FILE } from "../src/providers/cliproxyapi/native-antigravity";
import type { LocalCLIProxyAPIProfileData } from "../src/types";
import { resetTestHome, TEST_HOME } from "./helpers";

let profile: LocalCLIProxyAPIProfileData;
let profiles: LocalCLIProxyAPIProfileData[];
const binaryPath = join(import.meta.dir, "fixtures", "fake-cliproxyapi");
const bin = join(TEST_HOME, "native-bin");

beforeEach(async () => {
  await resetTestHome();
  profiles = [];
  await mkdir(bin, { recursive: true });
  for (const command of ["agy", "cursor", "cursor-agent", "claude"]) {
    await writeFile(join(bin, command), `#!/bin/sh\nprintf '${command} argument: %s\\n' "$@"\n`, { mode: 0o755 });
  }
});
afterEach(async () => {
  for (const item of profiles) await stopManagedCLIProxyAPI(item);
  await resetTestHome();
});

async function seed(upstream: LocalCLIProxyAPIProfileData["upstream"]) {
  profile = { type: "local-cliproxyapi", profileId: randomUUID(), binaryPath, upstream, defaultModel: "fable" };
  profiles.push(profile);
  await saveLocalCLIProxyAPIProfile("subscription", profile);
  if (upstream === "cursor") {
    await initializeManagedCLIProxyAPI(profile.profileId, { upstream: "cursor" });
    await writeFile(join(cliProxyAPIProfileDir(profile.profileId), "plugin-auth.json"), JSON.stringify({
      version: 1, upstream, auth: { type: "oauth", access: "cursor-account-one", accountId: "one@example.com" },
    }));
  }
  await saveAliases({ version: 1, aliases: [{ alias: "workbuddy", target: { provider: "claude", profileName: "subscription" }, createdAt: 1 }] });
}

function run(args: string[], preload?: string) {
  return spawnSync(process.execPath, [preload ?? "src/index.ts", "workbuddy", ...args], {
    cwd: process.cwd(), encoding: "utf8", input: "", timeout: 30_000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDEX_DISABLE_AUTO_UPDATE: "1", NO_COLOR: "1", CLAUDEX_FAKE_MODELS: profile.upstream === "antigravity" ? "claude-opus-5-5-high,claude-sonnet-5-5-high" : "hy4free" },
  });
}

function refreshNative(args: string[] = [], env: NodeJS.ProcessEnv = {}, entryPoint = "src/index.ts") {
  return spawnSync(process.execPath, [entryPoint, "refresh", "workbuddy", ...args], {
    cwd: process.cwd(), encoding: "utf8", timeout: 30_000,
    env: { ...process.env, ...env, PATH: `${bin}:${process.env.PATH}`, CLAUDEX_DISABLE_AUTO_UPDATE: "1", NO_COLOR: "1" },
  });
}

test.each(["cursor"] as const)("%s launches native frontend and preserves native arguments, consuming repeated --run flags without creating proxy state", async (upstream) => {
  await seed(upstream);
  const result = run(["--run", "--model", "native-model", "--effort", "xhigh", "--run", "-p", "hello", "--run"]);
  expect(result.status).toBe(0);
  const command = "cursor-agent";
  expect(result.stdout).toContain(`Running ${command}`);
  for (const arg of ["--model", "native-model", "--effort", "xhigh", "-p", "hello"]) expect(result.stdout).toContain(`${command} argument: ${arg}`);
  expect(result.stdout).toContain("Using Cursor account workbuddy");
  expect(result.stdout).not.toContain("claude argument");
  expect(result.stdout).not.toContain("cursor argument: --run");
  expect(await readFile(join(cliProxyAPIProfileDir(profile.profileId), "state.json"), "utf8").catch(() => null)).toBeNull();
});

test.each(["src/index.ts", "dist/claudex-switch.js"])("Cursor launches two aliases concurrently with their own credentials and leaves the global login intact (%s)", async (entryPoint) => {
  await seed("cursor");
  const second = { ...profile, profileId: randomUUID() };
  await saveLocalCLIProxyAPIProfile("second-subscription", second);
  await mkdir(cliProxyAPIProfileDir(second.profileId), { recursive: true });
  await writeFile(join(cliProxyAPIProfileDir(second.profileId), "plugin-auth.json"), JSON.stringify({
    version: 1, upstream: "cursor", auth: { type: "oauth", access: "cursor-account-two", accountId: "two@example.com" },
  }));
  await saveAliases({ version: 1, aliases: [
    { alias: "first", target: { provider: "claude", profileName: "subscription" }, createdAt: 1 },
    { alias: "second", target: { provider: "claude", profileName: "second-subscription" }, createdAt: 1 },
  ] });
  await mkdir(join(TEST_HOME, ".cursor"), { recursive: true });
  const globalAuth = join(TEST_HOME, ".cursor", "auth.json");
  await writeFile(globalAuth, "global-login-must-stay");
  await writeFile(join(bin, "cursor-agent"), `#!/usr/bin/env bun
console.log(JSON.stringify({
  args: process.argv.slice(2), token: process.env.CURSOR_AUTH_TOKEN,
  store: process.env.AGENT_CLI_CREDENTIAL_STORE, config: process.env.CURSOR_CONFIG_DIR,
  home: process.env.HOME,
  inheritedAuth: Object.keys(process.env).filter((key) => /^(CURSOR_API_KEY|GROK_BUILD_API_KEY|CURSOR_REFRESH_TOKEN|CURSOR_TOKEN_COMMAND)$/.test(key)),
}));
`, { mode: 0o755 });
  const launch = async (alias: string) => {
    const child = Bun.spawn([process.execPath, entryPoint, alias, "--run", "--print", "hello"], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDEX_DISABLE_AUTO_UPDATE: "1",
        CURSOR_AUTH_TOKEN: "wrong-account", CURSOR_API_KEY: "wrong-key", GROK_BUILD_API_KEY: "wrong-key",
        CURSOR_REFRESH_TOKEN: "wrong-refresh", CURSOR_TOKEN_COMMAND: "false", CURSOR_CONFIG_DIR: "/wrong-config" },
      stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout).not.toContain("wrong-account");
    return JSON.parse(stdout.trim().split("\n").at(-1)!);
  };
  const [first, other] = await Promise.all(["first", "second"].map(launch));
  for (const [result, selected, token] of [[first, profile, "cursor-account-one"], [other, second, "cursor-account-two"]] as const) {
    expect(result).toEqual({ args: ["--print", "hello"], token, store: "memory",
      config: join(cliProxyAPIProfileDir(selected.profileId), "cursor-native"), home: TEST_HOME, inheritedAuth: [] });
    expect(await Bun.file(join(cliProxyAPIProfileDir(selected.profileId), "state.json")).exists()).toBe(false);
    if (process.platform !== "win32") expect((await stat(result.config)).mode & 0o777).toBe(0o700);
  }
  expect(await launch("first")).toEqual(first);
  expect(await readFile(globalAuth, "utf8")).toBe("global-login-must-stay");
});

test("Cursor rejects credential overrides before spawning or printing secrets", async () => {
  await seed("cursor");
  for (const args of [["--api-key", "secret-key"], ["--auth-token=secret-token"], ["--token-command", "secret-command"]]) {
    const result = run(["--run", ...args]);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("login is selected by alias");
    expect(result.stdout + result.stderr).not.toContain("secret-");
    expect(result.stdout).not.toContain("cursor argument");
  }
});

test.each(["missing", "global-reference", "expired"])("Cursor %s login asks for interactive sign-in instead of using the global account", async (kind) => {
  await seed("cursor");
  const auth = kind === "global-reference" ? { type: "oauth", access: "", refresh: "cursor-agent" }
    : { type: "oauth", access: "expired-token", expires: 1 };
  const file = Bun.file(join(cliProxyAPIProfileDir(profile.profileId), "plugin-auth.json"));
  if (kind === "missing") await file.delete();
  else await file.write(JSON.stringify({ version: 1, upstream: "cursor", auth }));
  const result = run(["--run"]);
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).toContain("interactive terminal");
  expect(result.stdout).not.toContain("cursor argument");
});

async function inspectNativeAgy() {
  await writeFile(join(bin, "agy"), `#!/usr/bin/env bun
const args = process.argv.slice(2);
console.log(JSON.stringify({
  args,
  storage: process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE,
  gateway: Object.keys(process.env).some((name) => name.startsWith("AGY_LLM_GATEWAY_")),
  adc: Boolean(process.env.AGY_ADC_AUTH),
}));
`, { mode: 0o755 });
}

function nativeAgyOutput(stdout: string) {
  return JSON.parse(stdout.trim().split("\n").at(-1)!);
}

test("Antigravity starts the native OAuth profile even without a proxy login or daemon", async () => {
  await seed("antigravity");
  await inspectNativeAgy();
  const directory = join(claudeProfileDir("subscription"), "agy-native");
  const result = run(["--run"]);
  expect({ code: result.status, error: result.stderr }).toEqual({ code: 0, error: "" });
  expect(result.stdout).toContain("Using Antigravity native profile workbuddy");
  expect(nativeAgyOutput(result.stdout)).toEqual({
    args: ["--gemini_dir", directory, "--app_data_dir", "antigravity-cli"],
    storage: "1",
    gateway: false,
    adc: false,
  });
  if (process.platform !== "win32") expect((await stat(directory)).mode & 0o777).toBe(0o700);
  expect(await Bun.file(join(cliProxyAPIProfileDir(profile.profileId), "state.json")).exists()).toBe(false);
});

test.each(["src/index.ts", "dist/claudex-switch.js"])("Antigravity refresh establishes the same native login used by the next run, preserving the proxy credential (%s)", async (entryPoint) => {
  await seed("antigravity");
  const authDir = join(cliProxyAPIProfileDir(profile.profileId), "auth");
  await mkdir(authDir, { recursive: true });
  const proxyFile = join(authDir, "fixture.json");
  await writeFile(proxyFile, "proxy-login-unchanged");
  await writeFile(join(bin, "agy"), `#!/usr/bin/env bun
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const args = process.argv.slice(2);
const dir = join(args[args.indexOf("--gemini_dir") + 1], args[args.indexOf("--app_data_dir") + 1]);
const file = join(dir, ${JSON.stringify(NATIVE_AGY_TOKEN_FILE)});
if (process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== "1") process.exit(9);
if (Object.keys(process.env).some(key => key.startsWith("AGY_LLM_GATEWAY_")) || process.env.AGY_ADC_AUTH) process.exit(10);
if (args.includes("-p")) {
  console.log((await readFile(file, "utf8")) === "fixture-native-login" ? "already logged in" : "not logged in");
} else {
  await mkdir(dir, { recursive: true });
  await writeFile(file, "fixture-native-login");
}
`, { mode: 0o755 });
  const result = refreshNative([], { AGY_LLM_GATEWAY_API_KEY: "fixture-gateway", AGY_ADC_AUTH: "true", AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "0" }, entryPoint);
  expect({ status: result.status, error: result.stderr }).toEqual({ status: 0, error: "" });
  expect(result.stdout).toContain("native login is ready");
  const next = run(["--run", "--model", "gemini-4-neon-xhigh", "-p", "hello"], entryPoint);
  expect({ status: next.status, error: next.stderr }).toEqual({ status: 0, error: "" });
  expect(next.stdout).toContain("already logged in");
  expect(await readFile(proxyFile, "utf8")).toBe("proxy-login-unchanged");
});

test.each([0, 1])("Antigravity refresh does not claim a login when agy exits %i without saving one", async (code) => {
  await seed("antigravity");
  await writeFile(join(bin, "agy"), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
  const result = refreshNative();
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).not.toContain("native login is ready");
  expect(result.stdout + result.stderr).toContain("claudex-switch refresh workbuddy");
});

test("Antigravity cancelled native refresh leaves both saved logins intact", async () => {
  await seed("antigravity");
  const directory = join(claudeProfileDir("subscription"), "agy-native", "antigravity-cli");
  await mkdir(directory, { recursive: true });
  const tokenFile = join(directory, NATIVE_AGY_TOKEN_FILE);
  await writeFile(tokenFile, "existing-native-login");
  const authDir = join(cliProxyAPIProfileDir(profile.profileId), "auth");
  await mkdir(authDir, { recursive: true });
  const proxyFile = join(authDir, "fixture.json");
  await writeFile(proxyFile, "existing-proxy-login");
  await writeFile(join(bin, "agy"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  expect(refreshNative().status).toBe(1);
  expect(await readFile(tokenFile, "utf8")).toBe("existing-native-login");
  expect(await readFile(proxyFile, "utf8")).toBe("existing-proxy-login");
});

test("Antigravity explicit proxy refresh retains the proxy identity check and never opens native agy", async () => {
  await seed("antigravity");
  const result = refreshNative(["--cliproxy", "claudecode"]);
  expect(result.status).toBe(1);
  expect(result.stderr + result.stdout).toContain("no saved identity fingerprint");
  expect(result.stdout).not.toContain("agy argument:");
  expect(result.stdout).not.toContain("Opening Antigravity native login");
});

test.each([["--cliproxy", "unknown"], ["--ignored"]])("refresh rejects unsupported options %j", async (...args) => {
  await seed("antigravity");
  const result = refreshNative(args);
  expect(result.status).toBe(1);
  expect(result.stderr + result.stdout).toContain("Usage: claudex-switch refresh");
  expect(result.stdout).not.toContain("agy argument:");
});

test("Antigravity consumes repeated --run flags, preserves native arguments and normalizes model effort without consulting the proxy catalog", async () => {
  await seed("antigravity");
  await inspectNativeAgy();
  for (const spelling of [
    ["--model", "gemini-4-neon", "xhigh"],
    ["--model", "gemini-4-neon-xhigh"],
    ["--model", "gemini-4-neon xhigh"],
    ["--model", "gemini-4-neon-high", "--effort", "xhigh"],
    ["--model=gemini-4-neon-xhigh"],
    ["--effort=xhigh", "--model", "gemini-4-neon"],
  ]) {
    const result = run(["--run", ...spelling, "--run", "--settings", '{"colorScheme":"dark"}', "-p", "hello", "--mode", "plan", "--run"]);
    expect({ spelling, code: result.status, error: result.stderr }).toEqual({ spelling, code: 0, error: "" });
    expect(nativeAgyOutput(result.stdout).args.slice(4)).toEqual([
      "--model", "gemini-4-neon-xhigh", "--settings", '{"colorScheme":"dark"}', "-p", "hello", "--mode", "plan",
    ]);
  }
  const native = run(["--run", "--model", "Gemini 4 Neon (XHigh)", "--", "hello"]);
  expect(native.status).toBe(0);
  expect(nativeAgyOutput(native.stdout).args.slice(4)).toEqual(["--model", "Gemini 4 Neon (XHigh)", "--", "hello"]);
});

test("Antigravity aliases select separate persistent directories and clear inherited gateway auth", async () => {
  await seed("antigravity");
  await saveLocalCLIProxyAPIProfile("second-subscription", { ...profile, profileId: randomUUID() });
  await saveAliases({ version: 1, aliases: [
    { alias: "first", target: { provider: "claude", profileName: "subscription" }, createdAt: 1 },
    { alias: "second", target: { provider: "claude", profileName: "second-subscription" }, createdAt: 1 },
  ] });
  await inspectNativeAgy();
  const launch = async (alias: string) => {
    const child = Bun.spawn([process.execPath, "src/index.ts", alias, "--run"], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDEX_DISABLE_AUTO_UPDATE: "1", NO_COLOR: "1",
        AGY_LLM_GATEWAY_URL: "http://127.0.0.1:1", AGY_LLM_GATEWAY_API_KEY: "wrong-account",
        AGY_LLM_GATEWAY_HEADERS: "wrong-authorization", AGY_LLM_GATEWAY_WIRE_PROTOCOL: "genai",
        AGY_ADC_AUTH: "true", AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "0" },
      stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout).not.toContain("wrong-account");
    const result = nativeAgyOutput(stdout);
    expect(result).toMatchObject({ gateway: false, adc: false, storage: "1" });
    return result.args[1];
  };
  const [first, second] = await Promise.all(["first", "second"].map(launch));
  expect(first).not.toBe(second);
  expect(await launch("first")).toBe(first);
});

test("Antigravity cannot use a forwarded flag to change the alias's profile directory", async () => {
  await seed("antigravity");
  for (const args of [["--gemini_dir", "/tmp/elsewhere"], ["--app_data_dir=elsewhere"]]) {
    const result = run(["--run", ...args]);
    expect(result.status).toBe(1);
    expect(result.stderr + result.stdout).toContain("the alias selects the Antigravity profile directory");
    expect(result.stdout).not.toContain("agy argument");
  }
});

test("Antigravity reports native executable failure without starting a proxy", async () => {
  await seed("antigravity");
  await writeFile(join(bin, "agy"), "#!/nonexistent-native-interpreter\n", { mode: 0o755 });
  const result = run(["--run"]);
  expect(result.status).toBe(1);
  expect(result.stderr + result.stdout).toContain("Failed to start agy");
  expect(await Bun.file(join(cliProxyAPIProfileDir(profile.profileId), "state.json")).exists()).toBe(false);
});

async function seedWorkBuddy(alias: string, upstream: "workbuddy" | "workbuddy-ai", auth: Record<string, unknown>) {
  const item: LocalCLIProxyAPIProfileData = { type: "local-cliproxyapi", profileId: randomUUID(), binaryPath, upstream, defaultModel: "fable" };
  profile = item;
  profiles.push(item);
  await saveLocalCLIProxyAPIProfile(alias, item);
  await initializeManagedCLIProxyAPI(item.profileId, { upstream });
  await writeFile(join(cliProxyAPIProfileDir(item.profileId), "plugin-auth.json"), JSON.stringify({
    version: 1, upstream, auth: { type: "oauth", refresh: `refresh-of-${alias}`, expires: Date.now() + 300 * 86_400_000, ...auth },
  }));
  return item;
}

const aliasesFor = (...names: string[]) => saveAliases({ version: 1, aliases: names.map((alias) => (
  { alias, target: { provider: "claude" as const, profileName: alias }, createdAt: 1 })) });

// Prints what decides the account; waits for $CODEBUDDY_STOP_FILE when given.
const fakeCodeBuddy = () => writeFile(join(bin, "codebuddy"), `#!/usr/bin/env bun
import { existsSync } from "node:fs";
console.log(JSON.stringify({ args: process.argv.slice(2), env: Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(CODEBUDDY_|ACC_)/.test(key))) }));
while (process.env.CODEBUDDY_STOP_FILE && !existsSync(process.env.CODEBUDDY_STOP_FILE)) await Bun.sleep(20);
`, { mode: 0o755 });

function launch(args: string[], env: NodeJS.ProcessEnv = {}, entryPoint = "src/index.ts") {
  return Bun.spawn([process.execPath, entryPoint, ...args], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDEX_DISABLE_AUTO_UPDATE: "1", NO_COLOR: "1", ...env },
    stdin: "ignore", stdout: "pipe", stderr: "pipe",
  });
}

test.each(["src/index.ts", "dist/claudex-switch.js"])("WorkBuddy starts codebuddy for two aliases at once, each as its own account and region, whatever the shell or CodeBuddy's own login says (%s)", async (entryPoint) => {
  const intl = await seedWorkBuddy("intl", "workbuddy-ai", { access: "token-intl", uid: "uid-intl", domain: "www.workbuddy.ai" });
  const team = await seedWorkBuddy("team", "workbuddy", { access: "token-team", uid: "uid-team", domain: "copilot.tencent.com", enterpriseId: "ent-1" });
  await aliasesFor("intl", "team");
  await fakeCodeBuddy();
  const sharedLogin = join(TEST_HOME, "Library", "Application Support", "CodeBuddyExtension", "Data", "Public", "auth", "Tencent-Cloud.coding-copilot.info");
  await mkdir(join(sharedLogin, ".."), { recursive: true });
  await writeFile(sharedLogin, "codebuddy-own-login-must-stay");
  const inherited = {
    CODEBUDDY_AUTH_TOKEN: "wrong-token", CODEBUDDY_AUTH_TOKEN_FILE_DESCRIPTOR: "9", CODEBUDDY_AUTH_SNAPSHOT_PATH: "/wrong",
    CODEBUDDY_API_KEY: "wrong-key", CODEBUDDY_BASE_URL: "http://wrong", CODEBUDDY_CUSTOM_HEADERS: "X-User-Id: wrong",
    CODEBUDDY_INTERNET_ENVIRONMENT: "ioa", CODEBUDDY_INTERNET_ENVIROMENT: "ioa", CODEBUDDY_CONFIG_DIR: "/wrong",
    ACC_PRODUCT_CONFIG_V3: "{}", CODEBUDDY_SMALL_FAST_MODEL: "kept",
  };
  const session = async (alias: string) => {
    const child = launch([alias, "--run", "--run", "--model", "deepseek-v4.1-flash", "high", "-p", "hello"], inherited, entryPoint);
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    return { stdout, ...JSON.parse(stdout.trim().split("\n").at(-1)!) };
  };
  const [first, second] = await Promise.all([session("intl"), session("team")]);
  for (const [result, item, env] of [
    [first, intl, { CODEBUDDY_AUTH_TOKEN: "token-intl", CODEBUDDY_INTERNET_ENVIRONMENT: "public", CODEBUDDY_CUSTOM_HEADERS: "X-User-Id: uid-intl\nX-Domain: www.workbuddy.ai" }],
    [second, team, { CODEBUDDY_AUTH_TOKEN: "token-team", CODEBUDDY_INTERNET_ENVIRONMENT: "internal", CODEBUDDY_CUSTOM_HEADERS: "X-User-Id: uid-team\nX-Enterprise-Id: ent-1\nX-Tenant-Id: ent-1\nX-Domain: copilot.tencent.com" }],
  ] as const) {
    const directory = cliProxyAPIProfileDir(item.profileId);
    expect(result.args).toEqual(["--model", "deepseek-v4.1-flash", "--effort", "high", "-p", "hello"]);
    expect(result.env).toEqual({ ...env, CODEBUDDY_CONFIG_DIR: join(directory, "codebuddy-native"), CODEBUDDY_CREDENTIALS_IN_MEMORY: "1", CODEBUDDY_SMALL_FAST_MODEL: "kept" });
    // The refresh token is spent once: only the alias's own store may hold it.
    expect(JSON.stringify(result.env)).not.toContain("refresh-of");
    if (process.platform !== "win32") expect((await stat(join(directory, "codebuddy-native"))).mode & 0o777).toBe(0o700);
    // No proxy is started for a native session.
    expect(await Bun.file(join(directory, "state.json")).exists()).toBe(false);
  }
  expect(await readFile(sharedLogin, "utf8")).toBe("codebuddy-own-login-must-stay");
});

test.each([
  ["missing", {}],
  ["expired", { access: "expired-token", refresh: "", expires: 1 }],
  ["desktop app reference", { access: "", refresh: "", expires: 0, source: "desktop", uid: "uid-desktop" }],
])("WorkBuddy %s login asks for a sign-in instead of starting codebuddy on its own account", async (_kind, auth) => {
  await seedWorkBuddy("wb", "workbuddy-ai", auth);
  await aliasesFor("wb");
  await fakeCodeBuddy();
  const child = launch(["wb", "--run"]);
  const output = (await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])).join("");
  expect(await child.exited).toBe(1);
  expect(output).toContain("interactive terminal");
  expect(output).not.toContain('"args"');
});

test("a running codebuddy session keeps its account from being refreshed or purged", async () => {
  const item = await seedWorkBuddy("wb", "workbuddy-ai", { access: "token", uid: "uid" });
  await aliasesFor("wb");
  await fakeCodeBuddy();
  const stop = join(TEST_HOME, "stop-codebuddy");
  const session = launch(["wb", "--run"], { CODEBUDDY_STOP_FILE: stop });
  const reader = session.stdout.getReader();
  for (let output = ""; !output.includes('"args"');) output += new TextDecoder().decode((await reader.read()).value);
  expect(await hasActiveManagedCLIProxyAPI(item)).toBe(true);
  await expect(stopManagedCLIProxyAPI(item)).rejects.toThrow("still using");
  await writeFile(stop, "");
  expect(await session.exited).toBe(0);
  expect(await hasActiveManagedCLIProxyAPI(item)).toBe(false);
});

test("a missing codebuddy command says how to install it", async () => {
  await seedWorkBuddy("wb", "workbuddy-ai", { access: "token", uid: "uid" });
  await aliasesFor("wb");
  await writeFile(join(bin, "codebuddy"), "#!/nonexistent-native-interpreter\n", { mode: 0o755 });
  const child = launch(["wb", "--run"]);
  const output = (await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])).join("");
  expect(await child.exited).toBe(1);
  expect(output).toContain("@tencent-ai/codebuddy-code");
});

test("`workbuddy --run` without such an alias starts first-use setup", async () => {
  await saveAliases({ version: 1, aliases: [] });
  const child = launch(["workbuddy", "--run"]);
  const output = (await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])).join("");
  expect(await child.exited).toBe(1);
  expect(output).toContain("WorkBuddy needs an interactive terminal to choose its region");
});

test.each([{ args: [] }, { args: ["-p", "reply OK"] }])("workbuddy cc --model hy4free preserves explicit Claude routing and print arguments %j", async ({ args }) => {
  await seed("workbuddy");
  await initializeManagedCLIProxyAPI(profile.profileId, { upstream: "workbuddy" });
  await writeFile(join(cliProxyAPIProfileDir(profile.profileId), "plugin-auth.json"), JSON.stringify({
    version: 1, upstream: "workbuddy", auth: { type: "oauth", access: "fixture-access", refresh: "fixture-refresh", expires: Date.now() + 3_600_000 },
  }));
  // The proxy supervisor re-enters argv[1], so both processes use this same
  // vendor transport fixture while the real dispatcher and adapter still run.
  const preload = join(TEST_HOME, "vendor-transport.mjs");
  await writeFile(preload, `const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => new URL(String(input)).pathname === "/v3/config"
  ? Promise.resolve(Response.json({ code: 0, data: { agents: [{ name: "cli", models: ["hy4free"] }], models: [{ id: "hy4free", name: "HY", credits: "x0.00", maxInputTokens: 200000 }] } }))
  : realFetch(input, init);
await import(${JSON.stringify(join(process.cwd(), "src/index.ts"))});
`);
  const result = run(["cc", "--model", "hy4free", ...args], preload);
  expect({ status: result.status, error: result.stderr }).toEqual({ status: 0, error: "" });
  expect(result.stdout).toContain("Running claude --permission-mode auto --model hy4free --settings");
  for (const arg of ["--model", "hy4free", ...args]) expect(result.stdout).toContain(`claude argument: ${arg}`);
});
