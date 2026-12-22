import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readlink,
  rm,
  symlink,
  unlink,
} from "fs/promises";
import { join } from "path";
import {
  CLAUDE_DIR,
  CLAUDE_JSON,
  CLAUDE_PROFILES_DIR,
  CLAUDE_STATE_FILE,
  CREDENTIALS_FILE,
  claudeProfileDir,
  claudeProfileConfigDir,
  claudeProfileConfigJson,
  claudeProfileSecureStorageDir,
  claudeProfileCredentials,
  claudeProfileDataFile,
  claudeProfileAccountFile,
} from "../../lib/paths";
import {
  readCredentials,
  writeCredentials,
  copyCredentials,
  deleteCredentials,
  readIsolatedCredentials,
  writeIsolatedCredentials,
  deleteIsolatedCredentials,
} from "./credentials";
import { readOAuthAccount, writeOAuthAccount } from "./account";
import type { StagedClaudeLogin } from "./login";
import { fileExists, readJson, writeJson, withJsonLock } from "../../lib/fs";
import {
  applyApiConfig,
  apiProfileExtraEnv,
  applyOAuthConfig,
  applyLocalCLIProxyAPIConfig,
  CLAUDE_DEFAULT_OPUS_MODEL,
  clearApiConfig,
  getApiConfig,
  getConfiguredDefaultOpusModel,
  getConfiguredModel,
  normalizeCustomEnv,
} from "./settings";
import {
  ensureManagedCLIProxyAPI,
  getLocalCLIProxyAPISettings,
  purgeManagedCLIProxyAPI,
  replaceManagedCLIProxyAPIBinary,
  findCLIProxyAPIBinary,
} from "../cliproxyapi/managed";
import { nativeAntigravitySessionRunning } from "../cliproxyapi/native-antigravity";
import { assertCLIProxyAPICompatibility } from "../cliproxyapi/version";
import { maskKey } from "../../lib/ui";
import type {
  ProfileState,
  ProfileInfo,
  ProfileData,
  OAuthAccount,
  ClaudeApiProfileConfig,
  ClaudeOAuthProfileConfig,
  ApiKeyProfileData,
  CredentialsFile,
  CustomEnv,
  LocalCLIProxyAPIProfileData,
} from "../../types";

const PROFILE_CONFIG_LINK_EXCLUDES = new Set([
  "settings.json",
  ".credentials.json",
  ".claude.json",
  "backups",
]);

export interface IsolatedOAuthRunContext {
  secureStorageDir: string;
  configDir: string;
}

export interface IsolatedLocalCLIProxyAPIRunContext {
  secureStorageDir: string;
  configDir: string;
}

export interface ClaudeProfileConfigPatch {
  fields?: Record<string, string>;
  env?: CustomEnv;
}

export interface OAuthCredentialStores {
  snapshot: CredentialsFile | null;
  isolated: CredentialsFile | null;
  global: CredentialsFile | null;
}

async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

async function ensurePrivateDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  try {
    await chmod(path, 0o700);
  } catch {
    // Windows ACLs are the applicable protection there.
  }
}

export async function readState(): Promise<ProfileState> {
  return readJson<ProfileState>(CLAUDE_STATE_FILE(), { active: null }, true);
}

async function writeState(state: ProfileState): Promise<void> {
  await ensureDir(CLAUDE_PROFILES_DIR());
  await writeJson(CLAUDE_STATE_FILE(), state);
}

async function readProfileData(name: string): Promise<ProfileData> {
  return readJson<ProfileData>(claudeProfileDataFile(name), { type: "oauth" }, true);
}

async function writeProfileData(
  name: string,
  data: ProfileData,
): Promise<void> {
  await writeJson(claudeProfileDataFile(name), data);
}

export async function listProfiles(): Promise<ProfileInfo[]> {
  await ensureDir(CLAUDE_PROFILES_DIR());
  const state = await readState();
  const entries = await readdir(CLAUDE_PROFILES_DIR(), { withFileTypes: true });
  const profiles: ProfileInfo[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const data = await readProfileData(entry.name);
    let label: string | null = null;

    if (data.type === "api-key" && (data.apiKey || data.authToken)) {
      label = maskKey(data.apiKey || data.authToken || "");
    } else if (data.type === "local-cliproxyapi") {
      label = "local provider proxy";
    } else {
      const creds = await readCredentials(
        claudeProfileCredentials(entry.name),
      );
      label = creds?.claudeAiOauth?.subscriptionType ?? null;
    }

    profiles.push({
      name: entry.name,
      type: data.type,
      label,
      isActive: state.active === entry.name,
    });
  }

  return profiles.sort((a, b) => a.name.localeCompare(b.name));
}

