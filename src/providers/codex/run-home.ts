import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readlink,
  rename,
  symlink,
  unlink,
  writeFile,
} from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import { CLAUDEX_DIR, CODEX_DIR, codexRunHome } from "../../lib/paths";
import { fileExists, readJson, withJsonLock, writeJsonSecure } from "../../lib/fs";
import {
  authMatchesAccount,
  isNotOlderAuth,
  normalizeAuthForCodexCli,
  readAccountAuth,
  readActiveAuth,
  saveAccountAuth,
  sameAuthCredentialVersion,
  switchToAccount,
} from "./auth";
import { loadRegistry } from "./registry";
import { renderCodexRunConfig } from "./config";
import type {
  CodexAuthFile,
  CodexRegistry,
  CodexRegistryAccount,
} from "../../types";

// `<alias> --run` for a Codex account that isn't the global default runs with
// CODEX_HOME pointed at a private directory, so the default account in
// ~/.codex stays selected. The default account runs on ~/.codex itself (one
// copy of its login, shared with plain `codex`); `use` refuses to switch the
// default under such a session unless forced (see liveCodexDefaultSessions).
// Only auth.json (and config.toml when the provider routing differs) is
// private; every other entry links back into ~/.codex, so sessions, history,
// skills, hooks and AGENTS.md stay shared.

const AUTH_FILE = "auth.json";
const CONFIG_FILE = "config.toml";
// The app-server daemon keeps its pid and lock files in one of these and its
// socket in the other, and runs with this home's login, so each run home needs
// its own pair; Codex 0.177+ also refuses a symlink at the socket directory
// ("socket directory path exists and is not a directory").
const DAEMON_DIRS = ["app-server-daemon", "app-server-control"];
// `accounts` holds every other account's login snapshot; a run never needs it.
const PRIVATE_ENTRIES = new Set([AUTH_FILE, `${AUTH_FILE}.lock`, CONFIG_FILE, "accounts", ...DAEMON_DIRS]);

/** The default account runs on ~/.codex itself; nothing to isolate. */
export async function isDefaultCodexAccount(
  reg: CodexRegistry,
  account: CodexRegistryAccount,
): Promise<boolean> {
  if (reg.active_account_key !== account.account_key) return false;
  const active = await readActiveAuth();
  if (!active) return false;
  if (account.auth_mode === "chatgpt") {
    return authMatchesAccount(active, account);
  }
  const snapshot = await readAccountAuth(account.account_key);
  return (
    active.auth_mode === "apikey" &&
    Boolean(active.OPENAI_API_KEY) &&
    active.OPENAI_API_KEY === snapshot?.OPENAI_API_KEY
  );
}

export async function prepareCodexRunHome(
  account: CodexRegistryAccount,
): Promise<string> {
  const home = codexRunHome(account.account_key);
  await mkdir(home, { recursive: true, mode: 0o700 });
  await chmod(home, 0o700);
  await mkdir(CODEX_DIR(), { recursive: true });

  // Re-read both stores after waiting for other launchers / explicit login.
  // Plain Codex may have advanced the snapshot since this home last ran;
  // an equal or newer live version must keep its file, including its inode.
  const auth = await withJsonLock(join(home, AUTH_FILE), async () => {
    await syncCodexRunAuth(account);
    const snapshot = await readAccountAuth(account.account_key);
    if (!snapshot) {
      throw new Error(`Auth file not found for account: ${account.account_key}`);
    }
    const live = await readJson<CodexAuthFile | null>(join(home, AUTH_FILE), null);
    if (snapshot.auth_mode === "apikey" || !live || !isNotOlderAuth(live, snapshot)) {
      await writeJsonSecure(join(home, AUTH_FILE), normalizeAuthForCodexCli(snapshot));
    }
    return snapshot;
  });
  await chmod(join(home, AUTH_FILE), 0o600);

  const privateConfig = await renderCodexRunConfig(
    account.auth_mode === "apikey" ? account.api_provider : null,
    auth.auth_mode === "apikey" ? (auth.OPENAI_API_KEY ?? undefined) : undefined,
  );
  const configPath = join(home, CONFIG_FILE);
  await removeEntry(configPath);
  if (privateConfig === null) {
    if (await fileExists(join(CODEX_DIR(), CONFIG_FILE))) {
      await linkEntry(join(CODEX_DIR(), CONFIG_FILE), configPath);
    }
  } else {
    await writeFile(configPath, privateConfig, { mode: 0o600 });
    await chmod(configPath, 0o600);
  }

  for (const dir of DAEMON_DIRS) await ensurePrivateDir(join(home, dir));
  await linkSharedEntries(home);
  return home;
}

// Older releases linked the daemon dirs into ~/.codex; replace that link (only
// the link, never the shared dir behind it) with a private directory.
async function ensurePrivateDir(path: string): Promise<void> {
  try {
    if ((await lstat(path)).isSymbolicLink()) await unlink(path);
  } catch {
    // Missing; created below.
  }
  await mkdir(path, { recursive: true, mode: 0o700 });
}

/** Commit an explicit re-login to this account's existing session store. */
export async function replaceCodexRunAuth(accountKey: string, auth: CodexAuthFile): Promise<void> {
  const file = join(codexRunHome(accountKey), AUTH_FILE);
  if (!await fileExists(file)) return;
  await withJsonLock(file, async () => {
    await writeJsonSecure(file, normalizeAuthForCodexCli(auth));
  });
}

