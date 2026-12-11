import { describe, expect, test } from "bun:test";
import { spawnSync } from "child_process";
import { readFileSync } from "fs";
import {
  copyFile,
  mkdtemp,
  mkdir,
  rm,
  writeFile,
} from "fs/promises";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";

async function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf-8",
    env: process.env,
  });

  if (result.status !== 0) {
    throw new Error(
      `Command failed: ${command} ${args.join(" ")}\n${result.stderr || result.stdout}`,
    );
  }
}

async function writeRepoFile(
  rootDir: string,
  relativePath: string,
  content: string,
): Promise<void> {
  await mkdir(dirname(join(rootDir, relativePath)), { recursive: true });
  await writeFile(join(rootDir, relativePath), content);
}

async function initRepo(
  version: string,
): Promise<string> {
  const rootDir = await mkdtemp(
    join(tmpdir(), "claudex-switch-release-guard-"),
  );

  await run("git", ["init"], rootDir);
  await run("git", ["config", "user.name", "Test User"], rootDir);
  await run("git", ["config", "user.email", "test@example.com"], rootDir);

  await writeRepoFile(
    rootDir,
    "package.json",
    JSON.stringify({ name: "claudex-switch", version }, null, 2),
  );
  await writeRepoFile(rootDir, "src/index.ts", 'console.log("hello");\n');
  await writeRepoFile(rootDir, "Formula/claudex-switch.rb", 'class ClaudexSwitch < Formula\nend\n');

  await run("git", ["add", "."], rootDir);
  await run("git", ["commit", "-m", "initial"], rootDir);

  return rootDir;
}

function head(rootDir: string): string {
  return spawnSync("git", ["rev-parse", "HEAD"], { cwd: rootDir, encoding: "utf-8" }).stdout.trim();
}

function runGuard(rootDir: string, latestTag: string, rev?: string) {
  const scriptPath = resolve(process.cwd(), "scripts/check-release-state.sh");

  return spawnSync(
    "bash",
    rev ? [scriptPath, rev] : [scriptPath],
    {
      cwd: rootDir,
      encoding: "utf-8",
      env: {
        ...process.env,
        CLAUDEX_RELEASE_GUARD_LATEST_TAG: latestTag,
      },
    },
  );
}

describe("check-release-state.sh", () => {
  test("passes when package.json version is ahead of the latest release", async () => {
    const rootDir = await initRepo("1.1.1");

    try {
      await run("git", ["tag", "v1.1.1"], rootDir);
      await writeRepoFile(
        rootDir,
        "package.json",
        JSON.stringify({ name: "claudex-switch", version: "1.1.2" }, null, 2),
      );
      await writeRepoFile(rootDir, "src/index.ts", 'console.log("updated");\n');
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "prepare release"], rootDir);

      const result = runGuard(rootDir, "v1.1.1");

      expect(result.status).toBe(0);
      expect(result.stdout).toContain("release prep looks intentional");
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("fails when main is ahead of the latest release without a version bump", async () => {
    const rootDir = await initRepo("1.1.1");

    try {
      await run("git", ["tag", "v1.1.1"], rootDir);
      await writeRepoFile(rootDir, "src/index.ts", 'console.log("updated");\n');
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "feature"], rootDir);

      const result = runGuard(rootDir, "v1.1.1");

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Unreleased files since v1.1.1");
      expect(result.stderr).toContain("src/index.ts");
      expect(result.stderr).toContain("Bump package.json and publish a new release tag");
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("ignores the workflow-generated Homebrew formula commit", async () => {
    const rootDir = await initRepo("1.1.1");

    try {
      await run("git", ["tag", "v1.1.1"], rootDir);
      await writeRepoFile(
        rootDir,
        "Formula/claudex-switch.rb",
        'class ClaudexSwitch < Formula\n  version "1.1.2"\nend\n',
      );
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "release formula"], rootDir);

      const result = runGuard(rootDir, "v1.1.1");

      expect(result.status).toBe(0);
      expect(result.stdout).toContain("main matches the latest release");
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("checks the commit it is given, not the working tree or HEAD", async () => {
    const rootDir = await initRepo("1.1.1");

    try {
      await run("git", ["tag", "v1.1.1"], rootDir);
      await writeRepoFile(rootDir, "src/index.ts", 'console.log("updated");\n');
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "feature"], rootDir);
      const unbumped = head(rootDir);
      await writeRepoFile(
        rootDir,
        "package.json",
        JSON.stringify({ name: "claudex-switch", version: "1.1.2" }, null, 2),
      );
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "release: v1.1.2"], rootDir);

      const bad = runGuard(rootDir, "v1.1.1", unbumped);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("Bump package.json and publish a new release tag");
      const good = runGuard(rootDir, "v1.1.1", head(rootDir));
      expect(good.status).toBe(0);
      expect(good.stdout).toContain("release prep looks intentional");
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });
});

