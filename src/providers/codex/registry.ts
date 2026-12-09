import { mkdir } from "fs/promises";
import {
  CODEX_ACCOUNTS_DIR,
  CODEX_REGISTRY_BACKUP_DIR,
  CODEX_REGISTRY_FILE,
} from "../../lib/paths";
import { backupBeforeWrite } from "../../lib/backup";
import { readJson, writeJson, withJsonLock } from "../../lib/fs";
import { resolveCodexModel } from "./config";
import type { CodexRegistry, CodexRegistryAccount } from "../../types";

const DEFAULT_REGISTRY: CodexRegistry = {
  schema_version: 3,
  active_account_key: null,
  active_account_activated_at_ms: null,
  auto_switch: {
    enabled: false,
    threshold_5h_percent: 10,
    threshold_weekly_percent: 5,
  },
  api: { usage: true, account: true },
  accounts: [],
};

async function ensureAccountsDir(): Promise<void> {
  await mkdir(CODEX_ACCOUNTS_DIR(), { recursive: true });
}

export async function loadRegistry(
  options: { persistNormalization?: boolean } = {},
): Promise<CodexRegistry> {
  const reg = await readJson<CodexRegistry>(
    CODEX_REGISTRY_FILE(),
    structuredClone(DEFAULT_REGISTRY),
    true,
  ).catch((error) => {
    throw new Error(`${(error as Error).message} Codex registry backups: ${CODEX_REGISTRY_BACKUP_DIR()}.`, { cause: error });
  });
  if (!reg || !Array.isArray(reg.accounts)) {
    throw new Error(`Invalid Codex registry ${CODEX_REGISTRY_FILE()}: accounts must be an array. Restore a known-good backup from ${CODEX_REGISTRY_BACKUP_DIR()}. The file was not changed.`);
  }
  let changed = false;
  for (const account of reg.accounts) {
    const resolvedModel = resolveCodexModel(
      account.default_model,
      account.api_provider?.model ?? null,
    );
    if (account.default_model !== resolvedModel) {
      account.default_model = resolvedModel;
      changed = true;
    }
  }
  if (changed && options.persistNormalization !== false) {
    return updateRegistry(() => {});
  }
  return reg;
}

// Who is in the registry and how each account runs; usage snapshots and
// timestamps change on every refresh and are left out.
function registryIdentity(reg: CodexRegistry): string {
  return JSON.stringify({
    active: reg.active_account_key,
    accounts: (reg.accounts ?? []).map((a) => [
      a.account_key,
      a.alias,
      a.auth_mode,
      a.default_model ?? null,
      a.api_provider ?? null,
    ]),
  });
}

async function writeRegistry(reg: CodexRegistry): Promise<void> {
  await ensureAccountsDir();
  await backupBeforeWrite(
    CODEX_REGISTRY_FILE(),
    reg,
    CODEX_REGISTRY_BACKUP_DIR(),
    registryIdentity,
  );
  await writeJson(CODEX_REGISTRY_FILE(), reg);
}

// Full replacement is for initialization/import. Runtime edits must use
// updateRegistry so the read and write share one interprocess lock.
export async function saveRegistry(reg: CodexRegistry): Promise<void> {
  await withJsonLock(CODEX_REGISTRY_FILE(), async () => {
    await loadRegistry({ persistNormalization: false });
    await writeRegistry(reg);
  });
}

export async function updateRegistry(
  update: (reg: CodexRegistry) => void | Promise<void>,
): Promise<CodexRegistry> {
  return withJsonLock(CODEX_REGISTRY_FILE(), async () => {
    const reg = await loadRegistry({ persistNormalization: false });
    await update(reg);
    await writeRegistry(reg);
    return reg;
  });
}

export function findAccountByKey(
  reg: CodexRegistry,
  accountKey: string,
): CodexRegistryAccount | undefined {
  return reg.accounts.find((a) => a.account_key === accountKey);
}

export function findAccountByAlias(
  reg: CodexRegistry,
  alias: string,
): CodexRegistryAccount | undefined {
  const lower = alias.toLowerCase();
  return reg.accounts.find((a) => a.alias.toLowerCase() === lower);
}

export function findAccountByEmail(
  reg: CodexRegistry,
  query: string,
): CodexRegistryAccount | undefined {
  const lower = query.toLowerCase();
  return reg.accounts.find((a) => a.email.toLowerCase().includes(lower));
}