export async function profileExists(name: string): Promise<boolean> {
  return fileExists(claudeProfileDataFile(name));
}

export async function getProfileData(name: string): Promise<ProfileData> {
  return readProfileData(name);
}

export async function updateProfileDefaultModel(
  name: string,
  model: string,
): Promise<ProfileData> {
  return withJsonLock(claudeProfileDataFile(name), async () => {
    if (!(await profileExists(name))) {
      throw new Error(`Profile "${name}" does not exist`);
    }

    const currentData = await readProfileData(name);
    const normalizedModel = normalizeOptionalValue(model);
    if (!normalizedModel) {
      throw new Error("Default model cannot be empty");
    }

    const nextData: ProfileData =
      currentData.type === "api-key"
        ? normalizeApiKeyProfileData({
            ...currentData,
            model: normalizedModel,
          })
        : currentData.type === "local-cliproxyapi"
          ? { ...currentData, defaultModel: normalizedModel }
          : normalizeOAuthProfileData({ defaultModel: normalizedModel });

    await writeProfileData(name, nextData);

    const state = await readState();
    if (state.active === name) {
      await activateProfile(name, nextData);
    }

    return nextData;
  });
}

// Apply a partial edit from the web UI. Only fields the profile's own type
// owns are read out of the patch, so a stray key can never turn an OAuth
// profile into an API-key one. Re-activates when this profile is the active
// account, exactly like updateProfileDefaultModel does.
export async function updateClaudeProfileConfig(
  name: string,
  patch: ClaudeProfileConfigPatch,
): Promise<{ data: ProfileData; reapplied: boolean }> {
  if (!(await profileExists(name))) {
    throw new Error(`Profile "${name}" does not exist`);
  }

  return withJsonLock(claudeProfileDataFile(name), async () => {
    const current = await readProfileData(name);
    const fields = patch.fields ?? {};
    const pick = (key: string, fallback: string | undefined): string | undefined =>
      key in fields ? fields[key] : fallback;
    const env = patch.env === undefined ? current.env : patch.env;

    let next: ProfileData;
    if (current.type === "api-key") {
      next = normalizeApiKeyProfileData({
        apiKey: pick("apiKey", current.apiKey) ?? "",
        baseUrl: pick("baseUrl", current.baseUrl),
        authToken: pick("authToken", current.authToken),
        model: pick("model", current.model),
        defaultFableModel: pick("defaultFableModel", current.defaultFableModel),
        defaultSonnetModel: pick("defaultSonnetModel", current.defaultSonnetModel),
        defaultOpusModel: pick("defaultOpusModel", current.defaultOpusModel),
        defaultHaikuModel: pick("defaultHaikuModel", current.defaultHaikuModel),
        subagentModel: pick("subagentModel", current.subagentModel),
        env,
      });
      if (!next.apiKey && !next.authToken) {
        throw new Error("API key or auth token cannot be empty");
      }
    } else if (current.type === "local-cliproxyapi") {
      const defaultModel = normalizeOptionalValue(
        pick("defaultModel", current.defaultModel),
      );
      if (!defaultModel) {
        throw new Error("Default model cannot be empty");
      }
      // Drop the existing env before merging: spreading an empty result cannot
      // remove a key that is already on `current`, so clearing every row in the
      // UI would silently keep the old values.
      const { env: _previousEnv, ...rest } = current;
      next = { ...rest, defaultModel, ...withCustomEnv(env) };
    } else {
      next = normalizeOAuthProfileData({
        defaultModel: pick("defaultModel", current.defaultModel),
        env,
      });
    }

    await writeProfileData(name, next);

    const state = await readState();
    const reapplied = state.active === name;
    if (reapplied) {
      await activateProfile(name, next);
    }

    return { data: next, reapplied };
  });
}

export async function addOAuthProfile(
  name: string,
  fromCredentials: string = CREDENTIALS_FILE(),
  config: ClaudeOAuthProfileConfig = {},
): Promise<void> {
  const data = normalizeOAuthProfileData(config);
  await ensureDir(claudeProfileDir(name));
  await copyCredentials(fromCredentials, claudeProfileCredentials(name));
  await writeProfileData(name, data);

  const account = await readOAuthAccount();
  if (account) {
    await writeJson(claudeProfileAccountFile(name), account);
  }

  await activateProfile(name, data);
  await writeState({ active: name });
}

