import { vercelTokenPassConfig } from "../providers/claude/vercel";
import { spawnSync } from "child_process";
import { platform } from "os";
import chalk from "chalk";
import { select, confirm, password, input } from "@inquirer/prompts";
import {
  loadAliases,
  addAlias,
  isValidAlias,
  isReservedAlias,
  aliasExists,
  findAliasByTarget,
} from "../alias/store";
import {
  createClaudeApiKeyAccount,
  createCodexApiKeyAccount,
} from "../accounts/create";
import {
  profileExists,
  findOAuthProfileForLiveSession,
  removeProfile,
  saveOAuthLogin,
} from "../providers/claude/profiles";
import { runStagedClaudeLogin } from "../providers/claude/login";
import { readCredentials } from "../providers/claude/credentials";
import { readOAuthAccount } from "../providers/claude/account";
import { globalClaudeAuthEnv } from "../providers/claude/settings";
import { CREDENTIALS_FILE, RELAYS_FILE } from "../lib/paths";
import { DEFAULT_CODEX_MODEL } from "../providers/codex/config";
import {
  loadRegistry,
  updateRegistry,
  addAccountToRegistry,
} from "../providers/codex/registry";
import {
  decodeIdToken,
  saveAccountAuth,
  syncActiveAuthSnapshot,
} from "../providers/codex/auth";
import { runIsolatedCodexLogin } from "../providers/codex/login";
import {
  blank,
  success,
  error,
  info,
  hint,
  formatPlan,
  formatBalanceSide,
  maskKey,
} from "../lib/ui";
import {
  detectRelay,
  fetchAccountBalanceWith,
  getRelayConfig,
  saveRelayConfig,
} from "../lib/oneapi";
import type { RelayConfig } from "../types";
import type { CodexRegistryAccount } from "../types";
import type {
  ClaudeApiProfileConfig,
  CodexApiProviderConfig,
} from "../types";
import {
  findCLIProxyAPIBinary,
  installCLIProxyAPIWithHomebrew,
} from "../providers/cliproxyapi/managed";
import {
  createOpenCodeGoProfile,
  createOpenCodeProfileId,
  hasOpenCodeGoCredential,
  readGlobalOpenCodeGoCredential,
  removeOpenCodeProfile,
} from "../providers/opencode/profiles";
import { runOpenCodeTui } from "../providers/opencode/tui";
import {
  detectOpenCodeVersion,
  isSupportedOpenCodeVersion,
} from "../providers/opencode/version";
import { resolveOpenCodeV2Key } from "./opencode-key";
import { loginOpenCodeConsole } from "../providers/opencode/console";
import { createCLIProxyClaudeAlias } from "./cliproxy";

interface AuthStatus {
  loggedIn?: boolean;
  subscriptionType?: string;
}

function readClaudeAuthStatus(): AuthStatus | null {
  const result = spawnSync("claude", ["auth", "status"], {
    encoding: "utf-8",
    env: globalClaudeAuthEnv(),
  });
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout) as AuthStatus;
  } catch {
    return null;
  }
}

