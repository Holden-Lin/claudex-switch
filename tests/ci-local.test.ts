import { describe, expect, test } from "bun:test";
import { spawnSync } from "child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";

const ROOT = resolve(import.meta.dir, "..");
const RUNTIME_SCRIPT = join(ROOT, "scripts", "run-opencode-v2-runtime-check.sh");
const CI_LOCAL = join(ROOT, "scripts", "ci-local.sh");

function makeFakeBin(dir: string, commands: Record<string, string>): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(commands)) {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  }
  return dir;
}

function runRuntimeScript(binDir: string, extraEnv: Record<string, string>, basePath = "/usr/bin:/bin") {
  return spawnSync("/bin/bash", [RUNTIME_SCRIPT], {
    cwd: ROOT,
    encoding: "utf-8",
    env: {
      ...process.env,
      PATH: `${binDir}:${basePath}`,
      ...extraEnv,
    },
  });
}

describe("local CI parity", () => {
  test("one package command runs the same checks as the workflows", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.scripts.ci).toBe("bash ./scripts/ci-local.sh");

    const workflow = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(workflow).toContain("run: bun install --frozen-lockfile");
    expect(workflow).toContain("run: bun run verify");
    expect(workflow).toContain("run: bun run release:guard");
    expect(workflow).toContain("run: bash scripts/run-opencode-v2-runtime-check.sh");
    expect(workflow).not.toContain("ghcr.io/anomalyco/opencode:");

    const local = readFileSync(CI_LOCAL, "utf8");
    for (const needle of [
      "bun install --frozen-lockfile",
      "bun run verify",
      "bun run release:guard",
      "scripts/run-opencode-v2-runtime-check.sh",
      "scripts/build-release-assets.sh",
      "scripts/render-formula.sh",
    ]) {
      expect(local).toContain(needle);
    }

    expect(workflow).toContain("workflow_dispatch:");
    const releaseWorkflow = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
    expect(releaseWorkflow).toContain("run: bun run verify");
    expect(releaseWorkflow).toContain("./scripts/build-release-assets.sh");
    expect(releaseWorkflow).toContain("./scripts/render-formula.sh");
  });

  test("runtime script runs the same offline container command and flag set as CI", () => {
    const dir = mkdtempSync(join(tmpdir(), "claudex-fake-docker-"));
    try {
      const log = join(dir, "docker.log");
      const bin = makeFakeBin(dir, {
        docker: `printf '%s\\n' "$*" >> "$DOCKER_LOG"
if [ "$1" = "run" ]; then
  echo "OpenCode V2.0.6 offline fixture passed"
fi
exit 0`,
      });
      const result = runRuntimeScript(bin, { DOCKER_LOG: log });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("OpenCode V2.0.6 offline fixture passed");
      const calls = readFileSync(log, "utf8");
      expect(calls).toContain(
        "pull --platform linux/amd64 ghcr.io/anomalyco/opencode:2.0.6@sha256:216ad0031f35d39ac7cfe4eb056af5d33c3647f4946641735c579902ecead737",
      );
      expect(calls).toContain(
        "pull --platform linux/amd64 node:24.18.0-alpine3.24@sha256:a0b9bf06e4e6193cf7a0f58816cc935ff8c2a908f81e6f1a95432d679c54fbfd",
      );
      const runLine = calls.split("\n").find((line) => line.startsWith("run ")) ?? "";
      for (const flag of [
        "--pull=never",
        "--rm",
        "--platform linux/amd64",
        "--network none",
        "--read-only",
        "--cap-drop ALL",
        "--security-opt no-new-privileges",
        "--pids-limit 128",
        "--memory 1g",
        "--cpus 2",
        `--mount type=bind,source=${ROOT},target=/workspace,readonly`,
        "--env CLAUDEX_OPENCODE_V2_NETWORK_ISOLATED=1",
        "claudex-opencode-v2-runtime:ci node scripts/verify-opencode-v2-private-store.mjs",
      ]) {
        expect(runLine).toContain(flag);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runtime script fails on a fake credential in the fixture log and on Docker pull failure", () => {
    const dir = mkdtempSync(join(tmpdir(), "claudex-fake-docker-"));
    try {
      const leakBin = join(dir, "leak");
      makeFakeBin(leakBin, {
        docker: `if [ "$1" = "run" ]; then
  echo "leaked fake-only-opencode-v2-product-alias-a-key"
fi
exit 0`,
      });
      const leak = runRuntimeScript(leakBin, {});
      expect(leak.status).toBe(1);
      expect(leak.stderr).toContain("contains a fake credential");

      const failBin = join(dir, "fail");
      makeFakeBin(failBin, { docker: "exit 7" });
      const failed = runRuntimeScript(failBin, {});
      expect(failed.status).toBe(7);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runtime script explains and runs the shared contract test when Docker is unavailable", () => {
    const dir = mkdtempSync(join(tmpdir(), "claudex-no-docker-"));
    try {
      const log = join(dir, "bun.log");
      const bin = makeFakeBin(dir, {
        bun: `printf '%s\\n' "$*" >> "$BUN_LOG"\nexit 0`,
      });
      // A minimal PATH that has no docker even on runners where /usr/bin/docker exists.
      symlinkSync("/usr/bin/dirname", join(bin, "dirname"));
      const result = runRuntimeScript(bin, { BUN_LOG: log }, "");
      expect(result.status).toBe(0);
      expect(result.stderr).toContain("Docker is not installed");
      expect(result.stderr).toContain("bash scripts/run-opencode-v2-runtime-check.sh");
      expect(readFileSync(log, "utf8").trim()).toBe("test tests/opencode-launch-contract.test.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
