import { spawn } from "child_process";
import { chmod, mkdir } from "fs/promises";
import { join } from "path";
import { cleanupOpenShimDir, createOpenShimDir } from "../../lib/browser";
import { OPENCODE_LOCKS_DIR, openCodeProfileConsoleLock, openCodeProfileV2DatabaseFile, openCodeProfileV2DataHome, openCodeProfileV2RuntimeDir, openCodeProfileV2SessionsDir } from "../../lib/paths";
import { assertNoOpenCodeSessions } from "./lock";
import { acquireConsoleSession, consoleUpstream, installConsoleRefreshPlugin, stopConsoleProxy, watchConsoleProxy } from "./console-proxy";
import type { OpenCodeGoProfileData, UsageFetchResult, UsageInfo } from "../../types";
import { readOpenCodeConsoleCredentials, type OpenCodeConsoleCredential } from "./native";
import { fetchOpenCodeGoCatalogIds, prepareOpenCodeModelCatalog } from "./catalog";
import { OPENCODE_GO_PROVIDER_ID, createOpenCodeProfileId, getOpenCodeProfileData, removeOpenCodeProfile, saveOpenCodeConsoleProfile } from "./profiles";
import { acquireProfileLock, applyManagedCompactionPolicy, fetchOpenCodeApi, isOpenCodeFreeModel, locationData, OPENCODE_FREE_PROVIDER_ID, restrictOpenCodeProviders, verifyEffectiveOpenCodeRouting, withOpenCodePrivateServer, type OpenCodeCompactionGuard } from "./runtime";

type JsonRecord = Record<string, unknown>;
class ConsoleReconnectError extends Error {}
function record(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function openCodeConsoleEnvironment(profileId: string): Promise<NodeJS.ProcessEnv> {
  const root = openCodeProfileV2RuntimeDir(profileId);
  const data = openCodeProfileV2DataHome(profileId);
  for (const path of [root, data, join(data, "opencode"), join(root, "state"), join(root, "cache"), OPENCODE_LOCKS_DIR()]) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    await chmod(path, 0o700);
  }
  const env = { ...process.env };
  delete env.OPENCODE_AUTH_CONTENT;
  delete env.OPENCODE_API_KEY;
  delete env.OPENCODE_PASSWORD;
  env.OPENCODE_DB = openCodeProfileV2DatabaseFile(profileId);
  env.XDG_DATA_HOME = data;
  env.XDG_STATE_HOME = join(root, "state");
  env.XDG_CACHE_HOME = join(root, "cache");
  env.OPENCODE_DISABLE_AUTOUPDATE = "1";
  await prepareOpenCodeModelCatalog(env);
  return env;
}

function consoleUrl(credential: OpenCodeConsoleCredential, path: string): URL {
  const url = new URL(`${consoleUpstream(credential.value).replace(/\/$/, "")}${path}`);
  // Native OpenCode supports self-hosted Consoles. HTTP is local-test only.
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) {
    throw new Error("Invalid OpenCode Console server address.");
  }
  return url;
}

async function consoleGet(credential: OpenCodeConsoleCredential, path: string): Promise<Response> {
  return fetch(consoleUrl(credential, path), {
    headers: { Authorization: `Bearer ${credential.value.access}`, "x-org-id": credential.value.metadata.orgID },
    signal: AbortSignal.timeout(5_000), redirect: "error",
  });
}