export async function add(alias: string): Promise<void> {
  blank();

  if (!isValidAlias(alias)) {
    if (isReservedAlias(alias)) {
      error(`"${alias}" is a reserved command name.`);
    } else {
      error(
        "Invalid alias. Use letters, numbers, hyphens, or underscores.",
      );
    }
    blank();
    process.exit(1);
  }

  const reg = await loadAliases();
  if (aliasExists(reg, alias)) {
    error(`Alias "${alias}" already exists.`);
    blank();
    process.exit(1);
  }

  const accountType = await select({
    message: "What type of account?",
    choices: [
      {
        name: "Claude OAuth — Claude subscription (Pro, Max, Team, etc.)",
        value: "claude-oauth" as const,
      },
      {
        name: "Claude API Key — Anthropic API key",
        value: "claude-apikey" as const,
      },
      {
        name: "WorkBuddy Subscription — international / China",
        value: "workbuddy" as const,
      },
      {
        name: "Antigravity Subscription — agy (Gemini)",
        value: "antigravity" as const,
      },
      {
        name: "Cursor Subscription",
        value: "cursor" as const,
      },
      {
        name: "Codex ChatGPT — ChatGPT login (Plus, Pro, Team, etc.)",
        value: "codex-chatgpt" as const,
      },
      {
        name: "Codex API Key — OpenAI API key",
        value: "codex-apikey" as const,
      },
      {
        name: "OpenCode Subscription — browser login (Go / Go Plus)",
        value: "opencode-subscription" as const,
      },
      {
        name: "OpenCode Go API Key — paste or import a Go key",
        value: "opencode-go" as const,
      },
    ],
  });

  switch (accountType) {
    case "claude-oauth":
      await addClaudeOAuth(alias);
      break;
    case "claude-apikey":
      await addClaudeApiKey(alias);
      break;
    case "workbuddy":
    case "antigravity":
    case "cursor":
      await createCLIProxyClaudeAlias(alias, accountType);
      if (accountType === "antigravity") {
        hint(`Run ${chalk.cyan(`claudex-switch ${alias} --run`)} and sign in through agy to set up this alias's native profile.`);
      } else if (accountType === "cursor") {
        hint(`Run ${chalk.cyan(`claudex-switch ${alias} --run`)} to sign in and launch native Cursor with this alias's account.`);
      }
      hint(`Run ${chalk.cyan(`claudex-switch ${alias} --run --cliproxy claudecode`)} to use this subscription in Claude Code.`);
      blank();
      break;
    case "codex-chatgpt":
      await addCodexChatGPT(alias);
      break;
    case "codex-apikey":
      await addCodexApiKey(alias);
      break;
    case "opencode-go":
      await addOpenCodeGo(alias);
      break;
    case "opencode-subscription":
      await addOpenCodeSubscription(alias);
      break;
  }
}

async function addOpenCodeSubscription(alias: string): Promise<void> {
  const version = detectOpenCodeVersion();
  if (version?.major !== 2) {
    error("Browser subscription login requires OpenCode 2.x. Upgrade OpenCode or choose the Go API Key entry.");
    process.exit(1);
    return;
  }
  const profileId = createOpenCodeProfileId();
  try {
    info("Opening OpenCode subscription login in your browser...");
    hint("Sign in to the account to add, select the workspace that owns Go, and authorize. No API key is needed.");
    const profile = await loginOpenCodeConsole(profileId);
    // Only `use` changes the default account (AGENTS.md, account invariants).
    await addAlias(alias, { provider: "opencode", profileId });
    success(`${chalk.bold(alias)} created  ${profile.console!.email} · ${profile.console!.orgName}  Go subscription verified`);
    hint(`Run ${chalk.cyan(`claudex-switch ${alias} --run`)} to use this subscription (${profile.defaultModel}).`);
    blank();
  } catch (err) {
    await removeOpenCodeProfile(profileId);
    error(err instanceof Error ? err.message : String(err));
    blank();
    process.exit(1);
  }
}

