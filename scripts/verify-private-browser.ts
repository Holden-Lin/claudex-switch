// Do the installed login commands still open their page in a private window?
// `bun scripts/verify-private-browser.ts` (macOS). Run it before a release and
// whenever a CLI's sign-in "opens the wrong window": the fakes in tests/ cannot
// notice that a new CLI version changed how it opens a browser.
//
// It drives the same functions `add` and `refresh` use with the real claude,
// codex and opencode, in a temporary HOME, up to the moment the page would
// open. CLAUDEX_OPEN records that launch, so no window appears, nobody signs in
// and no account is read. Codex is taken one step further, through a local
// stand-in for OpenAI's sign-in service, to show that the login is saved.
// A command that opens a window by itself leaves no record and fails.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PRIVATE = /--(?:incognito|private-window|inprivate) (https?:\/\/\S+)$/m;
const jwt = (claims: object) => ["{\"alg\":\"none\"}", JSON.stringify(claims), "x"].map((part) => Buffer.from(part).toString("base64url")).join(".");

const child = process.argv[2];
if (child) {
  // The child runs inside the temporary HOME the parent made.
  if (!process.env.CLAUDEX_TEST_HOME || process.env.HOME !== process.env.CLAUDEX_TEST_HOME) throw new Error("not isolated");
  if (child === "claude") {
    await (await import("../src/providers/claude/login")).runStagedClaudeLogin();
  } else if (child === "opencode") {
    const { createOpenCodeProfileId } = await import("../src/providers/opencode/profiles");
    await (await import("../src/providers/opencode/console")).loginOpenCodeConsole(createOpenCodeProfileId());
  } else if (child === "codex") {
    const { exitCode, auth } = await (await import("../src/providers/codex/login")).runIsolatedCodexLogin();
    console.log(`RESULT ${JSON.stringify({ exitCode, account: auth?.tokens?.account_id })}`);
  }
  process.exit(0);
}

if (process.platform !== "darwin") {
  console.log("Private windows are only supported on macOS; nothing to verify.");
  process.exit(0);
}

const issuer = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const claims = { email: "verify@example.com", exp: Math.floor(Date.now() / 1000) + 3600,
      "https://api.openai.com/auth": { chatgpt_user_id: "user-verify", chatgpt_account_id: "acct-verify", chatgpt_plan_type: "plus" } };
    const { pathname } = new URL(request.url);
    if (pathname === "/oauth/token") return Response.json({ id_token: jwt(claims), access_token: jwt(claims), refresh_token: "verify" });
    // Codex looks up the signed-in workspace before it reports success.
    if (pathname.endsWith("/accounts/check")) {
      return Response.json({ accounts: [{ id: "acct-verify", structure: "personal", plan_type: "plus", name: null, profile_picture_url: null, workspace_backend_origin: "https://127.0.0.1:1", account_routing_override: "NO_CONSTRAINT" }], account_ordering: ["acct-verify"], default_account_id: "acct-verify" });
    }
    if (process.env.DEBUG) console.log(`  issuer: ${request.method} ${pathname}`);
    return Response.json({});
  },
});

async function verify(cli: string): Promise<string | null> {
  if (!Bun.which(cli)) return "skipped: not installed";
  const home = mkdtempSync(join(tmpdir(), "claudex-verify-browser-"));
  const log = join(home, "open.log");
  const recorder = join(home, "record-open");
  writeFileSync(recorder, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\n`);
  chmodSync(recorder, 0o755);
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".codex", "config.toml"), `chatgpt_base_url = "http://127.0.0.1:${issuer.port}"\n`);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, TERM: process.env.TERM, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG,
    HOME: home, CLAUDEX_TEST_HOME: home, CLAUDEX_OPEN: recorder, DISABLE_AUTOUPDATER: "1",
    CODEX_APP_SERVER_LOGIN_ISSUER: `http://127.0.0.1:${issuer.port}`,
  };
  let output = "";
  // OpenCode opens the page only when it runs on a terminal.
  const proc = Bun.spawn([process.execPath, fileURLToPath(import.meta.url), cli], {
    env, terminal: { cols: 200, rows: 40, data: (_terminal, data) => { output += Buffer.from(data).toString(); } },
  });
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 150 && !ready() && proc.exitCode === null; i += 1) await Bun.sleep(200);
    return ready();
  };
  try {
    const page = () => (existsSync(log) ? readFileSync(log, "utf-8").match(PRIVATE)?.[1] : undefined);
    if (!(await until(() => Boolean(page())))) return `FAILED: no private window was requested\n${output.slice(-800)}`;
    if (cli !== "codex") return null;
    const url = new URL(page()!);
    const callback = new URL(url.searchParams.get("redirect_uri")!);
    callback.searchParams.set("code", "verify");
    callback.searchParams.set("state", url.searchParams.get("state")!);
    await fetch(callback);
    await until(() => output.includes("RESULT "));
    const result = output.match(/RESULT (\{.*\})/)?.[1];
    return result === '{"exitCode":0,"account":"acct-verify"}' ? null : `FAILED: the login was not saved (${result})\n${output.slice(-800)}`;
  } finally {
    // Closing the terminal hangs up the login command as well.
    proc.terminal?.close();
    proc.kill();
    await proc.exited;
    await Bun.sleep(500);
    rmSync(home, { recursive: true, force: true });
  }
}

let failed = false;
for (const cli of ["claude", "codex", "opencode"]) {
  const problem = await verify(cli);
  console.log(`${cli}: ${problem ?? "private window"}`);
  failed ||= Boolean(problem?.startsWith("FAILED"));
}
issuer.stop(true);
process.exit(failed ? 1 : 0);
