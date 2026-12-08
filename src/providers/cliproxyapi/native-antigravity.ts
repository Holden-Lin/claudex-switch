import { chmod, mkdir, readFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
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