export function getActiveAccount(
  reg: CodexRegistry,
): CodexRegistryAccount | undefined {
  if (!reg.active_account_key) return undefined;
  return findAccountByKey(reg, reg.active_account_key);
}

export function addAccountToRegistry(
  reg: CodexRegistry,
  account: CodexRegistryAccount,
): void {
  const existing = reg.accounts.findIndex(
    (a) => a.account_key === account.account_key,
  );
  if (existing >= 0) {
    reg.accounts[existing] = account;
  } else {
    reg.accounts.push(account);
  }
}

export function updateAccountDefaultModel(
  reg: CodexRegistry,
  accountKey: string,
  model: string,
): CodexRegistryAccount {
  const account = findAccountByKey(reg, accountKey);
  if (!account) {
    throw new Error(`Codex account not found: ${accountKey}`);
  }

  account.default_model = resolveCodexModel(model);
  return account;
}

export interface CodexAccountConfigPatch {
  defaultModel?: string;
  baseUrl?: string;
  model?: string;
  envKey?: string;
}

// Apply a partial edit from the web UI. The provider *name* is deliberately not
// patchable: it keys the [model_providers.<name>] table in config.toml and the
// session-visibility stamp, so renaming it would orphan both.
export function updateAccountConfig(
  reg: CodexRegistry,
  accountKey: string,
  patch: CodexAccountConfigPatch,
): CodexRegistryAccount {
  const account = findAccountByKey(reg, accountKey);
  if (!account) {
    throw new Error(`Codex account not found: ${accountKey}`);
  }

  if (patch.defaultModel !== undefined) {
    account.default_model = resolveCodexModel(patch.defaultModel);
  }

  const provider = account.api_provider;
  if (provider && provider.type === "custom") {
    if (patch.baseUrl !== undefined) {
      provider.base_url = patch.baseUrl.trim() || null;
    }
    if (patch.model !== undefined) {
      provider.model = patch.model.trim() || null;
    }
    if (patch.envKey !== undefined) {
      provider.env_key = patch.envKey.trim() || null;
    }
  }

  return account;
}

export function removeAccountFromRegistry(
  reg: CodexRegistry,
  accountKey: string,
): boolean {
  const idx = reg.accounts.findIndex((a) => a.account_key === accountKey);
  if (idx < 0) return false;
  reg.accounts.splice(idx, 1);
  if (reg.active_account_key === accountKey) {
    reg.active_account_key = null;
    reg.active_account_activated_at_ms = null;
  }
  return true;
}

export function setActiveAccount(
  reg: CodexRegistry,
  accountKey: string,
): void {
  reg.active_account_key = accountKey;
  reg.active_account_activated_at_ms = Date.now();
  const account = findAccountByKey(reg, accountKey);
  if (account) {
    account.last_used_at = Math.floor(Date.now() / 1000);
  }
}

// The codex model_provider name an account runs under once activated: the
// named custom provider for relay accounts, the built-in "openai" otherwise.
// Single source for both the config writer and the session-visibility stamp.
export function codexAccountProviderName(
  account: CodexRegistryAccount,
): string | null {
  if (
    account.auth_mode === "apikey" &&
    account.api_provider?.type === "custom"
  ) {
    return account.api_provider.name || null;
  }
  return "openai";
}

// Every provider name claudex-switch manages, lowercased. Session sync must
// only restamp sessions belonging to these; providers configured outside
// claudex-switch (e.g. a hand-added ollama entry) keep their metadata
// untouched. Membership checks are case-insensitive so historical casing
// variants ("OpenAI") still count as managed and get normalized.
export function managedProviderNames(reg: CodexRegistry): Set<string> {
  const names = new Set<string>(["openai"]);
  for (const account of reg.accounts) {
    const name = codexAccountProviderName(account);
    if (name) names.add(name.toLowerCase());
  }
  return names;
}

// ChatGPT logins claudex-switch manages. Codex 0.169+ scopes new sessions to
// their creator; sessions of these logins are shared across every account.
export function managedSessionCreators(
  reg: CodexRegistry,
): Array<{ userId: string; accountId: string }> {
  return reg.accounts
    .filter(
      (account) =>
        account.auth_mode === "chatgpt" &&
        Boolean(account.chatgpt_user_id) &&
        Boolean(account.chatgpt_account_id),
    )
    .map((account) => ({
      userId: account.chatgpt_user_id,
      accountId: account.chatgpt_account_id,
    }));
}
