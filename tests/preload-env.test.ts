import { expect, test } from "bun:test";
import { spawnSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Inside a git hook or a Claude Code session the suite inherits settings that
// would point its throwaway repositories at the real one or change defaults.
test("the suite drops git-hook and Claude Code session settings", () => {
  const dir = mkdtempSync(join(tmpdir(), "preload-env-"));
  try {
    const probe = join(dir, "probe.test.ts");
    writeFileSync(
      probe,
      'import { expect, test } from "bun:test";\n' +
        'test("clean", () => { expect(process.env.GIT_DIR).toBeUndefined(); expect(process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined(); });\n',
    );
    const run = spawnSync(process.execPath, ["test", "--preload", join(import.meta.dir, "preload.ts"), probe], {
      cwd: dir,
      encoding: "utf-8",
      env: { ...process.env, GIT_DIR: join(dir, "real.git"), CLAUDE_CODE_AUTO_COMPACT_WINDOW: "1" },
    });
    expect(run.stderr).toContain("1 pass");
    expect(run.status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