// Create and activate (the global default switches to it). Account
// creation uses saveApiKeyProfile instead; this is `use`-like.
export async function addApiKeyProfile(
  name: string,
  config: ClaudeApiProfileConfig,
): Promise<void> {
  await saveApiKeyProfile(name, config);
  await switchProfile(name);
}

// Saves the profile only: `claudex-switch <alias>` (use) makes it the default.
// Activating on add would delete the global OAuth login that plain `claude`
// sessions are using (AGENTS.md, rule 5).
export async function saveApiKeyProfile(
  name: string,
  config: ClaudeApiProfileConfig,
): Promise<void> {
  await ensureDir(claudeProfileDir(name));
  await writeProfileData(name, normalizeApiKeyProfileData(config));
}

// A new OAuth alias from a login made in its own throw-away store
// (runStagedClaudeLogin). Saves it only; the global login and default
// account are untouched until `use`.
export async function saveOAuthLogin(
  name: string,
  login: StagedClaudeLogin,
  config: ClaudeOAuthProfileConfig = {},
): Promise<void> {
  await ensureDir(claudeProfileDir(name));
  await writeCredentials(login.creds, claudeProfileCredentials(name));
  await writeProfileData(name, normalizeOAuthProfileData(config));
  if (login.account) {
    await writeJson(claudeProfileAccountFile(name), login.account);
  }
}

// Replace an alias's grant with a fresh login of the same account (refresh).
// Every copy of this alias's credentials gets the new grant: its snapshot,
// its `--run` store (a running session of it picks the new grant up on its
// next re-read instead of keeping a revoked or expired one), and the global
// store when that already holds this account. No other alias's store and
// no default-account pointer is written.
export async function commitRefreshedOAuthLogin(
  name: string,
  login: StagedClaudeLogin,
): Promise<void> {
  const saved = await readJson<OAuthAccount | null>(
    claudeProfileAccountFile(name),
    null,
  );
  const globalIsThisAccount = Boolean(
    saved && sameOAuthSession(saved, await readOAuthAccount()),
  );
  const dir = claudeProfileDir(name);
  await ensureDir(dir);
  await writeCredentials(login.creds, claudeProfileCredentials(name));
  await writeIsolatedCredentials(login.creds, dir);
  if (login.account) {
    await writeJson(claudeProfileAccountFile(name), login.account);
  }
  if (globalIsThisAccount) {
    await writeCredentials(login.creds, CREDENTIALS_FILE());
    if (login.account) await writeOAuthAccount(login.account);
  }
}

export async function addLocalCLIProxyAPIProfile(
  name: string,
  config: LocalCLIProxyAPIProfileData,
): Promise<void> {
  await ensureManagedCLIProxyAPI({
    profileId: config.profileId,
    binaryPath: config.binaryPath,
  });
  await saveLocalCLIProxyAPIProfile(name, config);
}

// Profiles behind `<alias> --run --cliproxy claudecode` are reached through a
// link, not an alias, and must never become the globally active account.
export async function saveLocalCLIProxyAPIProfile(
  name: string,
  config: LocalCLIProxyAPIProfileData,
): Promise<void> {
  await ensureDir(claudeProfileDir(name));
  await writeProfileData(name, config);
}

export async function updateLocalCLIProxyAPIProfileIdentity(
  name: string,
  authIdentity: string,
): Promise<void> {
  const current = await readProfileData(name);
  if (current.type !== "local-cliproxyapi") {
    throw new Error(`Profile "${name}" is not a local provider proxy profile`);
  }
  await writeProfileData(name, { ...current, authIdentity });
}

export async function replaceLocalCLIProxyAPIBinary(
  name: string,
  binaryPath: string,
): Promise<LocalCLIProxyAPIProfileData> {
  const current = await readProfileData(name);
  if (current.type !== "local-cliproxyapi") {
    throw new Error(`Profile "${name}" is not a local provider proxy profile`);
  }
  const resolved = findCLIProxyAPIBinary(binaryPath);
  if (!resolved) throw new Error("The replacement CLIProxyAPI executable is unavailable.");
  assertCLIProxyAPICompatibility(resolved, current.upstream);
  const next = { ...current, binaryPath: resolved };
  await replaceManagedCLIProxyAPIBinary(current, resolved, () => writeProfileData(name, next));
  return next;
}

