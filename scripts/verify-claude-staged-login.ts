/**
 * Real-CLI check that `add` / `refresh`'s throw-away login space completes a
 * full Claude OAuth login, with a DEDICATED TEST ACCOUNT only:
 *
 *   bun scripts/verify-claude-staged-login.ts
 *
 * Isolation: the macOS Keychain is shared by every HOME, so a temporary HOME
 * alone does not isolate it (a plain `add` there would still see and offer to
 * import the real global login). This probe therefore never goes through the
 * global store: it calls the staged-login entry directly, saves the result as
 * alias `cxtest` inside a fresh temporary HOME, sends one request through
 * `cxtest --run` (its own private Keychain item), and deletes that item at
 * the end. It never reads, writes or logs out "Claude Code-credentials".
 */
import { mkdtemp } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

export const PROBE_ALIAS = "cxtest";

// Login in the staging space and save it as the probe alias; nothing else.
export async function stagedLoginProbe(alias: string = PROBE_ALIAS) {
  const { runStagedClaudeLogin } = await import("../src/providers/claude/login");
  const { saveOAuthLogin } = await import("../src/providers/claude/profiles");
  const { addAlias } = await import("../src/alias/store");
  const result = await runStagedClaudeLogin();
  if (result.exitCode !== 0 || !result.login) return null;
  await saveOAuthLogin(alias, result.login);
  await addAlias(alias, { provider: "claude", profileName: alias });
  return result.login.account;
}

async function main(): Promise<number> {
  const home = await mkdtemp(join(tmpdir(), "claudex-staged-login-"));
  if (home === userInfo().homedir) throw new Error("refusing the real HOME");
  process.env.HOME = home;
  process.env.CLAUDEX_TEST_HOME = home;
  // A shell inside `<alias> --run` carries that alias's store and tokens.
  for (const key of [
    "CLAUDE_SECURESTORAGE_CONFIG_DIR",
    "CLAUDE_CONFIG_DIR",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_API_KEY",
  ]) delete process.env[key];

  console.log(`Temporary HOME: ${home}`);
  console.log("Sign in with the DEDICATED TEST ACCOUNT only.");
  const account = await stagedLoginProbe();
  if (!account) {
    console.error("FAIL: the staged login did not produce a credential with an account identity.");
    return 1;
  }
  console.log(`Staged login saved as ${PROBE_ALIAS}: ${account.emailAddress ?? account.accountUuid}`);

  const { runAliasSession } = await import("../src/commands/run");
  const { deleteIsolatedCredentials } = await import("../src/providers/claude/credentials");
  const { claudeProfileDir } = await import("../src/lib/paths");
  try {
    const code = await runAliasSession(PROBE_ALIAS, ["-p", "Reply with exactly: OK"]);
    console.log(code === 0 ? "PASS: cxtest --run answered with its own login." : `FAIL: cxtest --run exited ${code}.`);
    return code;
  } finally {
    await deleteIsolatedCredentials(claudeProfileDir(PROBE_ALIAS)).catch(() => {});
  }
}

if (import.meta.main) process.exit(await main());