describe("pre-push hook", () => {
  const ZERO = "0".repeat(40);

  async function hookRepo(bunVersion: string): Promise<string> {
    const rootDir = await initRepo("1.1.1");
    for (const file of [".githooks/pre-push", "scripts/pre-push-check.sh", "scripts/check-release-state.sh"]) {
      await mkdir(dirname(join(rootDir, file)), { recursive: true });
      await copyFile(resolve(process.cwd(), file), join(rootDir, file));
    }
    await writeRepoFile(rootDir, ".bun-version", `${bunVersion}\n`);
    await run("git", ["add", "."], rootDir);
    await run("git", ["commit", "-m", "hook"], rootDir);
    await run("git", ["tag", "v1.1.1"], rootDir);
    return rootDir;
  }

  function push(rootDir: string, remoteRef: string, sha: string) {
    return spawnSync("sh", [".githooks/pre-push", "origin", "unused"], {
      cwd: rootDir,
      encoding: "utf-8",
      input: `refs/heads/topic ${sha} ${remoteRef} ${ZERO}\n`,
      env: { ...process.env, CLAUDEX_RELEASE_GUARD_LATEST_TAG: "v1.1.1" },
    });
  }

  test("refuses a push to main that changes code without a version bump; other branches pass", async () => {
    const rootDir = await hookRepo(Bun.version);

    try {
      await writeRepoFile(rootDir, "src/index.ts", 'console.log("updated");\n');
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "feature"], rootDir);

      const main = push(rootDir, "refs/heads/main", head(rootDir));
      expect(main.status).toBe(1);
      expect(main.stderr).toContain("would turn main CI red (release:guard)");
      expect(push(rootDir, "refs/heads/feature", head(rootDir)).status).toBe(0);

      await writeRepoFile(
        rootDir,
        "package.json",
        JSON.stringify({ name: "claudex-switch", version: "1.1.2" }, null, 2),
      );
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "release: v1.1.2"], rootDir);
      const bumped = push(rootDir, "refs/heads/main", head(rootDir));
      expect(bumped.status).toBe(0);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  test("refuses a push to main from a Bun other than the one CI runs", async () => {
    const rootDir = await hookRepo("0.0.1");

    try {
      await writeRepoFile(
        rootDir,
        "package.json",
        JSON.stringify({ name: "claudex-switch", version: "1.1.2" }, null, 2),
      );
      await run("git", ["add", "."], rootDir);
      await run("git", ["commit", "-m", "release: v1.1.2"], rootDir);

      const result = push(rootDir, "refs/heads/main", head(rootDir));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`local Bun is ${Bun.version}, CI runs 0.0.1`);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });
});

describe("release workflow", () => {
  test("queues every pending tag instead of replacing it", () => {
    // Releases share one concurrency group because each updates Formula on main.
    // GitHub's default queue (`single`) cancels a pending release when the next
    // tag arrives, so that tag would never be published.
    const workflow = readFileSync(resolve(process.cwd(), ".github/workflows/release.yml"), "utf8");
    const block = workflow.match(/^concurrency:\n((?:[ \t]+.*\n)+)/m)?.[1] ?? "";
    expect(block).toMatch(/^\s+group: release$/m);
    expect(block).toMatch(/^\s+queue: max$/m);
    expect(block).not.toMatch(/cancel-in-progress: true/);
  });
});
