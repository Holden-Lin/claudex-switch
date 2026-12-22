import { chmod, mkdir, readdir } from "fs/promises";
import { dirname } from "path";
import {
  MANAGED_ENV_FILE,
  CLAUDE_PROFILES_DIR,
  SETTINGS_FILE,
  claudeProfileClaudeSettingsFile,
  claudeProfileDir,
  claudeProfileDataFile,
} from "../../lib/paths";
import { readJson, writeJson, writeJsonSecure } from "../../lib/fs";
import { isRelayrouterGLMProfile } from "./relayrouter";
import type {
  ClaudeApiProfileConfig,
  CustomEnv,
  OAuthProfileData,
  ProfileData,
} from "../../types";

type Settings = Record<string, unknown>;
type SettingsEnv = Record<string, string>;

export const CLAUDE_DEFAULT_OPUS_MODEL = "claude-opus-5-6";

export interface LocalCLIProxyAPISettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  fableModel: string;
  sonnetModel: string;
  opusModel: string;
  haikuModel: string;
  // Only the ChatGPT upstream pins subagents to a private max-effort alias;
  // other upstreams let subagents follow the four tier mappings.
  subagentModel: string | null;
}

// A generated loopback key is a gateway bearer token. ANTHROPIC_API_KEY would
// trigger Claude's interactive key-approval prompt (default: reject), leaving
// an isolated session without any accepted credential.
export function localCLIProxyAPIAuthEnv(apiKey: string): SettingsEnv {
  return { ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: apiKey };
}

// Translating upstreams cannot supply Anthropic's server-side safety verdicts.
// Keep Claude's client classifier, and let an explicit profile setting opt in.
// Track the default as extra env so switching away clears it with the profile.
export function localCLIProxyAPIExtraEnv(extraEnv?: CustomEnv): CustomEnv {
  return {
    CLAUDE_CODE_AUTO_MODE_SERVER: "0",
    ...normalizeCustomEnv(extraEnv),
  };
}

// Claude Code gives an unknown ID with [1m] a 1M window but no proactive
// compaction, and ignores the inherited percentage until a window is set.
function isUnknown1MModel(model?: string): boolean {
  return !!model && /\[1m\]$/i.test(model) && !/claude/i.test(model);
}

export function apiProfileExtraEnv(config: ClaudeApiProfileConfig): CustomEnv {
  return {
    ...(isUnknown1MModel(config.model) ? {
      CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500000",
      // A global percentage would multiply the window (50% => 250K).
      CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "",
    } : {}),
    ...(isRelayrouterGLMProfile(config) ? {
      // Z.AI publishes a 1M window; the relay's /v1/models only lists IDs.
      // Keep the raw ID: adding [1m] can change gateway routing.
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: "1000000",
      CLAUDE_CODE_AUTO_COMPACT_WINDOW: "800000",
      CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "",
      ANTHROPIC_SMALL_FAST_MODEL: "glm-5.3-flash",
      CLAUDE_CODE_AUTO_MODE_MODEL: "glm-5.3-flash",
      CLAUDE_CODE_AUTO_MODE_SERVER: "0",
    } : {}),
    ...normalizeCustomEnv(config.env),
    ...(!config.apiKey && config.authToken ? { ANTHROPIC_API_KEY: "" } : {}),
  };
}

export const CLAUDE_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_FABLE_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL_FORCE",
] as const;

// These settings choose a Claude authentication/provider path before the
// generated loopback API key can be used. They are neutralized only for the
// local CLIProxyAPI launch (both process env and its private --settings file),
// rather than changing the user's normal OAuth/API account behavior.
export const CLAUDE_LOCAL_PROXY_NEUTRALIZED_ENV_KEYS = [
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
] as const;

export type ClaudeEnvKey = (typeof CLAUDE_ENV_KEYS)[number];

// Env for `claude auth status|login|logout` run by `add`. `add` reads the
// global credential store (~/.claude / default Keychain item), so the child
// must target it too. Inside a `<alias> --run` session the inherited
// CLAUDE_SECURESTORAGE_CONFIG_DIR / CLAUDE_CONFIG_DIR point at that alias's
// private store: login would overwrite that alias's tokens and `add` would
// then report failure. Injected tokens would also make `auth status` report a
// login the global store doesn't have.
export function globalClaudeAuthEnv(
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const key of [
    ...CLAUDE_ENV_KEYS,
    ...CLAUDE_LOCAL_PROXY_NEUTRALIZED_ENV_KEYS,
    "CLAUDE_SECURESTORAGE_CONFIG_DIR",
    "CLAUDE_CONFIG_DIR",
  ]) {
    delete env[key];
  }
  return env;
}

async function read(): Promise<Settings> {
  return readJson<Settings>(SETTINGS_FILE(), {});
}