async function addOpenCodeGo(alias: string): Promise<void> {
  const openCodeVersion = detectOpenCodeVersion();
  if (!openCodeVersion) {
    error("Could not detect a supported OpenCode version on PATH.");
    hint("Install OpenCode 1.x or 2.x, then rerun this command.");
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

  const profileId = createOpenCodeProfileId();
  let profileCreated = false;

  try {
    if (openCodeVersion.major === 2) {
      info("OpenCode V2 uses a private key prompt instead of the TUI connect flow.");
      hint("OpenCode terminal tools may inherit process environment variables; use this account only in trusted workspaces.");
      blank();
      const trimmedKey = await resolveOpenCodeV2Key({
        message: "OpenCode Go API key",
      });
      await createOpenCodeGoProfile(profileId, { type: "api", key: trimmedKey });
      profileCreated = true;
    } else {
      const currentCredential = await readGlobalOpenCodeGoCredential();
      if (currentCredential) {
        info("Found an existing OpenCode Go credential.");
        const importCurrent = await confirm({
          message: "Save a private copy as the new account?",
          default: true,
        });
        if (importCurrent) {
          await createOpenCodeGoProfile(profileId, currentCredential);
          profileCreated = true;
        }
      }

      if (!profileCreated) {
        await createOpenCodeGoProfile(profileId);
        profileCreated = true;
        info("Opening OpenCode TUI for this private account...");
        hint("Run /connect, choose OpenCode Go, add its API key, then exit the TUI.");
        blank();

        const exitCode = await runOpenCodeTui(profileId);
        if (exitCode !== 0 || !(await hasOpenCodeGoCredential(profileId))) {
          throw new Error("OpenCode Go setup was cancelled or no Go credential was saved.");
        }
      }
    }

    // Only `use` changes the default account (AGENTS.md, account invariants).
    await addAlias(alias, { provider: "opencode", profileId });

    blank();
    success(
      `${chalk.bold(alias)} created  ${chalk.dim("OpenCode Go subscription")}`,
    );
    const historyHint =
      openCodeVersion.major === 2
        ? "OpenCode V2 keeps /resume history private to this alias."
        : "OpenCode V1 Go aliases share /resume history.";
    hint(
      `Run ${chalk.cyan(`claudex-switch ${alias} --run`)} to start OpenCode's TUI with this account. ${historyHint}`,
    );
    if (openCodeVersion.major === 2) {
      hint(
        `First run needs a Go model: ${chalk.cyan(`claudex-switch ${alias} --run --model opencode-go/<model>`)}; it is saved as this alias's default.`,
      );
    }
    blank();
  } catch (err) {
    if (profileCreated) {
      try {
        await removeOpenCodeProfile(profileId);
      } catch {
        // Preserve the setup error. The profile is private and no alias points
        // to it, so a manual retry cannot affect another account.
      }
    }
    blank();
    error(err instanceof Error ? err.message : String(err));
    blank();
    process.exit(1);
  }
}

async function addClaudeOAuth(alias: string): Promise<void> {
  // Offer to save the global login as this alias only when it is a real
  // credential in the global store (`claude auth status` also counts tokens
  // injected through env or settings.json) and no alias owns it yet: two
  // aliases on one grant rotate each other's refresh token out.
  const creds = await readCredentials(CREDENTIALS_FILE());
  const liveAccount = await readOAuthAccount();
  if (
    creds?.claudeAiOauth &&
    (liveAccount?.accountUuid || liveAccount?.emailAddress) &&
    !(await findOAuthProfileForLiveSession())
  ) {
    const sub =
      creds.claudeAiOauth?.subscriptionType ??
      readClaudeAuthStatus()?.subscriptionType ??
      null;
    info(
      `Found active Claude session${sub ? ` (${formatPlan(sub)})` : ""}`,
    );

    const importCurrent = await confirm({
      message: "Save this session as the new account?",
      default: true,
    });

    if (importCurrent) {
      // Save only: the global login stays where it is and the default account
      // pointer and settings are untouched (only `use` changes them).
      const defaultModel = await promptClaudeDefaultModel();
      await saveOAuthLogin(alias, { creds, account: liveAccount! }, { defaultModel });
      await addAlias(alias, { provider: "claude", profileName: alias });
      blank();
      success(`${chalk.bold(alias)} created from current Claude session`);
      blank();
      return;
    }
  }

  // Log in in a throw-away store of its own: the global login, the default
  // account and every other alias stay exactly as they are (AGENTS.md).
  info("Opening Claude login...");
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
        ? "Claude login finished, but its account could not be read."
        : "Login failed or was cancelled.",
    );
    hint(`Nothing was changed. Retry ${chalk.cyan(`claudex-switch add ${alias}`)}.`);
    blank();
    process.exit(1);
  }

  const defaultModel = await promptClaudeDefaultModel();
  await saveOAuthLogin(alias, result.login, { defaultModel });
  await addAlias(alias, { provider: "claude", profileName: alias });
  blank();
  success(
    `${chalk.bold(alias)} created${result.login.account.emailAddress ? `  ${chalk.dim(result.login.account.emailAddress)}` : ""}`,
  );
  hintUseOrRun(alias);
  blank();
}

