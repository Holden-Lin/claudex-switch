import type {
  CodexAuthTokens,
  UsageFetchResult,
  UsageInfo,
} from "../../types";
import {
  authMatchesAccount,
  decodeCodexPlan,
  isNotOlderAuth,
  readActiveAuth,
  readAccountAuth,
  sameAuthCredentialVersion,
  sameChatGptIdentity,
  saveAccountAuth,
  switchToAccount,
} from "./auth";
import {
  CodexRateLimitsReadError,
  readCodexRateLimits,
  type CodexRateLimitSnapshotResponse,
  type CodexRateLimitsResponse,
} from "./app-server";
import { findAccountByKey, loadRegistry } from "./registry";
import { shareRotatedAuthWithRunHome, syncCodexRunAuth } from "./run-home";

function isFreePlan(tokens: CodexAuthTokens): boolean {
  return decodeCodexPlan(tokens) === "free";
}

/** Read quota through Codex's supported auth and rate-limit boundary. */
export async function fetchCodexUsage(
  accountKey: string,
  isActive: boolean,
  rateLimitsReader: typeof readCodexRateLimits = readCodexRateLimits,
): Promise<UsageFetchResult> {
  // A running `--run` of this account may already have rotated its token in
  // its run home; refreshing the older snapshot copy would fail or fork it.
  const account = findAccountByKey(await loadRegistry(), accountKey);
  if (account) await syncCodexRunAuth(account);
  const auth = await readAccountAuth(accountKey);
  if (!auth || auth.auth_mode !== "chatgpt" || !auth.tokens?.access_token) {
    return { usage: null, note: null };
  }
  if (isFreePlan(auth.tokens)) return { usage: null, note: null };

  try {
    const { response, refreshedAuth } = await rateLimitsReader(auth);
    await persistRefreshedAuth(accountKey, isActive, auth, refreshedAuth);

    const usage = parseRateLimitsResponse(response);
    const plan = parseRateLimitsPlan(response);
    return usage
      ? { usage, note: null, plan }
      : { usage: null, note: "usage n/a", plan };
  } catch (err) {
    if (err instanceof CodexRateLimitsReadError) {
      await persistRefreshedAuth(
        accountKey,
        isActive,
        auth,
        err.refreshedAuth,
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    // A quota timeout, 403, or an expired access token does not establish
    // that the saved refresh token is revoked. Only explicit permanent
    // credential failures justify telling the user to sign in again.
    const expired = /refresh_token_(?:reused|invalidated|expired)|refresh token (?:was |has been |is )?(?:revoked|already used)|please (?:log out and |)sign in again/i.test(
      message,
    );
    return { usage: null, note: expired ? "login expired" : "usage n/a" };
  }
}

async function persistRefreshedAuth(
  accountKey: string,
  isActive: boolean,
  originalAuth: Awaited<ReturnType<typeof readAccountAuth>>,
  refreshedAuth: Awaited<ReturnType<typeof readAccountAuth>>,
): Promise<void> {
  if (
    !originalAuth ||
    !refreshedAuth ||
    refreshedAuth.auth_mode !== "chatgpt" ||
    !sameChatGptIdentity(originalAuth, refreshedAuth)
  ) {
    return;
  }

  const currentSnapshot = await readAccountAuth(accountKey);
  if (
    !currentSnapshot ||
    !sameAuthCredentialVersion(currentSnapshot, originalAuth)
  ) {
    return;
  }
  // The refresh rotated the token every copy of `originalAuth` holds.
  await shareRotatedAuthWithRunHome(accountKey, originalAuth, refreshedAuth);

  if (!isActive) {
    await saveAccountAuth(accountKey, refreshedAuth);
    return;
  }

  const registry = await loadRegistry();
  const account = findAccountByKey(registry, accountKey);
  if (registry.active_account_key !== accountKey || !account) {
    await saveAccountAuth(accountKey, refreshedAuth);
    return;
  }

  const activeAuth = await readActiveAuth();
  if (!activeAuth || !authMatchesAccount(activeAuth, account)) return;
  // The global copy moved on without this refresh. If plain `codex` rotated
  // it, it is the newest copy: keep it. If it lags behind (a run slot rotated
  // the token the snapshot was synced from), its refresh token is dead: hand
  // it the newer version instead of saving it over the snapshot.
  if (
    !sameAuthCredentialVersion(activeAuth, originalAuth) &&
    isNotOlderAuth(activeAuth, originalAuth)
  ) {
    await saveAccountAuth(accountKey, activeAuth);
    return;
  }

  await saveAccountAuth(accountKey, refreshedAuth);
  await switchToAccount(accountKey);
}

export function parseRateLimitsResponse(
  response: CodexRateLimitsResponse,
): UsageInfo | null {
  const snapshot = preferredSnapshot(response);
  if (!snapshot) return null;
  return parseSnapshot(snapshot);
}

export function parseRateLimitsPlan(
  response: CodexRateLimitsResponse,
): string | null {
  const plan =
    response.rateLimitsByLimitId?.codex?.planType ??
    response.rateLimits?.planType;
  return typeof plan === "string" && plan.trim() ? plan : null;
}

function preferredSnapshot(
  response: CodexRateLimitsResponse,
): CodexRateLimitSnapshotResponse | null {
  return response.rateLimitsByLimitId?.codex ?? response.rateLimits ?? null;
}

function parseSnapshot(snapshot: CodexRateLimitSnapshotResponse): UsageInfo | null {
  const info: UsageInfo = {
    fiveHourUsedPercent: null,
    fiveHourResetsAt: null,
    weeklyUsedPercent: null,
    weeklyResetsAt: null,
  };
  let any = false;

  for (const [index, window] of [snapshot.primary, snapshot.secondary].entries()) {
    if (!window || typeof window.usedPercent !== "number") continue;
    const isWeekly =
      typeof window.windowDurationMins === "number"
        ? window.windowDurationMins > 1_440
        : index === 1;
    const resetsAt =
      typeof window.resetsAt === "number" ? window.resetsAt * 1000 : null;

    if (isWeekly) {
      info.weeklyUsedPercent = window.usedPercent;
      info.weeklyResetsAt = resetsAt;
    } else {
      info.fiveHourUsedPercent = window.usedPercent;
      info.fiveHourResetsAt = resetsAt;
    }
    any = true;
  }

  return any ? info : null;
}