/** The Console subscription is active until access.endsAt, including pending cancellation. */
export function parseOpenCodeConsoleStatus(data: unknown, now = Date.now()): { active: boolean; usage: UsageInfo | null } {
  if (!record(data) || !record(data.access)) return { active: false, usage: null };
  const access = data.access;
  const endsAt = typeof access.endsAt === "string" ? Date.parse(access.endsAt) : NaN;
  const startsAt = typeof access.startsAt === "string" ? Date.parse(access.startsAt) : null;
  if (!Number.isFinite(endsAt) || endsAt <= now || (startsAt !== null && (!Number.isFinite(startsAt) || startsAt > now))) {
    return { active: false, usage: null };
  }
  const meters = record(access.meters) ? access.meters : {};
  const meter = (value: unknown) => {
    if (!record(value) || typeof value.limitMicroCents !== "string" || typeof value.usedMicroCents !== "string" ||
        !/^\d+$/.test(value.limitMicroCents) || !/^\d+$/.test(value.usedMicroCents)) return null;
    const limit = Number(value.limitMicroCents), used = Number(value.usedMicroCents);
    if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(used)) return null;
    const resetsAt = typeof value.resetsAt === "string" ? Date.parse(value.resetsAt) : NaN;
    return { used: Math.min(100, used / limit * 100), resetsAt: Number.isFinite(resetsAt) ? resetsAt : null };
  };
  const fiveHour = meter(meters.fiveHour), week = meter(meters.week), month = meter(meters.month);
  return { active: true, usage: !fiveHour && !week && !month ? null : {
    fiveHourUsedPercent: fiveHour?.used ?? null, fiveHourResetsAt: fiveHour?.resetsAt ?? null,
    weeklyUsedPercent: week?.used ?? null, weeklyResetsAt: week?.resetsAt ?? null,
    monthlyUsedPercent: month?.used ?? null, monthlyResetsAt: month ? month.resetsAt ?? endsAt : null,
  } };
}

async function requireSubscription(credential: OpenCodeConsoleCredential): Promise<UsageInfo | null> {
  const response = await consoleGet(credential, "/api/go/status");
  if (response.status === 401 || response.status === 403) throw new ConsoleReconnectError("OpenCode Console authorization expired; reconnect this account.");
  if (!response.ok) throw new Error("Could not verify the Go subscription; retry when OpenCode Console is reachable.");
  const status = parseOpenCodeConsoleStatus(await response.json());
  if (!status.active) throw new Error("The selected workspace has no active Go subscription. Sign in again and authorize the workspace that owns Go.");
  return status.usage;
}

export async function readPinnedConsoleCredential(profileId: string, profile?: OpenCodeGoProfileData): Promise<OpenCodeConsoleCredential> {
  const identity = (profile ?? await getOpenCodeProfileData(profileId)).console;
  if (!identity) throw new Error("This profile has no OpenCode subscription login.");
  const credential = (await readOpenCodeConsoleCredentials(openCodeProfileV2DatabaseFile(profileId)))
    .find((item) => item.id === identity.credentialId);
  if (!credential || credential.value.metadata.accountID !== identity.accountId || credential.value.metadata.orgID !== identity.orgId) {
    throw new Error("OpenCode subscription identity is missing or changed; reconnect this alias.");
  }
  return credential;
}

