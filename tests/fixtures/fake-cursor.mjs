// Fake Cursor vendor for tests/account-flows-cursor.test.ts.
//
// One loopback server (startFakeCursor, run by the test process) knows which
// access tokens are live and whose they are. Processes reach it through
// redirect(): loaded with `--preload` and FAKE_CURSOR_URL set (the proxy
// daemon child), this module rewrites https://api2.cursor.sh and
// https://cursor.com to it. Only what @magpie-community/opencode-cursor-auth
// calls for a browser sign-in and a model list is implemented.

const HOSTS = new Set(["api2.cursor.sh", "cursor.com"]);

export function redirect(baseFetch, target) {
  return async (input, init) => {
    const original = input instanceof Request ? input : null;
    const url = new URL(original ? original.url : String(input));
    if (!HOSTS.has(url.hostname)) return baseFetch(input, init);
    const moved = new URL(url.pathname + url.search, target).href;
    return original ? baseFetch(new Request(moved, original), init) : baseFetch(moved, init);
  };
}

if (process.env.FAKE_CURSOR_PRELOAD === "1" && process.env.FAKE_CURSOR_URL) {
  globalThis.fetch = redirect(globalThis.fetch, process.env.FAKE_CURSOR_URL);
}

export function startFakeCursor() {
  const state = {
    seq: 0,
    tokens: new Map(), // access token -> { email, revoked }
    logins: [], // queue: email | "cancel"
  };

  function bearer(request) {
    const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const known = state.tokens.get(token);
    return known && !known.revoked ? known.email : null;
  }

  async function handle(request) {
    const path = new URL(request.url).pathname;
    if (path === "/auth/poll") {
      const login = state.logins.shift();
      if (login === undefined || login === "cancel") return new Response("denied", { status: 403 });
      const access = `cursor-access-${login}-${++state.seq}`;
      state.tokens.set(access, { email: login, revoked: false });
      return Response.json({ accessToken: access, refreshToken: `cursor-refresh-${state.seq}` });
    }
    const email = bearer(request);
    if (!email) return Response.json({ error: "unauthenticated" }, { status: 401 });
    if (path.endsWith("/GetMe")) return Response.json({ email });
    if (path.endsWith("/GetPlanInfo")) return Response.json({ planInfo: { planName: "Pro" } });
    if (path.endsWith("/AvailableModels")) return Response.json({ models: [{ name: "default", clientDisplayName: "Auto", contextTokenLimit: 200000 }] });
    if (path.endsWith("/GetUsableModels")) return Response.json({ models: [{ modelId: "default" }] });
    return Response.json({ error: `fake Cursor has no ${path}` }, { status: 404 });
  }

  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handle });
  return {
    url: `http://127.0.0.1:${server.port}`,
    state,
    stop: () => server.stop(true),
    /** Whose account a token acts as right now, or why it can't. */
    accountOf(token) {
      const known = state.tokens.get(token);
      if (!known) return "unknown";
      return known.revoked ? "revoked" : known.email;
    },
  };
}
