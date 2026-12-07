import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { cliProxyAPIProfileDir } from "../../lib/paths";
import { info } from "../../lib/ui";
import { updateLocalCLIProxyAPIProfileIdentity } from "../claude/profiles";
import { readSubscriptionAuth } from "../subscription-plugins";
import type { LocalCLIProxyAPIProfileData } from "../../types";
import { runManagedCLIProxyAPILogin } from "./managed";

export async function prepareNativeCursor(
  alias: string,
  profileName: string,
  profile: LocalCLIProxyAPIProfileData,
  refresh = false,
): Promise<NodeJS.ProcessEnv> {
  const directory = cliProxyAPIProfileDir(profile.profileId);
  let token = cursorAccessToken(await readSubscriptionAuth(directory, "cursor"));
  if (refresh || !token) {
    info(`Opening Cursor browser login for ${alias}. Sign in to this alias's account.`);
    const login = await runManagedCLIProxyAPILogin(
      profile, undefined, profile.authIdentity, undefined, { browserOnly: true },
    );
    if (!login.success || !login.identity) {
      throw new Error(login.identityMismatch
        ? "Cursor login completed for a different account; the saved login was left unchanged."
        : "Cursor login failed or was cancelled; the saved login was left unchanged.");
    }
    await updateLocalCLIProxyAPIProfileIdentity(profileName, login.identity);
    token = cursorAccessToken(await readSubscriptionAuth(directory, "cursor"));
  }
  if (!token) throw new Error(`Cursor has no independent login. Retry claudex-switch refresh ${alias}.`);

  const config = join(directory, "cursor-native");
  await mkdir(config, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await chmod(config, 0o700);
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:CURSOR|GROK_BUILD)_(?:API_KEY|AUTH_TOKEN|REFRESH_TOKEN|SERVICE_ACCOUNT_KEY)(?:_FILE)?$/.test(key)
      || key === "CURSOR_TOKEN_COMMAND") delete env[key];
  }
  // CURSOR_CONFIG_DIR does not move auth.json or the macOS keychain. Memory
  // storage keeps the supplied token out of both, without changing HOME.
  return { ...env, CURSOR_CONFIG_DIR: config, AGENT_CLI_CREDENTIAL_STORE: "memory", CURSOR_AUTH_TOKEN: token };
}

function cursorAccessToken(auth: Awaited<ReturnType<typeof readSubscriptionAuth>>): string | undefined {
  if (typeof auth?.access !== "string" || !auth.access.trim()
    || auth.refresh === "cursor-agent" || auth.source === "desktop") return;
  let expires = typeof auth.expires === "number" ? auth.expires : undefined;
  if (!expires) {
    try {
      const claims = JSON.parse(Buffer.from(auth.access.split(".")[1] ?? "", "base64url").toString());
      if (typeof claims.exp === "number") expires = claims.exp * 1000;
    } catch {}
  }
  if (expires && expires <= Date.now()) return;
  return auth.access;
}
