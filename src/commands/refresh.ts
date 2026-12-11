import { spawn } from "child_process";
import { replaceCodexRunAuth } from "../providers/codex/run-home";
import { randomUUID } from "node:crypto";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import chalk from "chalk";
import { confirm } from "@inquirer/prompts";
import { CLI_PROXY_API_UPSTREAMS } from "../providers/cliproxyapi/upstreams";
import { findAlias, findAliasByTarget, loadAliases, updateAlias } from "../alias/store";
import { cleanupBrowserScript, cleanupOpenShimDir, createOpenShimDir, createPrivateBrowserScript } from "../lib/browser";
import { readJson } from "../lib/fs";
import { blank, error, formatPlan, formatProvider, formatType, hint, info, success } from "../lib/ui";
import { claudeProfileAccountFile, claudeProfileDir } from "../lib/paths";
import { readOAuthAccount } from "../providers/claude/account";
import { readCredentials } from "../providers/claude/credentials";
import { loginMatchesAccount, runStagedClaudeLogin } from "../providers/claude/login";
import {
  getProfileData,
  profileExists,
  commitRefreshedOAuthLogin,
  readState,
  switchProfile,
  updateLocalCLIProxyAPIProfileIdentity,
} from "../providers/claude/profiles";
import { runManagedCLIProxyAPILogin } from "../providers/cliproxyapi/managed";
import {
  commitNativeAntigravityToken,
  prepareNativeAntigravity,
  readNativeAntigravityAccount,
} from "../providers/cliproxyapi/native-antigravity";
import { prepareNativeCursor } from "../providers/cliproxyapi/native-cursor";
import { isSubscriptionUpstream } from "../providers/subscription-plugins";
import {
  decodeIdToken,
  removeAccountAuthFile,
  saveAccountAuth,
  switchToAccount,
} from "../providers/codex/auth";
import { applyCodexApiProvider } from "../providers/codex/config";
import { runIsolatedCodexLogin } from "../providers/codex/login";
import {
  findAccountByKey,
  loadRegistry,
  updateRegistry,
  setActiveAccount,
} from "../providers/codex/registry";
import {
  createOpenCodeGoProfile,
  createOpenCodeProfileId,
  openCodeProfileExists,
  getOpenCodeProfileData,
  readOpenCodeGoApiKey,
  readOpenCodeGoCredential,
  removeOpenCodeProfile,
  saveOpenCodeGoCredential,
} from "../providers/opencode/profiles";
import { runOpenCodeTui } from "../providers/opencode/tui";
import {
  detectOpenCodeVersion,
  isSupportedOpenCodeVersion,
} from "../providers/opencode/version";
import { resolveOpenCodeV2Key } from "./opencode-key";
import { loginOpenCodeConsole } from "../providers/opencode/console";
import type { OAuthAccount } from "../types";

export async function refresh(aliasOrName: string, options: { cliproxy?: boolean } = {}): Promise<void> {
  blank();

  const aliasReg = await loadAliases();
  const entry = findAlias(aliasReg, aliasOrName);

  if (!entry) {
    error(`Alias "${aliasOrName}" not found.`);
    hint(
      `Run ${chalk.cyan("claudex-switch list")} to see your accounts`,
    );
    blank();
    process.exit(1);
  }

  if (options.cliproxy && entry.target.provider !== "claude") {
    throw new Error("--cliproxy claudecode refresh requires a local provider proxy alias.");
  }
  if (entry.target.provider === "claude") {
    await refreshClaude(entry.alias, entry.target.profileName, options.cliproxy);
  } else if (entry.target.provider === "codex") {
    await refreshCodex(entry.alias, entry.target.accountKey);
  } else {
    await refreshOpenCode(entry.alias, entry.target.profileId);
  }
}