async function addClaudeApiKey(alias: string): Promise<void> {
  const config = await promptClaudeApiConfig();

  await createClaudeApiKeyAccount({ alias, ...config });
  blank();
  success(
    `${chalk.bold(alias)} created  ${chalk.dim(maskKey(config.apiKey || config.authToken || ""))}`,
  );
  hintUseOrRun(alias);
  await maybeSetupRelayBalance(config.baseUrl);
  blank();
}

export async function resolveCLIProxyAPIBinaryForAdd(): Promise<string | null> {
  const existing = findCLIProxyAPIBinary();
  if (existing) return existing;

  if (platform() === "darwin" && hasHomebrew()) {
    const install = await confirm({
      message: "CLIProxyAPI is not installed. Install it with Homebrew now?",
      default: true,
    });
    if (install) {
      info("Installing CLIProxyAPI with Homebrew (no brew service will be started)...");
      const installed = await installCLIProxyAPIWithHomebrew();
      if (installed) {
        const afterInstall = findCLIProxyAPIBinary();
        if (afterInstall) return afterInstall;
      }
      error("Homebrew did not provide a usable CLIProxyAPI executable.");
    }
  }

  const explicitPath = (
    await input({
      message: "Path to an existing CLIProxyAPI executable (Enter to cancel)",
    })
  ).trim();
  return explicitPath ? findCLIProxyAPIBinary(explicitPath) : null;
}

