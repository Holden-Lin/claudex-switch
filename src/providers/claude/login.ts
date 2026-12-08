import { spawn } from "child_process";
import { mkdir, mkdtemp, rm } from "fs/promises";
import { join } from "path";
import { cleanupBrowserScript, createPrivateBrowserScript } from "../../lib/browser";
import { readJson } from "../../lib/fs";
import { CLAUDEX_DIR } from "../../lib/paths";
import type { CredentialsFile, OAuthAccount } from "../../types";
import { deleteIsolatedCredentials, readIsolatedCredentials } from "./credentials";
import { globalClaudeAuthEnv } from "./settings";

export interface StagedClaudeLogin {
  creds: CredentialsFile;
  account: OAuthAccount;
}

export interface StagedClaudeLoginResult {
  exitCode: number | null;
  login: StagedClaudeLogin | null;
  /** Login finished, but its account identity could not be read. */
  unidentified: boolean;
}

// `claude auth login` in a throw-away login space of its own, so adding or
// refreshing an account never touches the global login or any alias's store
// (AGENTS.md "Account invariants").
//
// What the child really acts on (Claude Code 2.1.339, checked in a temp HOME):
// - credentials: Keychain "Claude Code-credentials-<sha8(staging dir)>" on
//   macOS (CLAUDE_SECURESTORAGE_CONFIG_DIR wins over CLAUDE_CONFIG_DIR),
//   <staging>/.credentials.json elsewhere; before OAuth it reads only that item;
// - account metadata: <staging>/config/.claude.json, never ~/.claude.json;
// - inherited context: a shell inside `<alias> --run` carries that alias's
//   store env and injected tokens; globalClaudeAuthEnv() drops them and the
//   staging env replaces the store;
// - remote side effect: a new grant only. Nothing here logs out or revokes;
//   deleting the staging item afterwards is local.
// The new grant lives only in the stores the caller commits it to.
export async function runStagedClaudeLogin(): Promise<StagedClaudeLoginResult> {
  const parent = join(CLAUDEX_DIR(), "claude-login");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(parent, "login-"));
  const configDir = join(staging, "config");
  await mkdir(configDir, { recursive: true, mode: 0o700 });

  const browserScript = createPrivateBrowserScript();
  const env = globalClaudeAuthEnv();
  env.CLAUDE_SECURESTORAGE_CONFIG_DIR = staging;
  env.CLAUDE_CONFIG_DIR = configDir;
  if (browserScript) env.BROWSER = browserScript;

  try {
    const proc = spawn("claude", ["auth", "login"], { stdio: "inherit", env });
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      proc.on("close", resolve);
      proc.on("error", reject);
    });
    const creds = exitCode === 0 ? await readIsolatedCredentials(staging) : null;
    const account = creds
      ? (await readJson<{ oauthAccount?: OAuthAccount }>(join(configDir, ".claude.json"), {}))
          .oauthAccount ?? null
      : null;
    // A credential whose account cannot be read cannot be checked against the
    // alias it would be committed to; treat it as no login (nothing changes).
    const identified = Boolean(account?.accountUuid || account?.emailAddress);
    return {
      exitCode,
      login: creds?.claudeAiOauth && account && identified ? { creds, account } : null,
      unidentified: Boolean(creds?.claudeAiOauth) && !identified,
    };
  } finally {
    cleanupBrowserScript(browserScript);
    await deleteIsolatedCredentials(staging).catch(() => {});
    await rm(staging, { recursive: true, force: true });
  }
}

// Whether a login belongs to the account (and organization) an alias was
// saved with. "unknown" when the alias has no recorded identity: the caller
// must not commit without the user confirming who this is. A recorded
// organization must be matched by the login's (a missing one fails).
export function loginMatchesAccount(
  expected: OAuthAccount | null,
  actual: OAuthAccount,
): "same" | "different" | "unknown" {
  if (!expected || !(expected.accountUuid || expected.emailAddress)) return "unknown";
  const sameId = expected.accountUuid && actual.accountUuid
    ? expected.accountUuid === actual.accountUuid
    : Boolean(
        expected.emailAddress &&
          actual.emailAddress &&
          expected.emailAddress.toLowerCase() === actual.emailAddress.toLowerCase(),
      );
  if (!sameId) return "different";
  if (expected.organizationUuid && expected.organizationUuid !== actual.organizationUuid) {
    return "different";
  }
  return "same";
}
