import { randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readJson, writeJsonSecure } from "../../lib/fs";
import { claudeProfileDir } from "../../lib/paths";

export const NATIVE_AGY_TOKEN_FILE = "antigravity-oauth-token";

export async function prepareNativeAntigravity(
  profileName: string,
  directory = join(claudeProfileDir(profileName), "agy-native"),
) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await chmod(directory, 0o700);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // --gemini_dir alone still shares agy's OS keychain login on macOS.
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
  };
  for (const key of Object.keys(env)) {
    if (key.startsWith("AGY_LLM_GATEWAY_")) delete env[key];
  }
  delete env.AGY_ADC_AUTH;
  return {
    args: ["--gemini_dir", directory, "--app_data_dir", "antigravity-cli"],
    env,
    tokenFile: join(directory, "antigravity-cli", NATIVE_AGY_TOKEN_FILE),
  };
}

/**
 * The Google account a native agy token file was issued to: `id_token_email`
 * in agy's stored token JSON (the StoredToken field name in the agy binary).
 * Null when the file is missing or names no account. Only this field is
 * returned; the token itself never leaves this function.
 */
export async function readNativeAntigravityAccount(tokenFile: string): Promise<string | null> {
  try {
    const email = (JSON.parse(await readFile(tokenFile, "utf8")) as Record<string, unknown>).id_token_email;
    return typeof email === "string" && email.trim() ? email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Atomically replace the live native token with a staged one (same filesystem). */
export async function commitNativeAntigravityToken(stagedTokenFile: string, liveTokenFile: string): Promise<void> {
  await mkdir(dirname(liveTokenFile), { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await chmod(stagedTokenFile, 0o600);
  await rename(stagedTokenFile, liveTokenFile);
}

// A `<alias> --run` agy session records its launcher's PID here for as long
// as agy runs, so removing the account (which deletes agy's --gemini_dir and
// token under it) can refuse instead of pulling them out from under it.
const nativeSessionsDir = (profileName: string) => join(claudeProfileDir(profileName), "agy-native-sessions");

export async function acquireNativeAntigravityLease(profileName: string): Promise<() => Promise<void>> {
  const directory = nativeSessionsDir(profileName);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const leasePath = join(directory, `${randomUUID()}.json`);
  await writeJsonSecure(leasePath, { pid: process.pid, createdAt: Date.now() });
  return () => rm(leasePath, { force: true });
}

export async function nativeAntigravitySessionRunning(profileName: string): Promise<boolean> {
  const directory = nativeSessionsDir(profileName);
  const entries = await readdir(directory).catch(() => [] as string[]);
  let active = false;
  for (const name of entries.filter((entry) => entry.endsWith(".json"))) {
    const lease = await readJson<{ pid?: number } | null>(join(directory, name), null);
    if (lease?.pid && isPidAlive(lease.pid)) {
      active = true;
      continue;
    }
    // A crashed launcher cannot release its lease; drop it once its PID is gone.
    await rm(join(directory, name), { force: true });
  }
  return active;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