function hasHomebrew(): boolean {
  try {
    return spawnSync("brew", ["--version"], { stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
}

// When the API base URL turns out to be a one-api/new-api relay, offer to
// store the console access token so `list` can show the account wallet
// balance (the sk key alone can only see its own quota). Skippable; the
// account itself is already created at this point.
async function maybeSetupRelayBalance(
  baseUrl: string | undefined,
): Promise<void> {
  if (!baseUrl) return;
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return;
  }
  if (await getRelayConfig(origin)) return;

  const relay = await detectRelay(origin);
  if (!relay) return;

  blank();
  info(
    `This looks like a one-api/new-api relay${relay.systemName ? ` (${chalk.bold(relay.systemName)})` : ""}.`,
  );
  hint(
    "With a console access token, `list` also shows the account wallet balance.",
  );
  hint(
    "Find both fields on the relay console's personal settings page (系统访问令牌 + 用户ID).",
  );

  for (;;) {
    const token = (
      await password({
        message: "System access token (not an sk- key; Enter to skip)",
        mask: "*",
      })
    ).trim();
    if (!token) return;

    const userIdRaw = (
      await input({
        message: "Numeric user ID (Enter if the site doesn't need one)",
        validate: (value) =>
          /^\d*$/.test(value.trim()) || "User ID must be a number",
      })
    ).trim();

    const config: RelayConfig = userIdRaw
      ? { accessToken: token, userId: Number(userIdRaw) }
      : { accessToken: token };

    const balance = await fetchAccountBalanceWith(origin, config);
    if (balance) {
      await saveRelayConfig(origin, config);
      success(`Relay account balance: ${formatBalanceSide(balance)}`);
      return;
    }

    error("The relay rejected the token/user ID.");
    hint(
      `Try again, press Enter to skip, or edit ${chalk.cyan(RELAYS_FILE())} later.`,
    );
  }
}

async function promptClaudeApiConfig(): Promise<ClaudeApiProfileConfig> {
  const preset = await select({
    message: "API provider",
    choices: [
      { name: "Anthropic / custom endpoint", value: "custom" },
      { name: "Vercel Token Pass", value: "vercel-token-pass" },
    ],
  });
  if (preset === "vercel-token-pass") {
    hint("Use a Token Pass-scoped key to stop when credit runs out. Standard keys fall back to paid Gateway credits. Keep /fast off; choose a featured Token Pass model.");
    const token = await password({ message: "AI Gateway Key", mask: "*", validate: v => !!v.trim() || "Gateway Key cannot be empty" });
    const model = await input({ message: "Token Pass model ID", default: "zai/glm-5.3", validate: v => !!v.trim() || "Model cannot be empty" });
    return vercelTokenPassConfig(token, model);
  }

  const apiKey = await password({
    message: "Paste your Anthropic API key",
    mask: "*",
    validate: (v) => {
      if (!v.trim()) return "API key cannot be empty";
      return true;
    },
  });

  const baseUrl = await input({
    message: "Base URL (optional, for proxy/custom endpoint)",
    validate: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return true;
      try {
        new URL(trimmed);
        return true;
      } catch {
        return "Base URL must be a valid URL";
      }
    },
  });

  const authToken = await password({
    message: "Auth token (optional, only if your provider requires it)",
    mask: "*",
  });

  const model = await input({
    message: "Default model (optional)",
  });

  const defaultSonnetModel = await input({
    message: "Sonnet model mapping (optional)",
  });

  const defaultOpusModel = await input({
    message: "Opus model mapping (optional)",
  });

  const defaultHaikuModel = await input({
    message: "Haiku model mapping (optional)",
  });

  return {
    apiKey: apiKey.trim(),
    baseUrl: baseUrl.trim() || undefined,
    authToken: authToken.trim() || undefined,
    model: model.trim() || undefined,
    defaultSonnetModel: defaultSonnetModel.trim() || undefined,
    defaultOpusModel: defaultOpusModel.trim() || undefined,
    defaultHaikuModel: defaultHaikuModel.trim() || undefined,
  };
}

async function promptClaudeDefaultModel(): Promise<string | undefined> {
  const defaultModel = await input({
    message: "Default model (optional)",
  });

  const normalized = defaultModel.trim();
  return normalized || undefined;
}

async function addCodexChatGPT(alias: string): Promise<void> {
  // Check if codex CLI is available
  const codexCheck = spawnSync("codex", ["--version"], {
    encoding: "utf-8",
  });
  const hasCodex = codexCheck.status === 0;

  if (!hasCodex) {
    error(
      "Codex CLI not found. Install it with: npm install -g @openai/codex",
    );
    blank();
    process.exit(1);
  }

  const defaultModel = await promptCodexDefaultModel();

  info("Opening Codex login...");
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
    error("Login failed or was cancelled.");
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

  // Decode id_token to get user metadata
  const tokenInfo = decodeIdToken(auth.tokens.id_token);
  const email = tokenInfo?.email ?? "unknown";
  const userId = tokenInfo?.chatgpt_user_id ?? "unknown";
  const accountId = tokenInfo?.chatgpt_account_id ?? auth.tokens.account_id ?? "unknown";
  const planType = tokenInfo?.plan_type ?? null;

  if (!userId || userId === "unknown" || !accountId || accountId === "unknown") {
    blank();
    error("Could not extract account info from Codex auth token.");
    blank();
    process.exit(1);
  }

  const accountKey = `${userId}::${accountId}`;
  const existingAlias = findAliasByTarget(await loadAliases(), {
    provider: "codex",
    accountKey,
  });

  if (existingAlias) {
    blank();
    error(`This Codex account is already imported as "${existingAlias.alias}".`);
    blank();
    process.exit(1);
  }

  const reg = await loadRegistry();
  await syncActiveAuthSnapshot(reg);
  await saveAccountAuth(accountKey, auth);

  // Update registry
  const accountRecord: CodexRegistryAccount = {
    account_key: accountKey,
    chatgpt_account_id: accountId ?? "",
    chatgpt_user_id: userId,
    email,
    alias: alias,
    account_name: null,
    plan: planType,
    auth_mode: "chatgpt",
    default_model: defaultModel,
    created_at: Math.floor(Date.now() / 1000),
    last_used_at: Math.floor(Date.now() / 1000),
    last_usage: null,
    last_usage_at: null,
    last_local_rollout: null,
  };
  // Only `use` changes the default account: rewriting ~/.codex/auth.json here
  // would retarget a running plain `codex` (AGENTS.md, rule 5).
  await updateRegistry((latest) => {
    addAccountToRegistry(latest, accountRecord);
  });

  await addAlias(alias, { provider: "codex", accountKey });

  blank();
  success(
    `${chalk.bold(alias)} created  ${chalk.dim(email)}`,
  );
  hintUseOrRun(alias);
  blank();
}

function hintUseOrRun(alias: string): void {
  hint(
    `Run ${chalk.cyan(`claudex-switch ${alias} --run`)} to open it, or ${chalk.cyan(`claudex-switch ${alias}`)} to make it the default account.`,
  );
}

async function addCodexApiKey(alias: string): Promise<void> {
  const { provider: apiProvider, defaultModel } = await promptCodexApiProvider();
  const key = (
    await password({
      message: "Paste your OpenAI API key",
      mask: "*",
      validate: (v) => {
        if (!v.trim()) return "API key cannot be empty";
        return true;
      },
    })
  ).trim();

  try {
    await createCodexApiKeyAccount({
      alias,
      apiKey: key,
      provider: apiProvider,
      defaultModel,
    });
  } catch (err) {
    blank();
    error(err instanceof Error ? err.message : String(err));
    blank();
    process.exit(1);
  }

  blank();
  success(`${chalk.bold(alias)} created  ${chalk.dim(maskKey(key))}`);
  await maybeSetupRelayBalance(apiProvider.base_url ?? undefined);
  blank();
}

async function promptCodexDefaultModel(): Promise<string> {
  const model = await input({
    message: "Default model",
    default: DEFAULT_CODEX_MODEL,
    validate: (value) => {
      if (!value.trim()) return "Default model cannot be empty";
      return true;
    },
  });

  return model.trim();
}

async function promptCodexApiProvider(): Promise<{
  provider: CodexApiProviderConfig;
  defaultModel: string;
}> {
  const providerType = await select({
    message: "Codex API provider?",
    choices: [
      {
        name: "OpenAI official",
        value: "official" as const,
      },
      {
        name: "Custom OpenAI-compatible provider",
        value: "custom" as const,
      },
    ],
  });

  if (providerType === "official") {
    return {
      provider: {
        type: "official",
        name: null,
        base_url: null,
        model: null,
        env_key: null,
      },
      defaultModel: await promptCodexDefaultModel(),
    };
  }

  const name = await input({
    message: "Provider name",
    default: "admin",
    validate: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "Provider name cannot be empty";
      if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) {
        return "Use letters, numbers, hyphens, or underscores.";
      }
      return true;
    },
  });
  const baseUrl = await input({
    message: "Base URL",
    default: "https://newapi.hybaliez.com/v1",
    validate: (value) => {
      if (!value.trim()) return "Base URL cannot be empty";
      try {
        new URL(value.trim());
        return true;
      } catch {
        return "Base URL must be a valid URL";
      }
    },
  });
  const model = await promptCodexDefaultModel();
  const envKey = await input({
    message: "Env key",
    default: "OPENAI_API_KEY",
    validate: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "Env key cannot be empty";
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
        return "Env key must be a valid environment variable name";
      }
      return true;
    },
  });

  return {
    provider: {
      type: "custom",
      name: name.trim(),
      base_url: baseUrl.trim(),
      model,
      env_key: envKey.trim(),
    },
    defaultModel: model,
  };
}
