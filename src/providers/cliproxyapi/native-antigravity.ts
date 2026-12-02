import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { claudeProfileDir } from "../../lib/paths";

export const NATIVE_AGY_TOKEN_FILE = "antigravity-oauth-token";

export async function prepareNativeAntigravity(profileName: string) {
  const directory = join(claudeProfileDir(profileName), "agy-native");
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