async function write(settings: Settings): Promise<void> {
  await mkdir(dirname(SETTINGS_FILE()), { recursive: true });
  await writeJsonSecure(SETTINGS_FILE(), settings);
  try {
    // writeFile's mode only applies at creation. Local proxy activation writes
    // a generated client key here, so also repair legacy permissive files.
    await chmod(SETTINGS_FILE(), 0o600);
  } catch {
    // Windows ACLs remain authoritative where POSIX chmod is unavailable.
  }
}

function normalizeEnv(
  settings: Settings,
): SettingsEnv {
  const env = settings.env;
  if (!env || typeof env !== "object" || Array.isArray(env)) {
    return {};
  }

  const result: SettingsEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return result;
}

function setEnvValue(
  env: SettingsEnv,
  key: ClaudeEnvKey,
  value: string | undefined,
): void {
  if (value) {
    env[key] = value;
    return;
  }

  delete env[key];
}

function normalizeModelValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized || undefined;
}

function setTopLevelModel(
  settings: Settings,
  model: string | undefined,
): void {
  if (model) {
    settings.model = model;
    return;
  }

  delete settings.model;
}

const CUSTOM_ENV_KEY_PATTERN = /^[A-Z_][A-Z0-9_]*$/;

interface ManagedEnvRecord {
  keys: string[];
}

// Which extra keys the previously activated profile wrote. Only these are
// cleared on the next switch, so env entries the user added to settings.json
// by hand survive untouched.
async function readManagedExtraEnvKeys(): Promise<string[]> {
  const record = await readJson<ManagedEnvRecord>(MANAGED_ENV_FILE(), {
    keys: [],
  });
  if (!Array.isArray(record.keys)) return [];
  return record.keys.filter((key): key is string => typeof key === "string");
}

async function writeManagedExtraEnvKeys(keys: string[]): Promise<void> {
  await mkdir(dirname(MANAGED_ENV_FILE()), { recursive: true });
  await writeJson(MANAGED_ENV_FILE(), { keys } satisfies ManagedEnvRecord);
}

export function isReservedClaudeEnvKey(key: string): boolean {
  return (
    (CLAUDE_ENV_KEYS as readonly string[]).includes(key) ||
    (CLAUDE_LOCAL_PROXY_NEUTRALIZED_ENV_KEYS as readonly string[]).includes(key)
  );
}

// A key is only usable as extra env when it looks like a shell variable and
// does not shadow a field the profile already owns through a dedicated slot.
export function isValidCustomEnvKey(key: string): boolean {
  return CUSTOM_ENV_KEY_PATTERN.test(key) && !isReservedClaudeEnvKey(key);
}

export function normalizeCustomEnv(env: CustomEnv | undefined): CustomEnv {
  const result: CustomEnv = {};
  for (const [rawKey, rawValue] of Object.entries(env ?? {})) {
    const key = rawKey.trim();
    if (!isValidCustomEnvKey(key)) continue;
    const value = typeof rawValue === "string" ? rawValue.trim() : "";
    if (!value) continue;
    result[key] = value;
  }
  return result;
}

// Every global apply path goes through this pair. `begin` strips the fixed
// managed keys plus whatever extra keys the previous profile owned; `commit`
// writes this profile's extra env and records the new key set for the next
// switch to clear.
async function beginManagedEnv(settings: Settings): Promise<SettingsEnv> {
  const env = normalizeEnv(settings);
  for (const key of CLAUDE_ENV_KEYS) {
    delete env[key];
  }
  for (const key of await readManagedExtraEnvKeys()) {
    delete env[key];
  }
  return env;
}

async function commitManagedEnv(
  settings: Settings,
  env: SettingsEnv,
  extraEnv: CustomEnv | undefined,
  neutralizedKeys: readonly string[] = [],
): Promise<void> {
  const extra = normalizeCustomEnv(extraEnv);
  for (const [key, value] of Object.entries(extra)) {
    env[key] = value;
  }

  if (Object.keys(env).length === 0) {
    delete settings.env;
  } else {
    settings.env = env;
  }

  await writeManagedExtraEnvKeys([...Object.keys(extra), ...neutralizedKeys]);
  await write(settings);
}

