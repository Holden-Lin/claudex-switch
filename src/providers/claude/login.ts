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
  account: OAuthAccount | null;
}

export interface StagedClaudeLoginResult {
  exitCode: number | null;
  login: StagedClaudeLogin | null;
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
    return { exitCode, login: creds?.claudeAiOauth ? { creds, account } : null };
  } finally {
    cleanupBrowserScript(browserScript);
    await deleteIsolatedCredentials(staging).catch(() => {});
    await rm(staging, { recursive: true, force: true });
  }
}

// Whether a login belongs to the account (and organization) an alias was
// saved with. Unknown identities on either side cannot be compared.
export function loginMatchesAccount(
  expected: OAuthAccount | null,
  actual: OAuthAccount | null,
): boolean {
  if (!expected || !actual) return true;
  const expectedId = expected.accountUuid ?? expected.emailAddress ?? null;
  const actualId = actual.accountUuid ?? actual.emailAddress ?? null;
  if (expectedId && actualId && expectedId !== actualId) return false;
  if (
    expected.organizationUuid &&
    actual.organizationUuid &&
    expected.organizationUuid !== actual.organizationUuid
  ) {
    return false;
  }
  return true;
}