export async function switchProfile(name: string): Promise<ProfileData> {
  if (!(await profileExists(name))) {
    throw new Error(`Profile "${name}" does not exist`);
  }

  const targetData = await readProfileData(name);
  const state = await readState();
  if (state.active === name && (await isProfileApplied(name, targetData))) {
    // Applied, but the global copy may be one a `--run` session or `list`
    // has since rotated out; bring the freshest copy in (never an older one).
    if (targetData.type === "oauth") await restoreOAuthCredentials(name);
    return targetData;
  }

  // Save the global copy (possibly rotated since) back into the alias that
  // owns it before replacing it: the default pointer if it matches, else the
  // alias whose account the global login is (e.g. one saved by `add` import,
  // which does not move the pointer).
  let folded = false;
  if (state.active && state.active !== name && (await profileExists(state.active))) {
    const oldData = await readProfileData(state.active);
    if (oldData.type === "oauth") {
      folded = await snapshotCurrentOAuthProfileIfLiveMatches(state.active);
    }
  }
  if (!folded) {
    const owner = await findOAuthProfileForLiveSession();
    if (owner && owner !== name) await snapshotCurrentOAuthProfile(owner);
  }

  await activateProfile(name, targetData);
  await writeState({ active: name });
  return targetData;
}

async function snapshotCurrentOAuthProfile(name: string): Promise<void> {
  // Never let the global copy overwrite a newer snapshot (e.g. one a `--run`
  // exit or `list` already advanced): its refresh token may be rotated out.
  const currentCreds = await readCredentials(CREDENTIALS_FILE());
  const snapshot = await readCredentials(claudeProfileCredentials(name));
  if (currentCreds && oauthExpiresAt(currentCreds) >= oauthExpiresAt(snapshot)) {
    await ensureDir(claudeProfileDir(name));
    await writeCredentials(currentCreds, claudeProfileCredentials(name));
  }

  const currentAccount = await readOAuthAccount();
  if (currentAccount) {
    await writeJson(claudeProfileAccountFile(name), currentAccount);
  }
}

async function snapshotCurrentOAuthProfileIfLiveMatches(
  name: string,
): Promise<boolean> {
  const savedAccount = await readJson<OAuthAccount | null>(
    claudeProfileAccountFile(name),
    null,
  );

  if (savedAccount) {
    const liveAccount = await readOAuthAccount();
    if (!sameOAuthSession(savedAccount, liveAccount)) {
      return false;
    }
  }

  await snapshotCurrentOAuthProfile(name);
  return true;
}

async function activateProfile(
  name: string,
  targetData: ProfileData,
): Promise<void> {
  if (targetData.type === "local-cliproxyapi") {
    const runtime = await ensureManagedCLIProxyAPI(targetData);
    const config = await getLocalCLIProxyAPISettings(targetData, runtime);
    await deleteCredentials(CREDENTIALS_FILE());
    await writeOAuthAccount(null);
    await applyLocalCLIProxyAPIConfig(config, targetData.env);
    return;
  }
  if (targetData.type === "api-key") {
    await deleteCredentials(CREDENTIALS_FILE());
    await writeOAuthAccount(null);
    await applyApiConfig(targetData);
    return;
  }

  await applyOAuthConfig(targetData.defaultModel, targetData.env);
  await restoreOAuthCredentials(name);
}

async function restoreOAuthCredentials(name: string): Promise<void> {
  const savedAccount = await readJson<OAuthAccount | null>(
    claudeProfileAccountFile(name),
    null,
  );
  const liveAccount = await readOAuthAccount();
  const liveIsThisAccount = Boolean(
    savedAccount && sameOAuthSession(savedAccount, liveAccount),
  );

  // Every refresh rotates the refresh token and kills the previous one, so of
  // the copies this account has (snapshot, its `--run` store, and the global
  // store when that already holds this account) only the most recently
  // refreshed one is safe to use. Put that one in the global store and the
  // snapshot; never replace a copy with an older one.
  const stores = await readOAuthCredentialStores(name, liveIsThisAccount);
  const freshest = freshestOAuthCredentials(stores);
  if (!freshest) {
    throw new Error(
      `No credentials found at ${claudeProfileCredentials(name)}`,
    );
  }
  if (oauthExpiresAt(freshest) > oauthExpiresAt(stores.snapshot)) {
    await ensureDir(claudeProfileDir(name));
    await writeCredentials(freshest, claudeProfileCredentials(name));
  }
  if (liveIsThisAccount && liveAccount) {
    await writeJson(claudeProfileAccountFile(name), liveAccount);
  }
  if (stores.global && oauthExpiresAt(stores.global) >= oauthExpiresAt(freshest)) {
    return;
  }
  await writeCredentials(freshest, CREDENTIALS_FILE());
  if (!liveIsThisAccount) await writeOAuthAccount(savedAccount);
}