async function nativeModels(env: NodeJS.ProcessEnv, credentialId: string): Promise<JsonRecord[]> {
  return withOpenCodePrivateServer(env, async (baseUrl, password) => {
    const activated = await fetchOpenCodeApi(fetch, baseUrl, `/api/credential/${encodeURIComponent(credentialId)}/activate`, password, { method: "POST" });
    if (activated.status !== 204) throw new Error("Could not select this alias's OpenCode subscription.");
    const deadline = Date.now() + 10_000;
    let signature = "";
    let stable = 0;
    while (Date.now() < deadline) {
      const response = await fetchOpenCodeApi(fetch, baseUrl, "/api/model", password);
      if (response.ok) {
        const models = locationData(await response.json());
        if (Array.isArray(models) && models.some((item) => record(item) && item.providerID === OPENCODE_GO_PROVIDER_ID && item.enabled !== false)) {
          const integrationResponse = await fetchOpenCodeApi(fetch, baseUrl, "/api/integration/opencode", password);
          const integration = integrationResponse.ok ? locationData(await integrationResponse.json()) : null;
          if (record(integration) && Array.isArray(integration.connections) && record(integration.connections[0]) &&
              integration.connections[0].id === credentialId && record(integration.connections[0].status) &&
              integration.connections[0].status.status === "needs_auth") {
            throw new ConsoleReconnectError("OpenCode subscription authorization needs reconnecting.");
          }
          const stored = (await readOpenCodeConsoleCredentials(env.OPENCODE_DB!)).find((item) => item.id === credentialId);
          if (stored && stored.value.expires > Date.now() && record(integration) &&
              Array.isArray(integration.connections) && record(integration.connections[0]) &&
              integration.connections[0].id === credentialId && !integration.connections[0].status) {
            const nextSignature = JSON.stringify(models);
            stable = nextSignature === signature ? stable + 1 : 0;
            signature = nextSignature;
            if (stable >= 2) return models.filter(record);
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("OpenCode could not load this workspace's subscription models; reconnect or retry.");
  });
}

export async function fetchOpenCodeConsoleGoModels(models: JsonRecord[], credential: OpenCodeConsoleCredential): Promise<JsonRecord[]> {
  const configResponse = await consoleGet(credential, "/api/v2/config");
  if (!configResponse.ok) throw new Error("Could not verify the workspace's Console model configuration.");
  const config = await configResponse.json();
  const provider = record(config) && record(config.providers) ? config.providers[OPENCODE_GO_PROVIDER_ID] : null;
  const modelOverrides = record(provider) && (provider.models === undefined || record(provider.models))
    ? provider.models ?? {}
    : null;
  const disabledModels = modelOverrides
    ? new Set(Object.entries(modelOverrides).filter(([, model]) => record(model) && model.disabled === true).map(([id]) => id))
    : new Set<string>();
  const ids = await fetchOpenCodeGoCatalogIds();
  if (!ids) throw new Error("Could not load OpenCode's Go model catalog.");
  // Console OAuth integration is "opencode", but its subscription provider is
  // "opencode-go". Its model config is an overlay on OpenCode's catalog, not
  // an allowlist: an empty object inherits every effective native Go model.
  // Zen may declare the same IDs on a different billing route.
  const available = modelOverrides === null ? [] : models.filter((item) => item.providerID === OPENCODE_GO_PROVIDER_ID &&
    item.enabled !== false && typeof item.id === "string" && !disabledModels.has(item.id) && ids.has(item.id));
  if (available.length === 0) throw new Error("This Console workspace has no available Go models; check its subscription and retry.");
  return available;
}

export function normalizeOpenCodeConsoleModel(model: string): string {
  const trimmed = model.trim();
  // v1.18.0 saved the Zen prefix by mistake; keep those profiles usable while
  // always selecting the subscription route, including explicit old overrides.
  const normalized = trimmed.replace(/^opencode\//, `${OPENCODE_GO_PROVIDER_ID}/`);
  if (!/^opencode-go\/[^/\s]+$/.test(normalized)) throw new Error("Subscription models must use opencode-go/<model>.");
  return normalized;
}

/** Pin the launch model; a saved default the catalog retired falls forward to the closest offered model. */
export function resolveOpenCodeConsoleRunModel(
  selectedModel: string | undefined,
  savedDefault: string | undefined,
  available: JsonRecord[],
): { model: string; stale?: string } {
  const fallback = `${OPENCODE_GO_PROVIDER_ID}/${available[0]!.id}`;
  const normalized = normalizeOpenCodeConsoleModel(selectedModel ?? savedDefault ?? fallback);
  if (selectedModel || available.some((item) => item.providerID === OPENCODE_GO_PROVIDER_ID && `${OPENCODE_GO_PROVIDER_ID}/${item.id}` === normalized)) {
    return { model: normalized };
  }
  // An explicitly requested model keeps buildOpenCodeConsoleConfig's precise
  // refusal. A saved default that upstream retired would otherwise block every
  // launch, so fall forward like a fresh login would — preferring the retired
  // model's own family (longcat-2.5-preview-free -> longcat-2.5) over an
  // unrelated first entry.
  const offered = available.flatMap((item) => item.providerID === OPENCODE_GO_PROVIDER_ID && typeof item.id === "string" ? [item.id] : []);
  const id = normalized.slice(OPENCODE_GO_PROVIDER_ID.length + 1);
  const family = offered.filter((candidate) => id.startsWith(`${candidate}-`)).sort((a, b) => b.length - a.length)[0];
  return { model: family ? `${OPENCODE_GO_PROVIDER_ID}/${family}` : fallback, stale: normalized };
}

function validateConsoleProvider(provider: JsonRecord): void {
  if (provider.settings || provider.headers || provider.body || provider.canonical || provider.package || provider.env) {
    throw new Error("Remove custom OpenCode provider routing before using a subscription alias.");
  }
  const overrides = provider.models ?? {};
  if (!record(overrides)) throw new Error("Invalid OpenCode model configuration.");
  for (const previous of Object.values(overrides)) {
    if (!record(previous)) throw new Error("Invalid OpenCode model override.");
    if (previous.settings || previous.headers || previous.body || previous.package || previous.modelID) {
      throw new Error("Remove custom OpenCode model routing before using a subscription alias.");
    }
    if (previous.variants !== undefined && (!Array.isArray(previous.variants) || previous.variants.some((variant) =>
      !record(variant) || variant.settings || variant.headers || variant.body))) {
      throw new Error("Remove custom OpenCode model variant routing before using a subscription alias.");
    }
  }
}

export function buildOpenCodeConsoleConfig(source: string | undefined, model: string, models: JsonRecord[], go: JsonRecord[]): JsonRecord {
  const config: unknown = source?.trim() ? JSON.parse(source) : {};
  if (!record(config)) throw new Error("Invalid OpenCode configuration.");
  const selected = normalizeOpenCodeConsoleModel(model);
  if (!go.some((item) => item.providerID === OPENCODE_GO_PROVIDER_ID && `${OPENCODE_GO_PROVIDER_ID}/${item.id}` === selected)) throw new Error("The selected model is unavailable through this workspace's Go subscription.");
  const providers = config.providers ?? {};
  if (!record(providers)) throw new Error("Invalid OpenCode provider configuration.");
  const provider = providers[OPENCODE_GO_PROVIDER_ID] ?? {};
  if (!record(provider)) throw new Error("Invalid OpenCode Console provider configuration.");
  // Do not let user-configured keys/endpoints supersede the selected native OAuth.
  validateConsoleProvider(provider);
  const overrides = provider.models ?? {};
  if (!record(overrides)) throw new Error("Invalid OpenCode model configuration.");
  const allowed = new Set(go.map((item) => item.id));
  const selectedOverrides: JsonRecord = { ...overrides };
  const allIds = new Set([...Object.keys(overrides), ...models.filter((item) => item.providerID === OPENCODE_GO_PROVIDER_ID).map((item) => String(item.id))]);
  for (const id of allIds) {
    const previous = selectedOverrides[id] ?? {};
    if (!record(previous)) throw new Error("Invalid OpenCode model override.");
    selectedOverrides[id] = allowed.has(id) ? previous : { ...previous, disabled: true };
  }
  config.providers = { ...providers, [OPENCODE_GO_PROVIDER_ID]: { ...provider, models: selectedOverrides } };
  // Console OAuth also unlocks paid native models. Keep only zero-priced
  // native models alongside Go, preserving explicit user model disables.
  const native = providers[OPENCODE_FREE_PROVIDER_ID] ?? {};
  if (!record(native)) throw new Error("Invalid native OpenCode provider configuration.");
  validateConsoleProvider(native);
  const nativeOverrides = native.models ?? {};
  if (!record(nativeOverrides)) throw new Error("Invalid native OpenCode model configuration.");
  const free = new Set(models.filter(isOpenCodeFreeModel).map((item) => String(item.id)));
  const nativeIds = new Set([...Object.keys(nativeOverrides), ...models.filter((item) => item.providerID === OPENCODE_FREE_PROVIDER_ID).map((item) => String(item.id))]);
  const nativeModels: JsonRecord = {};
  for (const id of nativeIds) {
    const previous = nativeOverrides[id] ?? {};
    if (!record(previous)) throw new Error("Invalid native OpenCode model override.");
    nativeModels[id] = free.has(id) ? previous : { ...previous, disabled: true };
  }
  (config.providers as JsonRecord)[OPENCODE_FREE_PROVIDER_ID] = { ...native, models: nativeModels };
  config.model = selected;
  return restrictOpenCodeProviders(config, OPENCODE_GO_PROVIDER_ID);
}

/** Login into a disposable native store; publish only a verified account/workspace. */
export async function loginOpenCodeConsole(profileId: string, previous?: OpenCodeGoProfileData): Promise<OpenCodeGoProfileData> {
  await mkdir(OPENCODE_LOCKS_DIR(), { recursive: true, mode: 0o700 });
  const release = await acquireProfileLock(openCodeProfileConsoleLock(profileId), "subscription account", 100);
  try {
    // Hold admission through login: a new grant can revoke the old one even
    // before we publish locally, so refuse before opening its browser.
    await assertNoOpenCodeSessions(openCodeProfileV2SessionsDir(profileId));
    await stopConsoleProxy(profileId);
    return await stageOpenCodeConsoleLogin(profileId, previous);
  } finally { await release(); }
}

async function stageOpenCodeConsoleLogin(profileId: string, previous?: OpenCodeGoProfileData): Promise<OpenCodeGoProfileData> {
  const stagedId = createOpenCodeProfileId();
  const stagedEnv = await openCodeConsoleEnvironment(stagedId);
  stagedEnv.OPENCODE_CONFIG_CONTENT = "{}";
  stagedEnv.XDG_CONFIG_HOME = join(openCodeProfileV2RuntimeDir(stagedId), "config");
  stagedEnv.OPENCODE_CONFIG_PROJECT_DISABLE = "1";
  delete stagedEnv.OPENCODE_CONFIG;
  delete stagedEnv.OPENCODE_CONFIG_DIR;
  const shimDir = createOpenShimDir();
  if (shimDir) stagedEnv.PATH = `${shimDir}:${stagedEnv.PATH}`;
  try {
    const child = spawn("opencode", ["auth", "login", "opencode", "--method", "device", "--standalone"], { stdio: "inherit", env: stagedEnv });
    const code = await new Promise<number | null>((resolve, reject) => { child.once("close", resolve); child.once("error", () => reject(new Error("Could not start OpenCode subscription login."))); });
    if (code !== 0) throw new Error("OpenCode subscription login was cancelled or failed; the saved account was not replaced.");
    const credential = (await readOpenCodeConsoleCredentials(openCodeProfileV2DatabaseFile(stagedId))).find((item) => item.active);
    if (!credential) throw new Error("OpenCode did not save a Console subscription credential.");
    const metadata = credential.value.metadata;
    if (previous?.console && (metadata.accountID !== previous.console.accountId || metadata.orgID !== previous.console.orgId)) {
      throw new Error("Login selected a different account or workspace; the saved account was not replaced.");
    }
    await requireSubscription(credential);
    const models = await nativeModels(stagedEnv, credential.id);
    // The native model discovery may have rotated tokens: transfer its latest value.
    const latest = (await readOpenCodeConsoleCredentials(openCodeProfileV2DatabaseFile(stagedId))).find((item) => item.id === credential.id);
    if (!latest) throw new Error("The verified OpenCode credential disappeared.");
    if (latest.value.metadata.accountID !== metadata.accountID || latest.value.metadata.orgID !== metadata.orgID) {
      throw new Error("OpenCode changed the account or workspace during verification; nothing was replaced.");
    }
    const available = await fetchOpenCodeConsoleGoModels(models, latest);
    const preferred = previous?.defaultModel ? normalizeOpenCodeConsoleModel(previous.defaultModel) : null;
    const defaultModel = available.some((item) => `${OPENCODE_GO_PROVIDER_ID}/${item.id}` === preferred) ? preferred! : `${OPENCODE_GO_PROVIDER_ID}/${available[0]!.id}`;
    const profile: OpenCodeGoProfileData = { type: "go", defaultModel, console: {
      credentialId: latest.id, accountId: metadata.accountID, email: metadata.email, orgId: metadata.orgID, orgName: metadata.orgName ?? metadata.orgID,
    } };
    const env = await openCodeConsoleEnvironment(profileId);
    env.OPENCODE_CONFIG_CONTENT = "{}";
    env.XDG_CONFIG_HOME = stagedEnv.XDG_CONFIG_HOME;
    env.OPENCODE_CONFIG_PROJECT_DISABLE = "1";
    delete env.OPENCODE_CONFIG;
    delete env.OPENCODE_CONFIG_DIR;
    {
      if (previous?.console) {
        const current = await getOpenCodeProfileData(profileId);
        if (current.console?.credentialId !== previous.console.credentialId) {
          throw new Error("This account changed while browser login was open; retry refresh.");
        }
        if (current.defaultModel && available.some((item) => `${OPENCODE_GO_PROVIDER_ID}/${item.id}` === normalizeOpenCodeConsoleModel(current.defaultModel!))) {
          profile.defaultModel = normalizeOpenCodeConsoleModel(current.defaultModel);
        }
      }
      await withOpenCodePrivateServer(env, async (baseUrl, password) => {
        const request = (path: string, init?: RequestInit) => fetchOpenCodeApi(fetch, baseUrl, path, password, init);
        const response = await request("/api/credential", { method: "POST", body: JSON.stringify({ id: latest.id, integrationID: "opencode", label: latest.label, value: latest.value, activate: false }) });
        if (!response.ok) throw new Error("Could not save the verified OpenCode subscription credential.");
        try {
          const activated = await request(`/api/credential/${encodeURIComponent(latest.id)}/activate`, { method: "POST" });
          if (activated.status !== 204) throw new Error("Could not activate the verified OpenCode subscription.");
          const stored = (await readOpenCodeConsoleCredentials(openCodeProfileV2DatabaseFile(profileId))).find((item) => item.id === latest.id && item.active);
          if (!stored || stored.value.metadata.accountID !== metadata.accountID || stored.value.metadata.orgID !== metadata.orgID) throw new Error("OpenCode stored an unexpected subscription identity.");
          await saveOpenCodeConsoleProfile(profileId, profile);
        } catch (error) {
          if (previous?.console) await request(`/api/credential/${encodeURIComponent(previous.console.credentialId)}/activate`, { method: "POST" }).catch(() => {});
          throw error;
        }
      });
    }
    return profile;
  } finally {
    cleanupOpenShimDir(shimDir);
    await removeOpenCodeProfile(stagedId);
  }
}

/** Serialize admission; native windows share only leases and the refresh broker. */
export async function prepareOpenCodeConsoleRun(profileId: string, selectedModel?: string): Promise<{ env: NodeJS.ProcessEnv; release: () => Promise<void>; compactionGuard?: OpenCodeCompactionGuard; resolvedModel: string; staleModel?: string }> {
  const env = await openCodeConsoleEnvironment(profileId);
  const releaseAdmission = await acquireProfileLock(openCodeProfileConsoleLock(profileId), "subscription account");
  let releaseLease: (() => Promise<void>) | undefined;
  try {
    const profile = await getOpenCodeProfileData(profileId);
    const credential = await readPinnedConsoleCredential(profileId, profile);
    releaseLease = await acquireConsoleSession(profileId, credential.id);
    const source = env.OPENCODE_CONFIG_CONTENT;
    env.OPENCODE_CONFIG_CONTENT = "{}";
    const models = await nativeModels(env, credential.id);
    const latest = await readPinnedConsoleCredential(profileId, profile);
    await requireSubscription(latest);
    const available = await fetchOpenCodeConsoleGoModels(models, latest);
    const { model: resolvedModel, stale: staleModel } = resolveOpenCodeConsoleRunModel(selectedModel, profile.defaultModel, available);
    const serializedConfig = JSON.stringify(buildOpenCodeConsoleConfig(source, resolvedModel, models, available));
    env.OPENCODE_CONFIG_CONTENT = serializedConfig;
    let compactionGuard: OpenCodeCompactionGuard | undefined;
    await withOpenCodePrivateServer(env, async (baseUrl, password) => {
      const routing = await verifyEffectiveOpenCodeRouting(fetch, baseUrl, password, available.map((item) => `${OPENCODE_GO_PROVIDER_ID}/${item.id}`), OPENCODE_GO_PROVIDER_ID, (entries) => {
        if (!Array.isArray(entries)) throw new Error("Invalid OpenCode effective configuration.");
        for (const entry of entries) {
          if (record(entry) && record(entry.info) && record(entry.info.providers) && record(entry.info.providers[OPENCODE_GO_PROVIDER_ID])) {
            validateConsoleProvider(entry.info.providers[OPENCODE_GO_PROVIDER_ID]);
          }
        }
      });
      // Small-window models get a session-only ~90% compaction buffer in this
      // run's managed config content only; the user's own config is
      // untouched.
      const applied = applyManagedCompactionPolicy(
        serializedConfig,
        routing,
        resolvedModel.slice(OPENCODE_GO_PROVIDER_ID.length + 1),
        OPENCODE_GO_PROVIDER_ID,
      );
      env.OPENCODE_CONFIG_CONTENT = applied.configContent;
      compactionGuard = applied.guard;
      const response = await fetchOpenCodeApi(fetch, baseUrl, `/api/provider/${OPENCODE_GO_PROVIDER_ID}`, password);
      const provider = response.ok ? locationData(await response.json()) : null;
      if (!record(provider) || provider.integrationID !== "opencode") throw new Error("OpenCode Console is not using this alias's subscription integration.");
    });
    await installConsoleRefreshPlugin(env, profileId, credential.id);
    const unwatch = watchConsoleProxy(profileId, credential.id);
    return { env, release: async () => { unwatch(); await releaseLease?.(); }, compactionGuard, resolvedModel, staleModel };
  } catch (error) { await releaseLease?.(); throw error; }
  finally { await releaseAdmission(); }
}

export async function fetchOpenCodeConsoleUsage(profileId: string): Promise<UsageFetchResult> {
  try {
    let credential = await readPinnedConsoleCredential(profileId);
    if (credential.value.expires <= Date.now() + 5 * 60_000) {
      const env = await openCodeConsoleEnvironment(profileId);
      env.OPENCODE_CONFIG_CONTENT = "{}";
      const release = await acquireProfileLock(openCodeProfileConsoleLock(profileId), "subscription account");
      let releaseLease: (() => Promise<void>) | undefined;
      try {
        releaseLease = await acquireConsoleSession(profileId, credential.id);
        await nativeModels(env, credential.id); credential = await readPinnedConsoleCredential(profileId);
      }
      finally { await releaseLease?.(); await release(); }
    }
    const response = await consoleGet(credential, "/api/go/status");
    if (response.status === 401 || response.status === 403) return { usage: null, note: "reconnect required" };
    if (!response.ok) return { usage: null, note: "quota unavailable" };
    const status = parseOpenCodeConsoleStatus(await response.json());
    return { usage: status.usage, note: !status.active ? "Go subscription required" : status.usage ? null : "quota unavailable" };
  } catch (error) { return { usage: null, note: error instanceof ConsoleReconnectError ? "reconnect required"
    : error instanceof Error && error.message.includes("refresh proxy") ? "local refresh proxy unavailable; retry list" : "quota unavailable" }; }
}
