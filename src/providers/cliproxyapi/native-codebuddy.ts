import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { cliProxyAPIProfileDir } from "../../lib/paths";
import { info } from "../../lib/ui";
import { updateLocalCLIProxyAPIProfileIdentity } from "../claude/profiles";
import { currentSubscriptionAuth, readSubscriptionAuth } from "../subscription-plugins";
import type { LocalCLIProxyAPIProfileData } from "../../types";
import { runManagedCLIProxyAPILogin } from "./managed";

type WorkBuddyUpstream = "workbuddy" | "workbuddy-ai";

// Variables that choose CodeBuddy's account or the service it talks to. One
// inherited from the shell (or from another alias's session) would send this
// alias's session as somebody else.
const ACCOUNT_ENV = /^(?:CODEBUDDY_(?:AUTH_|API_KEY|BASE_URL$|CUSTOM_HEADERS$|USER_ID$|CREDENTIALS_IN_MEMORY$|(?:COPILOT_)?INTERNET_ENVIRON?MENT$)|ACC_|ENV_PRODUCT_CLI_ACCOUNT_TYPE$)/;

export function isWorkBuddyUpstream(upstream: unknown): upstream is WorkBuddyUpstream {
  return upstream === "workbuddy" || upstream === "workbuddy-ai";
}

/**
 * Environment for the official `codebuddy` CLI on this alias's WorkBuddy login.
 *
 * CodeBuddy keeps its own login in one per-user file (macOS: ~/Library/
 * Application Support/CodeBuddyExtension/Data/Public/auth) that
 * CODEBUDDY_CONFIG_DIR does not move, so two accounts cannot both be signed in
 * there. CODEBUDDY_AUTH_TOKEN outranks that file. The session gets the access
 * token only (valid for about a year), never the refresh token: the alias's
 * own store stays the only place that renews it.
 */
export async function prepareNativeCodeBuddy(
  alias: string,
  profileName: string,
  profile: LocalCLIProxyAPIProfileData,
): Promise<NodeJS.ProcessEnv> {
  const upstream = profile.upstream as WorkBuddyUpstream;
  const directory = cliProxyAPIProfileDir(profile.profileId);
  let auth = await ownLogin(directory, upstream);
  if (!auth) {
    info(`Opening WorkBuddy browser login for ${alias}. Sign in to this alias's account.`);
    const login = await runManagedCLIProxyAPILogin(
      profile, undefined, profile.authIdentity, undefined, { browserOnly: true },
    );
    if (!login.success || !login.identity) {
      throw new Error(login.identityMismatch
        ? "WorkBuddy login completed for a different account; the saved login was left unchanged."
        : "WorkBuddy login failed or was cancelled; the saved login was left unchanged.");
    }
    await updateLocalCLIProxyAPIProfileIdentity(profileName, login.identity);
    auth = await ownLogin(directory, upstream);
  }
  if (!auth) throw new Error(`WorkBuddy has no independent login. Retry claudex-switch refresh ${alias}.`);

  const config = join(directory, "codebuddy-native");
  await mkdir(config, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await chmod(config, 0o700);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !ACCOUNT_ENV.test(key)));
  // The account headers CodeBuddy itself passes along with a token. Without
  // the enterprise ones a team member's requests count as their personal account.
  const headers = [
    auth.uid && `X-User-Id: ${auth.uid}`,
    auth.enterpriseId && `X-Enterprise-Id: ${auth.enterpriseId}`,
    auth.enterpriseId && `X-Tenant-Id: ${auth.enterpriseId}`,
    auth.domain && `X-Domain: ${auth.domain}`,
  ].filter(Boolean);
  return {
    ...env,
    CODEBUDDY_CONFIG_DIR: config,
    CODEBUDDY_AUTH_TOKEN: auth.access,
    // A /login or /logout inside the session must not touch the shared file.
    CODEBUDDY_CREDENTIALS_IN_MEMORY: "1",
    // Unset, CodeBuddy takes the region from the shared file's account.
    CODEBUDDY_INTERNET_ENVIRONMENT: upstream === "workbuddy" ? "internal" : "public",
    ...(headers.length ? { CODEBUDDY_CUSTOM_HEADERS: headers.join("\n") } : {}),
  };
}

/** A usable login that belongs to this alias, not a reference to the desktop app's. */
async function ownLogin(directory: string, upstream: WorkBuddyUpstream) {
  const stored = await readSubscriptionAuth(directory, upstream);
  if (!stored?.access || stored.source === "desktop") return;
  const auth = await currentSubscriptionAuth(directory, upstream);
  if (!auth?.access || (typeof auth.expires === "number" && auth.expires > 0 && auth.expires <= Date.now())) return;
  return auth;
}