function oauthExpiresAt(creds: CredentialsFile | null): number {
  return creds?.claudeAiOauth?.expiresAt ?? 0;
}

function pickFresherCredentials(
  a: CredentialsFile | null,
  b: CredentialsFile | null,
): CredentialsFile | null {
  if (!a) return b;
  if (!b) return a;
  return oauthExpiresAt(b) > oauthExpiresAt(a) ? b : a;
}

// Rotated refresh tokens mean an older copy of the same account's credentials
// may already be dead. Prefer whichever matching store was refreshed last
// (expiresAt is bumped on every refresh).
export async function readOAuthCredentialStores(
  name: string,
  includeMatchingGlobal: boolean,
): Promise<OAuthCredentialStores> {
  const snapshot = await readCredentials(claudeProfileCredentials(name));
  const isolated = await readIsolatedCredentials(claudeProfileDir(name));
  let global: CredentialsFile | null = null;

  if (includeMatchingGlobal) {
    const savedAccount = await readJson<OAuthAccount | null>(
      claudeProfileAccountFile(name),
      null,
    );
    if (savedAccount && sameOAuthSession(savedAccount, await readOAuthAccount())) {
      global = await readCredentials(CREDENTIALS_FILE());
    }
  }

  return { snapshot, isolated, global };
}

export function freshestOAuthCredentials(
  stores: OAuthCredentialStores,
): CredentialsFile | null {
  return pickFresherCredentials(
    pickFresherCredentials(stores.snapshot, stores.isolated),
    stores.global,
  );
}

export async function readFreshestOAuthCredentials(
  name: string,
  includeMatchingGlobal: boolean,
): Promise<CredentialsFile | null> {
  return freshestOAuthCredentials(
    await readOAuthCredentialStores(name, includeMatchingGlobal),
  );
}

// Seed the profile's isolated live credential store for a `--run` session
// launched with CLAUDE_SECURESTORAGE_CONFIG_DIR pointing at the profile dir.
// Also prepare a per-profile CLAUDE_CONFIG_DIR whose .claude.json contains the
// target account metadata, so /status reads the same account that OAuth tokens
// actually use. Once the session is running, Claude Code reads and refreshes
// tokens directly in the per-profile store, so global account switches can no
// longer flip the session's account.
export async function prepareIsolatedOAuthRun(
  name: string,
): Promise<IsolatedOAuthRunContext> {
  if (!(await profileExists(name))) {
    throw new Error(`Profile "${name}" does not exist`);
  }

  const dir = claudeProfileDir(name);
  const configDir = claudeProfileConfigDir(name);
  const state = await readState();
  const stores = await readOAuthCredentialStores(name, state.active === name);
  const { snapshot, isolated } = stores;
  const freshest = freshestOAuthCredentials(stores);

  if (!freshest) {
    throw new Error(
      `No credentials stored for Claude profile "${name}". Switch to it and log in first.`,
    );
  }

  await ensureDir(dir);
  if (oauthExpiresAt(freshest) > oauthExpiresAt(isolated) || !isolated) {
    await writeIsolatedCredentials(freshest, dir);
  }
  if (oauthExpiresAt(freshest) > oauthExpiresAt(snapshot)) {
    await writeCredentials(freshest, claudeProfileCredentials(name));
  }

  await prepareIsolatedOAuthConfig(name);

  return { secureStorageDir: dir, configDir };
}

// Local CLIProxyAPI sessions share the user's skills/agents/hooks and keep a
// private user settings file, like OAuth sessions, but never point
// Claude at the real global credential store. That keeps normal customization
// and project discovery available without allowing an inherited OAuth login to
// win over the generated loopback API credentials.
export async function prepareIsolatedLocalCLIProxyAPIRun(
  name: string,
): Promise<IsolatedLocalCLIProxyAPIRunContext> {
  if (!(await profileExists(name))) {
    throw new Error(`Profile "${name}" does not exist`);
  }
  const data = await readProfileData(name);
  if (data.type !== "local-cliproxyapi") {
    throw new Error(`Profile "${name}" is not a local provider proxy profile`);
  }

  const configDir = claudeProfileConfigDir(name);
  const secureStorageDir = claudeProfileSecureStorageDir(name);
  await ensureDir(configDir);
  await ensurePrivateDir(secureStorageDir);
  await linkSharedClaudeConfigEntries(configDir);
  await preparePrivateClaudeUserSettings(configDir, { stripApiKeyHelper: true });
  await writeIsolatedLocalClaudeJson(name);
  return { secureStorageDir, configDir };
}