export async function applyApiConfig(
  config: ClaudeApiProfileConfig,
): Promise<void> {
  const settings = await read();
  // A previous local CLIProxyAPI selection may have written Fable/subagent
  // mappings that ordinary API-key profiles do not own. Start from a clean
  // managed-key set so returning to this profile cannot retain proxy routing.
  const env = await beginManagedEnv(settings);

  setEnvValue(env, "ANTHROPIC_API_KEY", config.apiKey);
  setEnvValue(env, "ANTHROPIC_BASE_URL", config.baseUrl);
  setEnvValue(env, "ANTHROPIC_AUTH_TOKEN", config.authToken);
  setEnvValue(env, "ANTHROPIC_MODEL", config.model);
  setEnvValue(
    env,
    "ANTHROPIC_DEFAULT_FABLE_MODEL",
    config.defaultFableModel,
  );
  setEnvValue(
    env,
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    config.defaultSonnetModel,
  );
  setEnvValue(
    env,
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    config.defaultOpusModel || CLAUDE_DEFAULT_OPUS_MODEL,
  );
  setEnvValue(
    env,
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    config.defaultHaikuModel,
  );
  setEnvValue(env, "CLAUDE_CODE_SUBAGENT_MODEL", config.subagentModel);

  setTopLevelModel(settings, config.model);
  const extra = apiProfileExtraEnv(config);
  Object.assign(env, extra);
  await commitManagedEnv(settings, env, extra, Object.keys(extra).filter((key) => extra[key] === ""));
}

export async function applyOAuthConfig(
  model?: string,
  extraEnv?: CustomEnv,
): Promise<void> {
  const settings = await read();
  const env = await beginManagedEnv(settings);

  env.ANTHROPIC_DEFAULT_OPUS_MODEL = CLAUDE_DEFAULT_OPUS_MODEL;
  setTopLevelModel(settings, model);
  await commitManagedEnv(settings, env, extraEnv);
}

// The loopback proxy uses a generated client key, never a Claude OAuth
// snapshot. Apply every mapping for a normal `claude` launch after a global
// switch; applyOAuthConfig clears the same keys when returning to other types.
export async function applyLocalCLIProxyAPIConfig(
  config: LocalCLIProxyAPISettings,
  extraEnv?: CustomEnv,
): Promise<void> {
  const settings = await read();
  const env = await beginManagedEnv(settings);

  Object.assign(env, localCLIProxyAPIAuthEnv(config.apiKey));
  for (const key of CLAUDE_LOCAL_PROXY_NEUTRALIZED_ENV_KEYS) env[key] = "";
  setEnvValue(env, "ANTHROPIC_BASE_URL", config.baseUrl);
  setEnvValue(env, "ANTHROPIC_MODEL", config.model);
  setEnvValue(env, "ANTHROPIC_DEFAULT_FABLE_MODEL", config.fableModel);
  setEnvValue(env, "ANTHROPIC_DEFAULT_SONNET_MODEL", config.sonnetModel);
  setEnvValue(env, "ANTHROPIC_DEFAULT_OPUS_MODEL", config.opusModel);
  setEnvValue(env, "ANTHROPIC_DEFAULT_HAIKU_MODEL", config.haikuModel);
  setEnvValue(env, "CLAUDE_CODE_SUBAGENT_MODEL", config.subagentModel ?? undefined);
  setEnvValue(env, "CLAUDE_CODE_SUBAGENT_MODEL_FORCE", config.subagentModel ? "1" : undefined);

  setTopLevelModel(settings, config.model);
  await commitManagedEnv(settings, env, localCLIProxyAPIExtraEnv(extraEnv), CLAUDE_LOCAL_PROXY_NEUTRALIZED_ENV_KEYS);
}

// Claude Code applies `~/.claude/settings.json` env *over* the environment its
// process was spawned with, so an isolated API-key `--run` cannot rely on child
// env alone: whatever routing the globally active profile left in settings.json
// would silently win and send the session to the wrong provider. Write the
// profile's own routing into a private higher-precedence settings file instead,
// blanking every managed key this profile does not own. Settings files apply
// regardless of `--bare`, and inline `--settings` JSON would expose the key
// in `ps`.
export async function prepareApiProfileClaudeSettings(
  name: string,
  config: ClaudeApiProfileConfig,
  baseUrlOverride?: string,
): Promise<string> {
  const env = await getClaudeRunEnvOverrides();
  for (const key of CLAUDE_LOCAL_PROXY_NEUTRALIZED_ENV_KEYS) {
    env[key] = "";
  }

  env.ANTHROPIC_API_KEY = config.apiKey;
  env.ANTHROPIC_BASE_URL = baseUrlOverride ?? config.baseUrl ?? "";
  env.ANTHROPIC_AUTH_TOKEN = config.authToken ?? "";
  env.ANTHROPIC_MODEL = config.model ?? "";
  env.ANTHROPIC_DEFAULT_FABLE_MODEL = config.defaultFableModel ?? "";
  env.ANTHROPIC_DEFAULT_SONNET_MODEL = config.defaultSonnetModel ?? "";
  env.ANTHROPIC_DEFAULT_OPUS_MODEL =
    config.defaultOpusModel || CLAUDE_DEFAULT_OPUS_MODEL;
  env.ANTHROPIC_DEFAULT_HAIKU_MODEL = config.defaultHaikuModel ?? "";
  env.CLAUDE_CODE_SUBAGENT_MODEL = config.subagentModel ?? "";
  // Keep non-model background/telemetry traffic off the isolated session.
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";

  for (const [key, value] of Object.entries(apiProfileExtraEnv(config))) {
    env[key] = value;
  }

  const settings: Settings = { env, ...(config.model ? { model: config.model } : {}) };

  return writePrivateRunSettings(name, settings);
}

