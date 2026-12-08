// Fake WorkBuddy vendor for tests/account-flows-workbuddy.test.ts.
//
// One loopback HTTP server (startFakeWorkBuddy, run by the test process) holds
// the vendor's state: accounts, sign-ins, and which access / refresh tokens are
// live. Every process that talks to WorkBuddy (the test process itself for
// `list`, and the proxy daemon child) reaches it through redirect(): loaded
// with `--preload` and FAKE_WORKBUDDY_URL set, this module rewrites
// https://copilot.tencent.com and https://www.workbuddy.ai to the server.
//
// Only what the real plugin (@magpie-community/opencode-workbuddy-auth)
// calls is implemented: browser sign-in (state, token, account), token
// refresh with rotation, chats, the catalog and the credit meter.

const HOSTS = new Set(["copilot.tencent.com", "www.workbuddy.ai"]);

export function redirect(baseFetch, target) {
  return async (input, init) => {
    const original = input instanceof Request ? input : null;
    const url = new URL(original ? original.url : String(input));
    if (!HOSTS.has(url.hostname)) return baseFetch(input, init);
    const moved = new URL(url.pathname + url.search, target);
    moved.searchParams.set("__host", url.hostname);
    if (!original) return baseFetch(moved.href, init);
    return baseFetch(new Request(moved.href, original), init);
  };
}

if (process.env.FAKE_WORKBUDDY_PRELOAD === "1" && process.env.FAKE_WORKBUDDY_URL) {
  globalThis.fetch = redirect(globalThis.fetch, process.env.FAKE_WORKBUDDY_URL);
}

const ok = (data) => Response.json({ code: 0, data });
const refused = (status, code, msg) => Response.json({ code, msg }, { status });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * reuse: what a spent refresh token gets.
 *   "reject": refused (rotation; the plugin's own comment: "the first to use
 *             it would sign the other out").
 *   "grace":  a new pair, and the pair issued from that token before is
 *             revoked (latest issuance wins).
 * slowFirstRefresh: ms the first refresh of a token waits before answering,
 *   so a second process's refresh of the same token overlaps it.
 */
export function startFakeWorkBuddy(options = {}) {
  const state = {
    reuse: options.reuse ?? "reject",
    lifetimeMs: options.lifetimeMs ?? 3_600_000,
    slowFirstRefresh: options.slowFirstRefresh ?? 0,
    seq: 0,
    access: new Map(), // token -> { uid, expiresAt, revoked }
    refresh: new Map(), // token -> { uid, spent, issued: [{ access, refresh }] }
    logins: [], // queue: uid | "cancel"
    pending: new Map(), // sign-in state -> uid
    log: [],
  };

  function issue(uid, expiresInMs = state.lifetimeMs) {
    state.seq += 1;
    const pair = { access: `wb-access-${uid}-${state.seq}`, refresh: `wb-refresh-${uid}-${state.seq}` };
    state.access.set(pair.access, { uid, expiresAt: Date.now() + expiresInMs, revoked: false });
    state.refresh.set(pair.refresh, { uid, spent: false, issued: [] });
    return pair;
  }

  function revoke(pair) {
    const access = state.access.get(pair.access);
    if (access) access.revoked = true;
    const refresh = state.refresh.get(pair.refresh);
    if (refresh) refresh.spent = true;
  }

  function bearer(request) {
    const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const access = state.access.get(token);
    if (!access) return { error: "unknown token" };
    if (access.revoked) return { error: "revoked token" };
    if (Date.now() >= access.expiresAt) return { error: "expired token" };
    return { uid: access.uid };
  }

  async function handle(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/v2/plugin/auth/state") {
      const login = state.logins.shift();
      if (login === undefined) return refused(500, 1, "no sign-in queued");
      const key = `state-${++state.seq}`;
      state.pending.set(key, login);
      return ok({ state: key, authUrl: `https://${url.searchParams.get("__host")}/login?state=${key}` });
    }
    if (path === "/v2/plugin/auth/token") {
      const login = state.pending.get(url.searchParams.get("state"));
      if (login === undefined) return refused(400, 2, "unknown state");
      if (login === "cancel") return refused(403, 11218, "sign-in was cancelled");
      const pair = issue(login);
      state.log.push({ op: "login", uid: login });
      return ok({ accessToken: pair.access, refreshToken: pair.refresh, expiresIn: state.lifetimeMs / 1000, domain: url.searchParams.get("__host") });
    }
    if (path === "/v2/plugin/login/account") {
      const who = bearer(request);
      if (who.error) return refused(401, 401, who.error);
      return ok({ uid: who.uid, nickname: `${who.uid}-nick`, type: "personal" });
    }
    if (path === "/v2/plugin/auth/token/refresh") {
      const token = request.headers.get("x-refresh-token") ?? "";
      const grant = state.refresh.get(token);
      // Decide on arrival, answer later: the first refresh to arrive wins.
      const first = grant && !grant.spent;
      let answer;
      if (!grant) answer = refused(401, 11001, "unknown refresh token");
      else if (grant.spent && state.reuse === "reject") answer = refused(401, 11002, "refresh token already used");
      else {
        if (grant.spent) for (const pair of grant.issued) revoke(pair);
        grant.spent = true;
        const pair = issue(grant.uid);
        grant.issued.push(pair);
        answer = ok({ accessToken: pair.access, refreshToken: pair.refresh, expiresIn: state.lifetimeMs / 1000 });
      }
      state.log.push({ op: "refresh", token, outcome: answer.status });
      if (first && state.slowFirstRefresh) await sleep(state.slowFirstRefresh);
      return answer;
    }
    if (path === "/v2/chat/completions") {
      const who = bearer(request);
      state.log.push({ op: "chat", uid: who.uid ?? null, error: who.error ?? null });
      if (who.error) return refused(401, 401, who.error);
      const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "hy3", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      return new Response(`${chunk({ role: "assistant", content: `ACCOUNT:${who.uid}` })}${chunk({}, "stop")}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    }
    if (path === "/v3/config") {
      const who = bearer(request);
      if (who.error) return refused(401, 401, who.error);
      return ok({ agents: [{ name: "cli", models: ["hy3"] }], models: [{ id: "hy3", name: "Hy3", maxInputTokens: 192000, maxOutputTokens: 8192, credits: "x0.00" }] });
    }
    if (path === "/billing/meter/get-user-resource-summary") {
      const who = bearer(request);
      state.log.push({ op: "usage", uid: who.uid ?? null, error: who.error ?? null });
      if (who.error) return refused(401, 401, who.error);
      return ok({ IsPaidUser: true, Packages: [{ CycleTotalCapacity: "100", CycleUsedCapacity: "25" }] });
    }
    if (path.startsWith("/billing/meter/")) return ok({ Accounts: [], TotalCount: 0 });
    return refused(404, 404, `fake WorkBuddy has no ${path}`);
  }

  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handle });
  return {
    url: `http://127.0.0.1:${server.port}`,
    state,
    issue,
    stop: () => server.stop(true),
    /** The account a token pair would act as right now, or why it can't. */
    accessOf(token) {
      const access = state.access.get(token);
      if (!access) return "unknown";
      if (access.revoked) return "revoked";
      if (Date.now() >= access.expiresAt) return "expired";
      return access.uid;
    },
    refreshUsable(token) {
      const grant = state.refresh.get(token);
      return !!grant && !grant.spent;
    },
  };
}