async function prepareIsolatedOAuthConfig(name: string): Promise<void> {
  const configDir = claudeProfileConfigDir(name);
  await ensureDir(configDir);
  await linkSharedClaudeConfigEntries(configDir);
  await preparePrivateClaudeUserSettings(configDir);
  await writeIsolatedClaudeJson(name);
}

export async function prepareIsolatedApiRun(name: string): Promise<string> {
  const configDir = claudeProfileConfigDir(name);
  const profile = await readProfileData(name);
  await ensureDir(configDir);
  await linkSharedClaudeConfigEntries(configDir);
  await preparePrivateClaudeUserSettings(configDir, { stripApiKeyHelper: true });
  await writeIsolatedLocalClaudeJson(
    name,
    profile.type === "api-key" ? profile.apiKey : undefined,
  );
  return configDir;
}

async function preparePrivateClaudeUserSettings(
  configDir: string,
  options: { stripApiKeyHelper?: boolean } = {},
): Promise<void> {
  const destination = join(configDir, "settings.json");
  try {
    const stat = await lstat(destination);
    if (stat.isSymbolicLink()) await unlink(destination);
  } catch {
    // A first run has no user settings yet.
  }
  // Refresh hooks and permission rules on every launch. Session writes stay
  // private until the next launch replaces them from the shared source.
  const settings = await readJson<Record<string, unknown>>(join(CLAUDE_DIR(), "settings.json"), {});
  // API-key and local-proxy sessions authenticate only with their own private
  // credential. A global apiKeyHelper would also run and attach its bearer to
  // the isolated session's requests (verified with Claude Code 2.1.353).
  if (options.stripApiKeyHelper) delete settings.apiKeyHelper;
  await writeJson(destination, settings);
  await chmod(destination, 0o600).catch(() => {});
}