/** Fold tokens a run refreshed back into the account snapshot. */
export async function syncCodexRunAuth(
  account: CodexRegistryAccount,
): Promise<void> {
  if (account.auth_mode !== "chatgpt") return;
  const runAuth = await readJson<CodexAuthFile | null>(
    join(codexRunHome(account.account_key), AUTH_FILE),
    null,
  );
  if (!runAuth || !authMatchesAccount(runAuth, account)) return;
  const snapshot = await readAccountAuth(account.account_key);
  if (snapshot && sameAuthCredentialVersion(runAuth, snapshot)) return;
  if (!isNotOlderAuth(runAuth, snapshot)) return;
  await saveAccountAuth(account.account_key, runAuth);
}

/**
 * Another process (the `list` usage refresh) rotated this account's token on
 * a copy of `original`. A run home still holding `original` belongs to a
 * session whose refresh token is now dead: give it the rotated one, which it
 * picks up when it re-reads auth.json. A run home that has moved on keeps its
 * own (newer) token.
 */
export async function shareRotatedAuthWithRunHome(
  accountKey: string,
  original: CodexAuthFile,
  rotated: CodexAuthFile,
): Promise<void> {
  const file = join(codexRunHome(accountKey), AUTH_FILE);
  const runAuth = await readJson<CodexAuthFile | null>(file, null);
  if (!runAuth || !sameAuthCredentialVersion(runAuth, original)) return;
  await writeJsonSecure(file, normalizeAuthForCodexCli(rotated));
  await chmod(file, 0o600);
}

/** Share anything Codex created only in the run home once the run exits. */
export async function finishCodexRunHome(
  account: CodexRegistryAccount,
): Promise<void> {
  await syncCodexRunAuth(account);
  await handRotatedAuthToDefault(account);
  await linkSharedEntries(codexRunHome(account.account_key));
}

// A private run can outlive the switch that made its account the default
// (`use a` while `a --run` runs). Tokens it rotated since then leave the copy
// in ~/.codex/auth.json rotated out, so hand the newer snapshot over: only
// while the account is still the default, the global copy is the same login,
// and that copy has not moved on itself (plain `codex` refreshing it).
async function handRotatedAuthToDefault(
  account: CodexRegistryAccount,
): Promise<void> {
  if (account.auth_mode !== "chatgpt") return;
  if ((await loadRegistry()).active_account_key !== account.account_key) return;
  const active = await readActiveAuth();
  const snapshot = await readAccountAuth(account.account_key);
  if (!active || !snapshot || !authMatchesAccount(active, account)) return;
  if (sameAuthCredentialVersion(active, snapshot)) return;
  if (isNotOlderAuth(active, snapshot)) return;
  await switchToAccount(account.account_key);
}

/** A `--run` of the default account, which reads ~/.codex/auth.json itself. */
export interface CodexDefaultSession {
  alias: string;
  accountKey: string;
  pid: number;
  startedAt: string;
  cwd: string;
}

const defaultSessionsDir = (): string => join(CLAUDEX_DIR(), "codex-default-sessions");

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

// Held by the launcher for as long as Codex runs on ~/.codex, so `use` can see
// that switching the default would change this session's account.
export async function acquireCodexDefaultSessionLease(
  alias: string,
  accountKey: string,
): Promise<() => Promise<void>> {
  const dir = defaultSessionsDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${process.pid}-${randomUUID()}.json`);
  const lease: CodexDefaultSession = {
    alias,
    accountKey,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    cwd: process.cwd(),
  };
  await writeFile(file, JSON.stringify(lease, null, 2), { mode: 0o600 });
  return async () => {
    await unlink(file).catch(() => {});
  };
}

/** Live default-account sessions; leases of exited launchers are removed. */
export async function liveCodexDefaultSessions(): Promise<CodexDefaultSession[]> {
  const dir = defaultSessionsDir();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const live: CodexDefaultSession[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const lease = await readJson<CodexDefaultSession | null>(join(dir, name), null);
    if (lease && typeof lease.pid === "number" && processAlive(lease.pid)) live.push(lease);
    else await unlink(join(dir, name)).catch(() => {});
  }
  return live;
}

async function linkSharedEntries(home: string): Promise<void> {
  // Codex created these here because ~/.codex lacked them (a first-ever run);
  // move them into ~/.codex so the next default-account session sees them.
  for (const entry of await readdir(home, { withFileTypes: true })) {
    if (PRIVATE_ENTRIES.has(entry.name) || entry.isSymbolicLink()) continue;
    const shared = join(CODEX_DIR(), entry.name);
    if (await exists(shared)) continue;
    try {
      await rename(join(home, entry.name), shared);
    } catch {
      // Leave it private rather than fail the launch.
    }
  }

  for (const entry of await readdir(CODEX_DIR(), { withFileTypes: true })) {
    if (PRIVATE_ENTRIES.has(entry.name)) continue;
    await linkEntry(join(CODEX_DIR(), entry.name), join(home, entry.name));
  }
}

async function linkEntry(source: string, destination: string): Promise<void> {
  try {
    const stat = await lstat(destination);
    if (!stat.isSymbolicLink()) return;
    if ((await readlink(destination)) === source) return;
    await unlink(destination);
  } catch {
    // Missing destination; create it below.
  }
  const sourceStat = await lstat(source);
  const type = sourceStat.isDirectory()
    ? process.platform === "win32"
      ? "junction"
      : "dir"
    : "file";
  try {
    await symlink(source, destination, type);
  } catch {
    // Symlinks can be unavailable; the run still works without shared extras.
  }
}

async function removeEntry(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // Already absent.
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}
