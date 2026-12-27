import { spawn } from "child_process";
import { createInterface } from "readline";
import { cleanupOpenShimDir, createOpenShimDir, openExternalUrl } from "../../lib/browser";
import { error, hint, info } from "../../lib/ui";
import type { CodexAuthFile } from "../../types";
import {
  APP_SERVER_OWN_GROUP,
  CODEX_APP_SERVER_INITIALIZE,
  jsonRpcErrorMessage,
  stopAppServer,
} from "./app-server";
import {
  cleanupIsolatedCodexHome,
  prepareIsolatedCodexHome,
  readIsolatedCodexAuth,
} from "./isolated-home";

const LOGIN_START_TIMEOUT_MS = 20_000;
const FILE_STORE = ["-c", 'cli_auth_credentials_store="file"'];

export interface CodexLoginResult {
  exitCode: number | null;
  auth: CodexAuthFile | null;
}

/** Codex never got as far as giving a sign-in page. */
class LoginNotStartedError extends Error {}

/** Run browser login without exposing the currently active credentials. */
export async function runIsolatedCodexLogin(): Promise<CodexLoginResult> {
  const codexHome = await prepareIsolatedCodexHome();
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: codexHome };
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  delete env.CODEX_ACCESS_TOKEN;

  try {
    let exitCode: number | null;
    try {
      exitCode = await loginInPrivateWindow(env);
    } catch (err) {
      if (!(err instanceof LoginNotStartedError)) throw err;
      // Signing in matters more than the private window, but say it is lost:
      // a normal window may silently reuse another account's session.
      info(`Codex could not start a private-window login (${err.message}); using codex login.`);
      hint("This may open your normal browser window: check which account it signs in.");
      exitCode = await loginWithCodexCommand(env);
    }
    const auth = exitCode === 0
      ? await readIsolatedCodexAuth(codexHome)
      : null;
    return { exitCode, auth };
  } finally {
    await cleanupIsolatedCodexHome(codexHome);
  }
}

// `codex login` opens the default browser through the macOS API (webbrowser
// crate; checked on 0.172-0.174), so neither BROWSER nor an `open` on PATH can
// make it a private window. The App Server runs the same login but hands the
// page's URL to its client, which is this process.
function loginInPrivateWindow(env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const proc = spawn("codex", ["app-server", ...FILE_STORE], {
      stdio: ["pipe", "pipe", "ignore"],
      env,
      detached: APP_SERVER_OWN_GROUP,
    });
    const { stdin, stdout } = proc;
    if (!stdin || !stdout) {
      void stopAppServer(proc).then(() =>
        reject(new LoginNotStartedError("Codex App Server did not expose stdio")));
      return;
    }

    let loginId: string | null = null;
    let settled = false;
    const lines = createInterface({ input: stdout });
    const settle = (action: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.off("SIGINT", cancel);
      lines.close();
      stdin.end();
      // The caller reads auth.json and removes the home once this settles.
      void stopAppServer(proc).then(action);
    };
    const finish = (code: number): void => settle(() => resolve(code));
    const notStarted = (message: string): void =>
      settle(() => reject(new LoginNotStartedError(message)));
    // Handled here so the temporary CODEX_HOME is still removed.
    const cancel = (): void => finish(130);
    process.on("SIGINT", cancel);
    const timer = setTimeout(() => notStarted("no reply from Codex App Server"), LOGIN_START_TIMEOUT_MS);
    const send = (message: Record<string, unknown>): void => {
      stdin.write(`${JSON.stringify(message)}\n`);
    };

    stdin.on("error", () => {}); // reported by "close"
    proc.on("error", (err) => notStarted(err.message));
    proc.on("close", (code) => {
      if (loginId === null) notStarted(`Codex App Server exited (${code ?? "signal"})`);
      else finish(code || 1);
    });

    lines.on("line", (line) => {
      let message: Record<string, any>;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if ((message.id === 0 || message.id === 1) && message.error) {
        notStarted(jsonRpcErrorMessage(message.error));
      } else if (message.id === 0) {
        send({ method: "initialized" });
        send({ id: 1, method: "account/login/start", params: { type: "chatgpt" } });
      } else if (message.id === 1) {
        const { authUrl, loginId: id } = message.result ?? {};
        if (typeof authUrl !== "string" || typeof id !== "string") {
          notStarted("Codex App Server gave no sign-in page");
          return;
        }
        clearTimeout(timer);
        loginId = id;
        openExternalUrl(authUrl, true);
        info("Sign in to Codex in the private browser window. If it did not open, visit:");
        console.log(`\n${authUrl}\n`);
      } else if (message.method === "account/login/completed" && message.params?.loginId === loginId) {
        if (!message.params.success && message.params.error) error(String(message.params.error));
        finish(message.params.success ? 0 : 1);
      }
    });

    send(CODEX_APP_SERVER_INITIALIZE);
  });
}

async function loginWithCodexCommand(env: NodeJS.ProcessEnv): Promise<number | null> {
  const shimDir = createOpenShimDir();
  try {
    const proc = spawn("codex", ["login", ...FILE_STORE], {
      stdio: "inherit",
      env: shimDir ? { ...env, PATH: `${shimDir}:${env.PATH}` } : env,
    });
    return await new Promise<number | null>((resolve, reject) => {
      proc.on("close", resolve);
      proc.on("error", reject);
    });
  } finally {
    cleanupOpenShimDir(shimDir);
  }
}