// User-supplied env may contain secrets. Every OAuth run uses a private file
// so preserving user-owned launch preferences never exposes values in argv.
export async function prepareOAuthProfileClaudeSettings(
  name: string,
  profile: OAuthProfileData,
): Promise<string> {
  const env = await getClaudeRunEnvOverrides();
  env.ANTHROPIC_DEFAULT_OPUS_MODEL = CLAUDE_DEFAULT_OPUS_MODEL;
  for (const [key, value] of Object.entries(normalizeCustomEnv(profile.env))) {
    env[key] = value;
  }

  const settings: Settings = { env, ...(profile.defaultModel ? { model: profile.defaultModel } : {}) };

  return writePrivateRunSettings(name, settings);
}

async function writePrivateRunSettings(
  name: string,
  settings: Settings,
): Promise<string> {
  const file = claudeProfileClaudeSettingsFile(name);
  await mkdir(claudeProfileDir(name), { recursive: true });
  await writeJsonSecure(file, settings);
  try {
    await chmod(file, 0o600);
  } catch {
    // Windows ACLs remain authoritative where POSIX chmod is unavailable.
  }
  return file;
}

export async function clearApiConfig(): Promise<void> {
  await applyOAuthConfig();
}

export async function getConfiguredModel(): Promise<string | undefined> {
  const settings = await read();
  return normalizeModelValue(settings.model);
}

export async function getConfiguredDefaultOpusModel(): Promise<string | undefined> {
  const settings = await read();
  return normalizeModelValue(normalizeEnv(settings).ANTHROPIC_DEFAULT_OPUS_MODEL);
}

// Env vars in the global settings.json override a spawned session's process
// env, so an isolated OAuth `--run` must neutralize any Anthropic API config
// the active API-key profile wrote there. `--settings` env entries deep-merge
// over settings.json, and Claude Code treats empty strings as unset.
export async function getClaudeRunEnvOverrides(): Promise<SettingsEnv> {
  const keys = new Set<string>([
    ...CLAUDE_ENV_KEYS,
    ...CLAUDE_LOCAL_PROXY_NEUTRALIZED_ENV_KEYS,
    ...Object.keys(localCLIProxyAPIExtraEnv()),
    ...await readManagedExtraEnvKeys(),
  ]);
  // Another saved account can become global after this session starts. Its
  // extra keys must already be masked, even if it has never been activated.
  const profiles = await readdir(CLAUDE_PROFILES_DIR()).catch(() => [] as string[]);
  for (const name of profiles) {
    const profile = await readJson<ProfileData>(claudeProfileDataFile(name), { type: "oauth" });
    const extra = profile.type === "api-key" ? apiProfileExtraEnv(profile) : normalizeCustomEnv(profile.env);
    for (const key of Object.keys(extra)) keys.add(key);
  }
  const managed = await readManagedExtraEnvKeys();
  const env = normalizeEnv(await read());
  const override = Object.fromEntries([...keys].map((key) => [key,
    isReservedClaudeEnvKey(key) || managed.includes(key)
      ? "" : env[key] ?? process.env[key] ?? "",
  ]));
  return override;
}

export async function getApiConfig(): Promise<ClaudeApiProfileConfig | null> {
  const settings = await read();
  const env = normalizeEnv(settings);
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;

  const topLevelModel = normalizeModelValue(settings.model);
  const envModel = env.ANTHROPIC_MODEL;
  const model = topLevelModel ?? envModel;

  const extraEnv: CustomEnv = {};
  for (const key of await readManagedExtraEnvKeys()) {
    if (env[key]) extraEnv[key] = env[key];
  }

  return {
    apiKey,
    baseUrl: env.ANTHROPIC_BASE_URL,
    authToken: env.ANTHROPIC_AUTH_TOKEN,
    model,
    defaultFableModel: env.ANTHROPIC_DEFAULT_FABLE_MODEL,
    defaultSonnetModel: env.ANTHROPIC_DEFAULT_SONNET_MODEL,
    defaultOpusModel: env.ANTHROPIC_DEFAULT_OPUS_MODEL,
    defaultHaikuModel: env.ANTHROPIC_DEFAULT_HAIKU_MODEL,
    subagentModel: env.CLAUDE_CODE_SUBAGENT_MODEL,
    ...(Object.keys(extraEnv).length > 0 ? { env: extraEnv } : {}),
  };
}
