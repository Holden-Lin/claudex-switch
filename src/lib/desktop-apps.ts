import { readdir } from "fs/promises";
import { join } from "path";
import { homeDir } from "./paths";

// Where the desktop apps keep what their command-line versions keep elsewhere.

/** An Electron app's data folder. */
export function appDataDir(app: string): string {
  if (process.platform === "darwin") return join(homeDir(), "Library", "Application Support", app);
  if (process.platform === "win32") return join(homeDir(), "AppData", "Roaming", app);
  return join(homeDir(), ".config", app);
}

const COWORK = "local-agent-mode-sessions";

/**
 * The Claude Code config folder of each Cowork session in the Claude app:
 * `local-agent-mode-sessions/<account>/<organization>/local_<id>/.claude`.
 */
export async function coworkConfigDirs(): Promise<string[]> {
  const list = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).map((name) => join(dir, name));
  let dirs = [join(appDataDir("Claude"), COWORK)];
  for (let depth = 0; depth < 3; depth++) dirs = (await Promise.all(dirs.map(list))).flat();
  return dirs.map((dir) => join(dir, ".claude"));
}

/** Cowork runs in a scratch folder of its own, which is no project of the user's. */
export function isCoworkFolder(cwd: string): boolean {
  return cwd.split(/[\\/]/).includes(COWORK);
}