async function linkSharedClaudeConfigEntries(configDir: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(CLAUDE_DIR(), { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (PROFILE_CONFIG_LINK_EXCLUDES.has(entry.name)) continue;

    const source = join(CLAUDE_DIR(), entry.name);
    const destination = join(configDir, entry.name);
    const type = entry.isDirectory()
      ? process.platform === "win32"
        ? "junction"
        : "dir"
      : "file";

    await ensureSymlinkOrCopy(source, destination, type);
  }
}

async function ensureSymlinkOrCopy(
  source: string,
  destination: string,
  type: "file" | "dir" | "junction",
): Promise<void> {
  try {
    const stat = await lstat(destination);
    if (!stat.isSymbolicLink()) return;

    const existing = await readlink(destination);
    if (existing === source) return;
    await unlink(destination);
  } catch {
    // Destination does not exist or cannot be inspected; create it below.
  }

  try {
    await symlink(source, destination, type);
    return;
  } catch {
    // Symlinks can be unavailable on some systems. A file copy is enough for
    // settings.json; directory sharing is best-effort.
  }

  if (type === "file") {
    try {
      await copyFile(source, destination);
    } catch {
      // Best effort only; missing shared config should not block account runs.
    }
  }
}

async function writeIsolatedClaudeJson(name: string): Promise<void> {
  const account = await readJson<OAuthAccount | null>(
    claudeProfileAccountFile(name),
    null,
  );
  const data = await readJson<Record<string, unknown>>(CLAUDE_JSON(), {});

  if (account) {
    data.oauthAccount = account;
  } else {
    delete data.oauthAccount;
  }

  await writeJson(claudeProfileConfigJson(name), data);
}

// Interactive Claude Code (2.1.353) asks "Do you want to use this API key?"
// for an ANTHROPIC_API_KEY that is not in its persisted answer list, and the
// default answer rejects it. The list stores only the key's last 20 characters.
// `--bare` skipped that prompt (and hooks, CLAUDE.md, and most tools); without
// it, approve the selected profile's key in its private config, never the
// global one.
function approveIsolatedApiKey(data: Record<string, unknown>, apiKey: string): void {
  const suffix = apiKey.slice(-20);
  if (!suffix) return;
  const current = data.customApiKeyResponses;
  const record =
    current && typeof current === "object" && !Array.isArray(current)
      ? current as Record<string, unknown>
      : {};
  const strings = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : [];
  data.customApiKeyResponses = {
    ...record,
    approved: [
      ...strings(record.approved).filter((entry) => entry !== suffix),
      suffix,
    ],
    rejected: strings(record.rejected).filter((entry) => entry !== suffix),
  };
}

async function writeIsolatedLocalClaudeJson(
  name: string,
  approveApiKey?: string,
): Promise<void> {
  // Preserve non-auth UI/customization metadata that Claude keeps here, but
  // never carry the globally active OAuth account into this API-key session.
  const data = await readJson<Record<string, unknown>>(CLAUDE_JSON(), {});
  delete data.oauthAccount;
  if (approveApiKey) approveIsolatedApiKey(data, approveApiKey);
  await writeJson(claudeProfileConfigJson(name), data);
}

// After an isolated `--run` session ends, fold any tokens it refreshed back
// into the profile snapshot so later global switches restore a live refresh
// token instead of a rotated-out one.
export async function syncIsolatedOAuthSnapshot(name: string): Promise<void> {
  const isolated = await readIsolatedCredentials(claudeProfileDir(name));
  if (!isolated) return;
  const snapshot = await readCredentials(claudeProfileCredentials(name));
  if (oauthExpiresAt(isolated) > oauthExpiresAt(snapshot)) {
    await writeCredentials(isolated, claudeProfileCredentials(name));
  }
  // When the global store holds this same account (it is the default), its
  // copy of the grant was rotated out by this session: hand it the live token
  // so plain `claude` re-reading the global store keeps working.
  const saved = await readJson<OAuthAccount | null>(claudeProfileAccountFile(name), null);
  if (!saved || !sameOAuthSession(saved, await readOAuthAccount())) return;
  const global = await readCredentials(CREDENTIALS_FILE());
  if (global && oauthExpiresAt(isolated) > oauthExpiresAt(global)) {
    await writeCredentials(isolated, CREDENTIALS_FILE());
  }
}

async function isProfileApplied(
  name: string,
  targetData: ProfileData,
): Promise<boolean> {
  if (targetData.type === "local-cliproxyapi") {
    return false;
  }

  if (targetData.type === "api-key") {
    if (!sameApiConfig(targetData, await getApiConfig())) return false;
    if (await readCredentials(CREDENTIALS_FILE())) return false;
    if (await readOAuthAccount()) return false;
    return true;
  }

  if (await getApiConfig()) return false;
  if (
    normalizeOptionalValue(targetData.defaultModel) !==
      normalizeOptionalValue(await getConfiguredModel())
  ) {
    return false;
  }
  if ((await getConfiguredDefaultOpusModel()) !== CLAUDE_DEFAULT_OPUS_MODEL) {
    return false;
  }
  if (!(await readCredentials(CREDENTIALS_FILE()))) return false;

  const savedAccount = await readJson<OAuthAccount | null>(
    claudeProfileAccountFile(name),
    null,
  );
  if (!savedAccount) return true;

  return sameOAuthSession(savedAccount, await readOAuthAccount());
}

function sameOAuthAccount(
  expected: OAuthAccount,
  actual: OAuthAccount | null,
): boolean {
  const expectedId = expected.accountUuid ?? expected.emailAddress ?? null;
  const actualId = actual?.accountUuid ?? actual?.emailAddress ?? null;
  return Boolean(expectedId && actualId && expectedId === actualId);
}

// Whether the live credentials belong to the exact same login *and*
// organization as the target profile. Two profiles can share a login
// (accountUuid/email) but point at different orgs; those must not be treated as
// interchangeable, otherwise we would keep the wrong org's live session and
// overwrite the target profile's snapshot with it.
export function sameOAuthSession(
  expected: OAuthAccount,
  actual: OAuthAccount | null,
): boolean {
  return (
    sameOAuthAccount(expected, actual) &&
    expected.organizationUuid === actual?.organizationUuid
  );
}

// The saved OAuth alias whose account+org the global login belongs to.
export async function findOAuthProfileForLiveSession(): Promise<string | null> {
  const live = await readOAuthAccount();
  if (!live) return null;
  for (const profile of await listProfiles()) {
    if (profile.type !== "oauth") continue;
    const saved = await readJson<OAuthAccount | null>(
      claudeProfileAccountFile(profile.name),
      null,
    );
    if (saved && sameOAuthSession(saved, live)) return profile.name;
  }
  return null;
}

export async function removeProfile(name: string): Promise<void> {
  if (!(await profileExists(name))) {
    throw new Error(`Profile "${name}" does not exist`);
  }

  const state = await readState();
  const data = await readProfileData(name);

  if (data.type === "oauth") {
    await deleteIsolatedCredentials(claudeProfileDir(name));
  }

  if (data.type === "local-cliproxyapi") {
    if (await nativeAntigravitySessionRunning(name)) {
      throw new Error("agy started by claudex-switch --run is still using this account. Exit it before removing the account.");
    }
    // This can refuse when a tracked `--run` session is active. Let that error
    // reach purge unchanged so aliases and managed auth remain intact.
    await purgeManagedCLIProxyAPI({
      profileId: data.profileId,
      binaryPath: data.binaryPath,
    });
  }

  if (
    state.active === name &&
    (data.type === "api-key" || data.type === "local-cliproxyapi")
  ) {
    await clearApiConfig();
  }

  await rm(claudeProfileDir(name), { recursive: true });

  if (state.active === name) {
    await writeState({ active: null });
  }
}

function normalizeOptionalValue(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function normalizeApiKeyProfileData(
  config: ClaudeApiProfileConfig,
): ApiKeyProfileData {
  return {
    type: "api-key",
    apiKey: config.apiKey.trim(),
    ...(normalizeOptionalValue(config.baseUrl)
      ? { baseUrl: normalizeOptionalValue(config.baseUrl) }
      : {}),
    ...(normalizeOptionalValue(config.authToken)
      ? { authToken: normalizeOptionalValue(config.authToken) }
      : {}),
    ...(normalizeOptionalValue(config.model)
      ? { model: normalizeOptionalValue(config.model) }
      : {}),
    ...(normalizeOptionalValue(config.defaultFableModel)
      ? { defaultFableModel: normalizeOptionalValue(config.defaultFableModel) }
      : {}),
    ...(normalizeOptionalValue(config.defaultSonnetModel)
      ? { defaultSonnetModel: normalizeOptionalValue(config.defaultSonnetModel) }
      : {}),
    ...(normalizeOptionalValue(config.defaultOpusModel)
      ? { defaultOpusModel: normalizeOptionalValue(config.defaultOpusModel) }
      : {}),
    ...(normalizeOptionalValue(config.defaultHaikuModel)
      ? { defaultHaikuModel: normalizeOptionalValue(config.defaultHaikuModel) }
      : {}),
    ...(normalizeOptionalValue(config.subagentModel)
      ? { subagentModel: normalizeOptionalValue(config.subagentModel) }
      : {}),
    ...withCustomEnv(config.env),
  };
}

function normalizeOAuthProfileData(
  config: ClaudeOAuthProfileConfig,
): ProfileData {
  const defaultModel = normalizeOptionalValue(config.defaultModel);
  return {
    type: "oauth",
    ...(defaultModel ? { defaultModel } : {}),
    ...withCustomEnv(config.env),
  };
}

// Omit the key entirely when a profile owns no extra env, so profile.json for
// untouched accounts keeps the exact shape it has today.
function withCustomEnv(env: CustomEnv | undefined): { env?: CustomEnv } {
  const normalized = normalizeCustomEnv(env);
  return Object.keys(normalized).length > 0 ? { env: normalized } : {};
}

export function sameCustomEnv(
  expected: CustomEnv | undefined,
  actual: CustomEnv | undefined,
): boolean {
  const a = normalizeCustomEnv(expected);
  const b = normalizeCustomEnv(actual);
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
}

function sameApiConfig(
  expected: ClaudeApiProfileConfig,
  actual: ClaudeApiProfileConfig | null,
): boolean {
  if (!actual) return false;

  return (
    expected.apiKey === actual.apiKey &&
    normalizeOptionalValue(expected.baseUrl) ===
      normalizeOptionalValue(actual.baseUrl) &&
    normalizeOptionalValue(expected.authToken) ===
      normalizeOptionalValue(actual.authToken) &&
    normalizeOptionalValue(expected.model) ===
      normalizeOptionalValue(actual.model) &&
    normalizeOptionalValue(expected.defaultFableModel) ===
      normalizeOptionalValue(actual.defaultFableModel) &&
    normalizeOptionalValue(expected.subagentModel) ===
      normalizeOptionalValue(actual.subagentModel) &&
    normalizeOptionalValue(expected.defaultSonnetModel) ===
      normalizeOptionalValue(actual.defaultSonnetModel) &&
    normalizeOptionalValue(expected.defaultOpusModel) ===
      normalizeOptionalValue(actual.defaultOpusModel) &&
    normalizeOptionalValue(expected.defaultHaikuModel) ===
      normalizeOptionalValue(actual.defaultHaikuModel) &&
    sameCustomEnv(apiProfileExtraEnv(expected), actual.env)
  );
}
