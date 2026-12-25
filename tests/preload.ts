import { spawnSync } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { mock } from "bun:test";
import * as os from "os";

const testHome = mkdtempSync(join(tmpdir(), "claudex-switch-test-home-"));

process.env.HOME = testHome;
process.env.USERPROFILE = testHome;
process.env.CLAUDEX_TEST_HOME = testHome;
// OpenCode v2 uses XDG roots and can resolve them before a test resets HOME.
// Keep every path inside the temporary fixture directory as well.
process.env.XDG_CONFIG_HOME = join(testHome, ".config");
process.env.XDG_DATA_HOME = join(testHome, ".local", "share");
process.env.XDG_STATE_HOME = join(testHome, ".local", "state");
process.env.XDG_CACHE_HOME = join(testHome, ".cache");
process.env.NO_COLOR = "1";
// A suite started from inside a `<alias> --run` shell inherits that alias's
// private store; no test may see it unless it sets it itself.
// Likewise the model and context settings of the Claude Code session it runs
// in, and the GIT_DIR a git hook exports (the suite's throwaway repositories
// would write to this one).
for (const key of Object.keys(process.env)) {
  if (/^(CLAUDE_|ANTHROPIC_|GIT_)/.test(key)) delete process.env[key];
}
// Running from inside an OpenCode `<alias> --run` shell inherits that alias's
// OPENCODE_DB / config / models path; CI starts clean, so clear them here too.
// A surrounding Codex agent can pass its real history directory into a test.
delete process.env.CODEX_HOME;
for (const key of Object.keys(process.env)) {
  if (key.startsWith("OPENCODE")) delete process.env[key];
}
// The macOS Keychain is not scoped by HOME: any test that reaches
// credentials.ts without CLAUDEX_FORCE_FILE_CREDENTIALS=1 would read or write
// the developer's real "Claude Code-credentials" item. Put a `security` that
// keeps items inside the test HOME first on PATH for the whole suite.
process.env.PATH = `${join(import.meta.dir, "fixtures", "keychain-shim")}:${process.env.PATH ?? ""}`;

// No test may open a browser window on the developer's screen; a test that
// cares reads what would have been opened from $CLAUDEX_TEST_HOME/open.log.
process.env.CLAUDEX_OPEN = join(import.meta.dir, "fixtures", "record-open");

// Everything above only protects the suite if a child process started without
// an explicit `env` (as src/ starts `security`, `which`, `codex`, …) sees these
// runtime changes. Bun 1.3.5 hands such children the environment the test
// process started with: `security` is then the real one (macOS Keychain) and
// the fake CLIs that tests put first on PATH are never found, so flows hang on
// an interactive prompt. Refuse to run on such a runtime before any test does.
const probe = spawnSync("sh", ["-c", 'printf "%s\\n%s" "$CLAUDEX_TEST_HOME" "$(command -v security)"'], { encoding: "utf-8" });
const [childHome, childSecurity] = (probe.stdout ?? "").split("\n");
if (childHome !== testHome || childSecurity !== join(import.meta.dir, "fixtures", "keychain-shim", "security")) {
  rmSync(testHome, { recursive: true, force: true });
  // Exit, not throw: Bun 1.3.5 reports a throwing preload and then runs the tests
  // anyway, against the real HOME, Keychain and browser.
  console.error(
    `tests/preload.ts: this Bun (${Bun.version}) does not pass process.env changes to child processes ` +
    "started without an explicit env, so the test HOME and the Keychain shim would not reach them. " +
    "Run the suite with the Bun pinned in .github/workflows/ci.yml.",
  );
  process.exit(1);
}

mock.module("os", () => ({
  ...os,
  homedir: () => testHome,
}));

process.on("exit", () => {
  rmSync(testHome, { recursive: true, force: true });
});