// Refreshing replaces only this alias's credential; only `use` changes the
// default account (AGENTS.md, account invariants).
async function refreshOpenCode(alias: string, profileId: string): Promise<void> {
  if (!(await openCodeProfileExists(profileId))) {
    error("OpenCode Go profile no longer exists.");
    hint("The underlying profile may have been purged.");
    blank();
    process.exit(1);
  }
  const openCodeVersion = detectOpenCodeVersion();
  if (!openCodeVersion) {
    error("Could not detect a supported OpenCode version on PATH.");
    hint("Install OpenCode 1.x or 2.x, then retry.");
    blank();
    process.exit(1);
    return;
  }
  if (!isSupportedOpenCodeVersion(openCodeVersion)) {
    error(`OpenCode ${openCodeVersion.raw} is not supported by this version of claudex-switch.`);
    hint("Supported OpenCode major versions are 1.x and 2.x.");
    blank();
    process.exit(1);
    return;
  }

  if ((await getOpenCodeProfileData(profileId)).console && openCodeVersion.major !== 2) {
    error("OpenCode subscription accounts require OpenCode 2.x.");
    process.exit(1);
    return;
  }

  if (openCodeVersion.major === 2) {
    const profile = await getOpenCodeProfileData(profileId);
    if (profile.console) {
      try {
        info(`Sign in again as ${profile.console.email} and authorize ${profile.console.orgName}.`);
        await loginOpenCodeConsole(profileId, profile);
        success(`${chalk.bold(alias)} OpenCode subscription reconnected`);
      } catch (err) {
        error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
      blank();
      return;
    }
    const previousKey = await readOpenCodeGoApiKey(profileId);
    if (!previousKey) {
      error("This profile has no saved OpenCode Go API key to replace.");
      hint("Add the account again with OpenCode V2 before trying to refresh it.");
      blank();
      process.exit(1);
      return;
    }

    info(`Replace the OpenCode Go API key for ${chalk.bold(alias)}.`);
    hint("The key stays in claudex-switch's private profile. OpenCode terminal tools may inherit process environment variables.");
    blank();
    const trimmedKey = await resolveOpenCodeV2Key({
      message: "New OpenCode Go API key",
      previousKey,
    });

    try {
      await saveOpenCodeGoCredential(profileId, { type: "api", key: trimmedKey });
    } catch (err) {
      error(`Could not save the replacement OpenCode Go key: ${err instanceof Error ? err.message : String(err)}`);
      blank();
      process.exit(1);
      return;
    }

    success(`${chalk.bold(alias)} OpenCode Go key replaced`);
    blank();
    return;
  }

  info(`Opening OpenCode TUI for ${chalk.bold(alias)}...`);
  hint("Use /connect → OpenCode Go to replace or repair this account's credential, then exit the TUI.");
  blank();

  // The TUI edits auth.json in place. Run it on a throw-away copy of this
  // profile so a cancelled, crashed or disconnected /connect cannot touch the
  // saved key; commit only a new Go credential, atomically (rule 4).
  const previous = await readOpenCodeGoCredential(profileId);
  const stagedId = createOpenCodeProfileId();
  let exitCode: number;
  let refreshed: Awaited<ReturnType<typeof readOpenCodeGoCredential>>;
  try {
    await createOpenCodeGoProfile(stagedId, previous ?? undefined);
    exitCode = await runOpenCodeTui(stagedId);
    refreshed = await readOpenCodeGoCredential(stagedId);
  } finally {
    await removeOpenCodeProfile(stagedId);
  }
  if (exitCode !== 0 || !refreshed || refreshed.key === previous?.key) {
    error(
      exitCode === 0 && refreshed && refreshed.key === previous?.key
        ? "OpenCode Go setup finished without changing the saved key; the profile was not refreshed."
        : "OpenCode Go login failed, was cancelled, or did not save a new credential; the saved key was kept.",
    );
    blank();
    process.exit(1);
    return;
  }
  try {
    await saveOpenCodeGoCredential(profileId, refreshed);
  } catch (err) {
    error(`Could not save the refreshed OpenCode Go credential: ${err instanceof Error ? err.message : String(err)}`);
    blank();
    process.exit(1);
    return;
  }

  success(`${chalk.bold(alias)} OpenCode Go credential refreshed`);
  blank();
}

async function refreshClaude(
  alias: string,
  profileName: string,
  cliproxy = false,
): Promise<void> {
  if (!(await profileExists(profileName))) {
    error(`Claude profile "${profileName}" no longer exists.`);
    hint("The underlying profile may have been removed.");
    blank();
    process.exit(1);
  }

  const profile = await getProfileData(profileName);
  if (profile.type === "local-cliproxyapi") {
    if (profile.upstream === "antigravity" && !cliproxy) {
      await refreshNativeAntigravity(alias, profileName);
      return;
    }
    if (profile.upstream === "cursor" && !cliproxy) {
      await prepareNativeCursor(alias, profileName, profile, true);
      success(`${chalk.bold(alias)} Cursor login is ready. Run claudex-switch ${alias} --run.`);
      blank();
      return;
    }
    await refreshLocalCLIProxyAPI(alias, profileName, profile);
    return;
  }
  if (cliproxy) throw new Error("--cliproxy claudecode refresh requires a local provider proxy alias.");
  if (profile.type !== "oauth") {
    error("Claude API key accounts do not need refresh.");
    blank();
    process.exit(1);
  }

  const savedAccount = await readJson<OAuthAccount | null>(
    claudeProfileAccountFile(profileName),
    null,
  );

  // Log in in a throw-away store and commit only a verified login of this
  // same account: the global login, the default account, other aliases and
  // a running session's store stay untouched until then, so cancelling or
  // signing in as someone else changes nothing (AGENTS.md).
  info(`Opening Claude login for ${chalk.bold(alias)}...`);
  blank();

  let result;
  try {
    result = await runStagedClaudeLogin();
  } catch (err) {
    blank();
    error(`Failed to start Claude login: ${err instanceof Error ? err.message : String(err)}`);
    blank();
    process.exit(1);
  }
  if (result.exitCode !== 0 || !result.login) {
    blank();
    error(
      result.unidentified
        ? "Claude login finished, but its account could not be read, so it cannot be checked against this alias."
        : "Claude login failed or was cancelled.",
    );
    hint(`${alias} was left unchanged. Retry ${chalk.cyan(`claudex-switch refresh ${alias}`)}.`);
    blank();
    process.exit(1);
  }
  const match = loginMatchesAccount(savedAccount, result.login.account);
  if (match === "different") {
    blank();
    error(
      `Claude login completed for a different account or organization (${formatClaudeIdentity(result.login.account)}).`,
    );
    hint(
      `${alias} was left unchanged. Retry and sign in as ${chalk.cyan(savedAccount?.emailAddress ?? savedAccount?.accountUuid ?? alias)}.`,
    );
    blank();
    process.exit(1);
  }
  if (match === "unknown") {
    // Older aliases have no recorded account; only the user can say whether
    // this login is the same one.
    const confirmed = await confirm({
      message: `${alias} has no recorded account. Save this login (${formatClaudeIdentity(result.login.account)}) as ${alias}?`,
      default: false,
    });
    if (!confirmed) {
      blank();
      hint(`${alias} was left unchanged.`);
      blank();
      process.exit(1);
    }
  }

  await commitRefreshedOAuthLogin(profileName, result.login);

  const label = formatPlan(
    result.login.creds.claudeAiOauth?.subscriptionType ?? null,
  );
  const email = result.login.account?.emailAddress
    ? `  ${chalk.dim(result.login.account.emailAddress)}`
    : "";

  success(
    `Refreshed ${chalk.bold(alias)}  ${formatProvider("claude")}  ${formatType("oauth")}  ${label}${email}`,
  );
  blank();
}

async function refreshNativeAntigravity(alias: string, profileName: string): Promise<void> {
  info(`Opening Antigravity native login for ${chalk.bold(alias)}...`);
  hint(`Sign in with ${alias}'s Google account, then exit agy. The login --run uses is replaced only after that.`);
  hint(`To renew the Claude Code proxy login instead, run claudex-switch refresh ${alias} --cliproxy claudecode.`);
  let outcome;
  try {
    outcome = await stagedNativeAntigravityLogin(alias, profileName);
  } catch (err) {
    outcome = { failed: `Failed to start agy: ${err instanceof Error ? err.message : String(err)}` };
  }
  if ("failed" in outcome) {
    blank();
    error(outcome.failed);
    hint(`${alias} was left unchanged. Retry claudex-switch refresh ${alias}${outcome.expected ? ` and sign in as ${outcome.expected}` : ""}.`);
    blank();
    process.exit(1);
    return;
  }
  const account = outcome.account ? `  ${chalk.dim(outcome.account)}` : "";
  success(`${chalk.bold(alias)} Antigravity native login is ready${account}. Run claudex-switch ${alias} --run.`);
  blank();
}

// Target: the alias's native token file <profile>/agy-native/antigravity-cli/
// antigravity-oauth-token, which `<alias> --run` reads. agy signs in in an
// empty sibling directory instead (same env as --run: forced file storage, no
// gateway/ADC overrides), so a cancelled, empty or wrong-account sign-in never
// touches the saved login, and agy never holds the saved token (a sign-out
// there could revoke it server-side). Only a login of the same Google account
// replaces the token file, by rename; a running `--run` keeps working because
// a new sign-in leaves the earlier grant valid.
async function stagedNativeAntigravityLogin(
  alias: string,
  profileName: string,
): Promise<{ account: string | null } | { failed: string; expected?: string }> {
  const live = await prepareNativeAntigravity(profileName);
  const staging = join(claudeProfileDir(profileName), `.agy-native-login-${randomUUID()}`);
  try {
    const { args, env, tokenFile } = await prepareNativeAntigravity(profileName, staging);
    const exitCode = await runLoginCommand("agy", args, env);
    const staged = await stat(tokenFile).catch(() => null);
    if (exitCode !== 0) return { failed: "Antigravity login failed or was cancelled." };
    if (!staged?.isFile() || staged.size === 0) return { failed: "agy exited without a new sign-in." };
    const account = await readNativeAntigravityAccount(tokenFile);
    const current = await stat(live.tokenFile).catch(() => null);
    if (current?.isFile() && current.size > 0) {
      const expected = await readNativeAntigravityAccount(live.tokenFile);
      if (expected && account && expected !== account) {
        return { failed: `Antigravity login completed for a different Google account (${account}).`, expected };
      }
      if (!expected || !account) {
        const confirmed = await confirm({
          message: `The Google account of this login cannot be compared with ${alias}'s saved login. Save it as ${alias}?`,
          default: false,
        });
        if (!confirmed) return { failed: "The new login was not saved." };
      }
    }
    await commitNativeAntigravityToken(tokenFile, live.tokenFile);
    return { account };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function refreshLocalCLIProxyAPI(
  alias: string,
  profileName: string,
  profile: Extract<Awaited<ReturnType<typeof getProfileData>>, { type: "local-cliproxyapi" }>,
): Promise<void> {
  if (!profile.authIdentity) {
    error("This local provider proxy account has no saved identity fingerprint and cannot be safely refreshed.");
    hint("Remove and add it again to create a new isolated local login.");
    blank();
    process.exit(1);
  }

  const upstream = CLI_PROXY_API_UPSTREAMS[profile.upstream ?? "codex"];
  if (!upstream.loginFlag && !isSubscriptionUpstream(profile.upstream)) {
    error(`${upstream.label} uses the key of its own alias; refresh that alias instead.`);
    blank();
    process.exit(1);
  }
  info(`Opening ${upstream.label} login for ${chalk.bold(alias)}...`);
  blank();

  let login;
  try {
    // The manager logs into a staging auth directory, checks that exactly one
    // valid Codex credential belongs to the same fingerprint, stops only an
    // idle verified daemon, then atomically replaces the active auth dir.
    login = await runManagedCLIProxyAPILogin(
      { profileId: profile.profileId, binaryPath: profile.binaryPath },
      undefined,
      profile.authIdentity,
    );
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    blank();
    process.exit(1);
  }

  if (!login?.success || !login.identity) {
    error(
      login?.identityMismatch
        ? `${upstream.label} login completed for a different account; the existing local account was left unchanged.`
        : `${upstream.label} login failed or was cancelled; the existing local account was left unchanged.`,
    );
    blank();
    process.exit(1);
  }

  await updateLocalCLIProxyAPIProfileIdentity(profileName, login.identity);

  // A non-run `claudex-switch <alias>` applies global settings. If this local
  // profile is active, recreate its stopped proxy and refresh those settings
  // so plain `claude` immediately follows the renewed private runtime.
  if ((await readState()).active === profileName) {
    await switchProfile(profileName);
  }

  success(
    `Refreshed ${chalk.bold(alias)}  ${formatProvider("claude")}  ${formatType("local-cliproxyapi")}`,
  );
  blank();
}

async function refreshCodex(
  alias: string,
  accountKey: string,
): Promise<void> {
  const reg = await loadRegistry();
  const account = findAccountByKey(reg, accountKey);

  if (!account) {
    error("Codex account not found in registry.");
    hint("The account may have been removed by codex-auth.");
    blank();
    process.exit(1);
  }

  if (account.auth_mode === "apikey") {
    error("Codex API key accounts do not need refresh.");
    blank();
    process.exit(1);
  }

  info(`Opening Codex login for ${chalk.bold(alias)}...`);
  blank();

  let loginResult;
  try {
    loginResult = await runIsolatedCodexLogin();
  } catch (err) {
    blank();
    error(
      `Failed to start Codex login: ${err instanceof Error ? err.message : String(err)}`,
    );
    blank();
    process.exit(1);
  }
  if (loginResult.exitCode !== 0) {
    blank();
    error("Codex login failed or was cancelled.");
    blank();
    process.exit(1);
  }

  const auth = loginResult.auth;
  if (!auth || auth.auth_mode !== "chatgpt" || !auth.tokens) {
    blank();
    error("Could not read Codex auth after login.");
    blank();
    process.exit(1);
  }

  const tokenInfo = decodeIdToken(auth.tokens.id_token);
  const email = tokenInfo?.email ?? account.email ?? "unknown";
  const userId = tokenInfo?.chatgpt_user_id ?? "unknown";
  const accountId = tokenInfo?.chatgpt_account_id ?? auth.tokens.account_id ?? "unknown";
  const refreshedKey = `${userId}::${accountId}`;
  // The browser login can outlive a `use` in another terminal. Its original
  // registry must not switch that terminal's newly selected account back.
  const wasActive = (await loadRegistry()).active_account_key === accountKey;
  let oldKey: string | null = null;

  if (refreshedKey !== accountKey) {
    const savedEmail = account.email?.toLowerCase();
    const refreshedEmail = tokenInfo?.email?.toLowerCase();

    if (!savedEmail || !refreshedEmail || savedEmail !== refreshedEmail) {
      blank();
      error(
        `Codex login completed for a different account (${email}).`,
      );
      hint(
        `Retry and sign in as ${chalk.cyan(account.email || alias)}.`,
      );
      blank();
      process.exit(1);
    }

    // The new key may already be another saved account (same login, other
    // organization). Migrating onto it would overwrite that account's
    // snapshot and leave two aliases on one grant (AGENTS.md, rules 1-2).
    const owner =
      findAliasByTarget(await loadAliases(), { provider: "codex", accountKey: refreshedKey })?.alias ??
      (findAccountByKey(reg, refreshedKey) ? (findAccountByKey(reg, refreshedKey)?.alias ?? refreshedKey) : null);
    if (owner) {
      blank();
      error(
        `This login is ${email} in the organization already saved as ${chalk.bold(owner)}; ${alias} was left unchanged.`,
      );
      hint(
        `Retry ${chalk.cyan(`claudex-switch refresh ${alias}`)} and pick ${alias}'s organization, or refresh ${owner} instead.`,
      );
      blank();
      process.exit(1);
    }

    info(
      `Account key changed for ${chalk.bold(email)} (org/team change detected). Migrating...`,
    );

    oldKey = accountKey;
    accountKey = refreshedKey;

    account.account_key = refreshedKey;
    account.chatgpt_user_id = userId;
    account.chatgpt_account_id = accountId;

  }

  await saveAccountAuth(accountKey, auth);
  await replaceCodexRunAuth(accountKey, auth);

  account.email = tokenInfo?.email ?? account.email;
  account.chatgpt_user_id = userId;
  account.chatgpt_account_id = accountId;
  account.plan = tokenInfo?.plan_type ?? account.plan;
  account.auth_mode = "chatgpt";
  if (wasActive) {
    await switchToAccount(accountKey);
    await applyCodexApiProvider(null, undefined, account.default_model);
    setActiveAccount(reg, accountKey);
  }
  await updateRegistry((latest) => {
    const current = findAccountByKey(latest, oldKey ?? accountKey);
    if (!current) throw new Error(`Codex account not found: ${oldKey ?? accountKey}`);
    Object.assign(current, {
      account_key: account.account_key,
      email: account.email,
      chatgpt_user_id: account.chatgpt_user_id,
      chatgpt_account_id: account.chatgpt_account_id,
      plan: account.plan,
      auth_mode: account.auth_mode,
    });
    if (wasActive) setActiveAccount(latest, accountKey);
  });
  if (oldKey) {
    await updateAlias(alias, { provider: "codex", accountKey });
    await removeAccountAuthFile(oldKey);
  }

  success(
    `Refreshed ${chalk.bold(alias)}  ${formatProvider("codex")}  ${formatPlan(account.plan ?? null)}  ${chalk.dim(account.email || "")}`,
  );
  blank();
}

function formatClaudeIdentity(account: OAuthAccount | null): string {
  return account?.emailAddress ?? account?.accountUuid ?? "unknown";
}

async function runLoginCommand(
  command: string,
  args: string[],
  extraEnv?: NodeJS.ProcessEnv,
): Promise<number | null> {
  // CLIs differ in how they open the sign-in page: some run $BROWSER, some
  // the `open` found on PATH.
  const browserScript = createPrivateBrowserScript();
  const shimDir = createOpenShimDir();
  const baseEnv = extraEnv ?? process.env;
  const env = browserScript && shimDir
    ? { ...baseEnv, BROWSER: browserScript, PATH: `${shimDir}:${baseEnv.PATH}` }
    : extraEnv;
  try {
    const proc = spawn(command, args, { stdio: "inherit", env });
    return await new Promise<number | null>((resolve, reject) => {
      proc.on("close", resolve);
      proc.on("error", reject);
    });
  } catch (err) {
    error(
      `Failed to start ${command}: ${err instanceof Error ? err.message : String(err)}`,
    );
    blank();
    process.exit(1);
  } finally {
    cleanupOpenShimDir(shimDir);
    cleanupBrowserScript(browserScript);
  }
}
