import { spawnSync } from "child_process";
import { platform } from "os";
import { join } from "path";
import { tmpdir } from "os";
import { mkdirSync, writeFileSync, unlinkSync, rmdirSync } from "fs";

// CLAUDEX_OPEN replaces macOS's `open`, so tests and
// scripts/verify-private-browser.ts can record a launch instead of making it.
const MACOS_OPEN_PRIVATE = `OPEN="\${CLAUDEX_OPEN:-/usr/bin/open}"
open_private() {
  if [ -d "/Applications/Google Chrome.app" ]; then
    "$OPEN" -na "Google Chrome" --args --incognito "$1"
  elif [ -d "/Applications/Firefox.app" ]; then
    "$OPEN" -na "Firefox" --args --private-window "$1"
  elif [ -d "/Applications/Microsoft Edge.app" ]; then
    "$OPEN" -na "Microsoft Edge" --args --inprivate "$1"
  else
    "$OPEN" "$1"
  fi
}
`;

const MACOS_SCRIPT = `#!/bin/bash
${MACOS_OPEN_PRIVATE}open_private "$1"
`;

// Only login commands run with this shim on PATH, so every web page they open
// is a sign-in page. A list of known sign-in hosts went stale (Google's was
// missing, so Antigravity logins opened in the normal window).
const MACOS_OPEN_SHIM = `#!/bin/bash
${MACOS_OPEN_PRIVATE}for arg in "$@"; do
  case "$arg" in
    https://*) open_private "$arg"; exit $? ;;
  esac
done
exec "$OPEN" "$@"
`;

/**
 * Create a temporary script that opens URLs in a private/incognito window.
 * Returns the script path (set it as the BROWSER env var), or null on
 * unsupported platforms.
 */
export function createPrivateBrowserScript(): string | null {
  if (platform() !== "darwin") return null;

  const path = join(tmpdir(), `claudex-private-browser-${process.pid}.sh`);
  writeFileSync(path, MACOS_SCRIPT, { mode: 0o755 });
  return path;
}

export function cleanupBrowserScript(path: string | null): void {
  if (!path) return;
  try {
    unlinkSync(path);
  } catch {}
}

/**
 * Create a temp directory with an `open` shim that redirects auth URLs
 * to an incognito window. Returns the directory path to prepend to PATH,
 * or null on unsupported platforms.
 */
export function createOpenShimDir(): string | null {
  if (platform() !== "darwin") return null;

  const dir = join(tmpdir(), `claudex-open-shim-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "open"), MACOS_OPEN_SHIM, { mode: 0o755 });
  return dir;
}

export function cleanupOpenShimDir(dir: string | null): void {
  if (!dir) return;
  try {
    unlinkSync(join(dir, "open"));
    rmdirSync(dir);
  } catch {}
}

function getBrowserOpenCommand(
  url: string,
): { command: string; args: string[] } | null {
  switch (platform()) {
    case "darwin":
      return { command: "open", args: [url] };
    case "linux":
      return { command: "xdg-open", args: [url] };
    case "win32":
      return { command: "cmd", args: ["/c", "start", "", url] };
    default:
      return null;
  }
}

export function openExternalUrl(
  url: string,
  privateWindow = false,
): boolean {
  const browserScript = privateWindow ? createPrivateBrowserScript() : null;
  const openCommand = browserScript
    ? { command: browserScript, args: [url] }
    : getBrowserOpenCommand(url);

  if (!openCommand) return false;

  try {
    const result = spawnSync(openCommand.command, openCommand.args, {
      stdio: "ignore",
    });
    return result.status === 0 && !result.error;
  } catch {
    return false;
  } finally {
    cleanupBrowserScript(browserScript);
  }
}
