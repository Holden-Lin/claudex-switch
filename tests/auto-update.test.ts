import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import packageJson from "../package.json";
import {
  checkForLatestUpdate,
  compareVersions,
  detectInstallMethod,
  extractVersionFromReleaseUrl,
  fetchLatestReleaseVersion,
  getVersionCheck,
  installLatestUpdate,
  runAutoUpdateIfNeeded,
} from "../src/lib/update";

describe("auto update", () => {
  test("compares semantic versions correctly", () => {
    expect(compareVersions("1.2.0", "1.1.9")).toBe(1);
    expect(compareVersions("1.1.1", "v1.1.1")).toBe(0);
    expect(compareVersions("1.1.0", "1.1.1")).toBe(-1);
  });

  test("extracts release versions from redirect URLs", () => {
    expect(
      extractVersionFromReleaseUrl(
        "https://github.com/Holden-Lin/claudex-switch/releases/tag/v1.2.3",
      ),
    ).toBe("1.2.3");
    expect(
      extractVersionFromReleaseUrl(
        "https://github.com/Holden-Lin/claudex-switch/releases/latest",
      ),
    ).toBeNull();
    expect(
      extractVersionFromReleaseUrl(
        "https://github.com/Holden-Lin/claudex-switch/releases/tag/v1.2.3/",
      ),
    ).toBe("1.2.3");
  });

  test("falls back to the GitHub Releases API when the redirect is unavailable", async () => {
    const requests: string[] = [];
    const latestVersion = await fetchLatestReleaseVersion(async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.startsWith("https://github.com/")) {
        throw new Error("redirect endpoint unavailable");
      }
      return {
        ok: true,
        json: async () => ({ tag_name: "v1.12.2" }),
      } as Response;
    });

    expect(latestVersion).toBe("1.12.2");
    expect(requests).toEqual([
      "https://github.com/Holden-Lin/claudex-switch/releases/latest",
      "https://api.github.com/repos/Holden-Lin/claudex-switch/releases/latest",
    ]);
  });

  test("reports when the installed version is already the latest", async () => {
    const result = await getVersionCheck(async () => packageJson.version);

    expect(result).toEqual({
      currentVersion: packageJson.version,
      latestVersion: packageJson.version,
      status: "latest",
    });
  });

  test("reports when an update is available", async () => {
    const result = await getVersionCheck(async () => "9.9.9");

    expect(result).toEqual({
      currentVersion: packageJson.version,
      latestVersion: "9.9.9",
      status: "outdated",
    });
  });

  test("reports unknown when the latest release cannot be checked", async () => {
    const result = await getVersionCheck(async () => null);

    expect(result).toEqual({
      currentVersion: packageJson.version,
      latestVersion: null,
      status: "unknown",
    });
  });

  test("detects a homebrew install from the executable path", () => {
    const commands: string[] = [];
    const method = detectInstallMethod(
      ["/opt/homebrew/bin/claudex-switch"],
      "/opt/homebrew/Cellar/claudex-switch/1.1.1/bin/claudex-switch",
      (command, args) => {
        commands.push(`${command} ${args.join(" ")}`);
        if (command === "brew") {
          return { status: 0, stdout: "/opt/homebrew\n" };
        }
        return { status: 1 };
      },
    );

    expect(method).toBe("brew");
    expect(commands).toEqual(["brew --prefix"]);
  });

  test("detects a bun install from the executable path", () => {
    const commands: string[] = [];
    const method = detectInstallMethod(
      [
        "/Users/test/.bun/bin/claudex-switch",
        "list",
      ],
      "/Users/test/.bun/bin/bun",
      (command, args) => {
        commands.push(`${command} ${args.join(" ")}`);
        if (command === "brew") {
          return { status: 1 };
        }

        if (command === "bun" && args[0] === "--version") {
          return { status: 0 };
        }

        if (command === "bun" && args.join(" ") === "pm bin -g") {
          return { status: 0, stdout: "/Users/test/.bun/bin\n" };
        }

        return { status: 1 };
      },
    );

    expect(method).toBe("bun");
    expect(commands).toEqual([
      "brew --prefix",
      "bun --version",
      "bun pm bin -g",
    ]);
  });

  test.each(["linked", "resolved", "npm"])("detects %s entrypoint ownership with Bun installed", async (entrypoint) => {
    const root = mkdtempSync(join(tmpdir(), "claudex-update-links-"));
    try {
      const bunBin = join(root, ".bun", "bin");
      const npmPrefix = join(root, ".local");
      const packageBin = join(root, ".bun", "install", "global", "node_modules", "claudex-switch", "dist", "claudex-switch.js");
      const linkedBin = join(npmPrefix, "bin", "claudex-switch");
      const npmBin = join(npmPrefix, "lib", "node_modules", "claudex-switch", "dist", "claudex-switch.js");
      mkdirSync(bunBin, { recursive: true });
      for (const file of [packageBin, npmBin]) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, "#!/usr/bin/env node\n");
      }
      mkdirSync(join(npmPrefix, "bin"), { recursive: true });
      symlinkSync("../install/global/node_modules/claudex-switch/dist/claudex-switch.js", join(bunBin, "claudex-switch"));
      symlinkSync(entrypoint === "npm" ? npmBin : join(bunBin, "claudex-switch"), linkedBin);

      const calls: string[] = [];
      const result = await checkForLatestUpdate({
        argv: ["/usr/bin/node", entrypoint === "resolved" ? packageBin : linkedBin, "update"],
        env: {},
        fetchLatestVersion: async () => "9.8.7",
        runCommand: (command, args) => {
          const call = `${command} ${args.join(" ")}`;
          calls.push(call);
          switch (call) {
            case "bun --version":
            case "npm --version": return { status: 0 };
            case "bun pm bin -g": return { status: 0, stdout: `${bunBin}\n` };
            case "npm prefix -g": return { status: 0, stdout: `${npmPrefix}\n` };
            case "npm root -g": return { status: 0, stdout: `${npmPrefix}/lib/node_modules\n` };
            default: return { status: 1 };
          }
        },
      });

      if (entrypoint === "npm") {
        expect(result.status).toBe("unsupported");
        expect(result).toHaveProperty("unsupportedInstallMethod", "npm");
      } else {
        expect(result.status).toBe("available");
        expect(result).toHaveProperty("installMethod", "bun");
        expect(calls.some((call) => call.startsWith("npm "))).toBe(false);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("does not mis-detect bun when the executable path is outside bun", () => {
    const method = detectInstallMethod(
      [
        "/opt/homebrew/bin/node",
        "/Users/test/.nvm/versions/node/v20.9.0/lib/node_modules/claudex-switch/dist/claudex-switch.js",
      ],
      "/opt/homebrew/Cellar/node/24.0.0/bin/node",
      (command, args) => {
        if (command === "brew") {
          return { status: 0, stdout: "/opt/homebrew\n" };
        }

        if (command === "bun" && args[0] === "--version") {
          return { status: 0 };
        }

        if (command === "bun" && args.join(" ") === "pm bin -g") {
          return { status: 0, stdout: "/Users/test/.bun/bin\n" };
        }

        return { status: 1 };
      },
    );

    expect(method).toBeNull();
  });

  test("reports npm installs as unsupported", async () => {
    const calls: string[] = [];

    const result = await checkForLatestUpdate({
      argv: ["/Users/test/.nvm/versions/node/v20.9.0/bin/claudex-switch", "update"],
      env: {},
      execPath: "/Users/test/.nvm/versions/node/v20.9.0/bin/node",
      fetchLatestVersion: async () => "9.8.7",
      runCommand: (command, args) => {
        calls.push(`${command} ${args.join(" ")}`);

        if (command === "brew") {
          return { status: 1 };
        }

        if (command === "bun" && args[0] === "--version") {
          return { status: 1 };
        }

        if (command === "npm" && args[0] === "--version") {
          return { status: 0 };
        }

        if (command === "npm" && args.join(" ") === "prefix -g") {
          return { status: 0, stdout: "/Users/test/.nvm/versions/node/v20.9.0\n" };
        }

        if (command === "npm" && args.join(" ") === "root -g") {
          return {
            status: 0,
            stdout: "/Users/test/.nvm/versions/node/v20.9.0/lib/node_modules\n",
          };
        }

        throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
      },
    });

    expect(result).toEqual({
      status: "unsupported",
      currentVersion: packageJson.version,
      latestVersion: "9.8.7",
      unsupportedInstallMethod: "npm",
    });
    expect(calls).toEqual([
      "brew --prefix",
      "bun --version",
      "npm --version",
      "npm prefix -g",
      "npm root -g",
    ]);
  });

  test("updates with bun and restarts the original command", async () => {
    const calls: string[] = [];

    const result = await runAutoUpdateIfNeeded({
      argv: ["/Users/test/.bun/bin/claudex-switch", "list"],
      env: {},
      execPath: "/Users/test/.bun/bin/bun",
      fetchLatestVersion: async () => "9.8.7",
      runCommand: (command, args, options) => {
        calls.push(`${command} ${args.join(" ")}`);

        if (command === "brew") {
          return { status: 1 };
        }

        if (
          command === "bun" &&
          args[0] === "--version"
        ) {
          return { status: 0 };
        }

        if (command === "bun" && args.join(" ") === "pm bin -g") {
          return { status: 0, stdout: "/Users/test/.bun/bin\n" };
        }

        if (command === "bun" && args.join(" ") === "remove -g claudex-switch") {
          expect(options?.env?.CLAUDEX_SKIP_AUTO_UPDATE).toBe("1");
          return { status: 0 };
        }

        if (command === "bun" && args[0] === "install") {
          expect(options?.env?.CLAUDEX_SKIP_AUTO_UPDATE).toBe("1");
          return { status: 0 };
        }

        if (command === "/Users/test/.bun/bin/claudex-switch") {
          expect(options?.env?.CLAUDEX_SKIP_AUTO_UPDATE).toBe("1");
          expect(args).toEqual(["list"]);
          return { status: 0 };
        }

        throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
      },
    });

    expect(result).toEqual({ action: "restart", exitCode: 0 });
    expect(calls).toEqual([
      "brew --prefix",
      "bun --version",
      "bun pm bin -g",
      "bun --version",
      "bun remove -g claudex-switch",
      "bun install -g git+https://github.com/Holden-Lin/claudex-switch.git#v9.8.7",
      "/Users/test/.bun/bin/claudex-switch list",
    ]);
  });

  test.each([["1.2.9", false], ["1.3.5", true], ["1.4.0", true], ["", true]])("bun %p: update allowed = %p, and a refusal removes nothing", (version, allowed) => {
    const calls: string[] = [];
    const result = installLatestUpdate({
      status: "available", currentVersion: "1.0.0", latestVersion: "9.8.7", installMethod: "bun",
      argv: [], env: {}, execPath: "node",
      runCommand: (command, args) => {
        calls.push(`${command} ${args[0]}`);
        return { status: 0, stdout: args[0] === "--version" ? `${version}\n` : "" };
      },
    });
    expect(result.ok).toBe(allowed);
    expect(calls).toEqual(allowed ? ["bun --version", "bun remove", "bun install"] : ["bun --version"]);
  });

  test("manual update ignores the auto-update disable env flag", async () => {
    const calls: string[] = [];

    const available = await checkForLatestUpdate(
      {
        argv: ["/Users/test/.bun/bin/claudex-switch", "update"],
        env: { CLAUDEX_DISABLE_AUTO_UPDATE: "1" },
        execPath: "/Users/test/.bun/bin/bun",
        fetchLatestVersion: async () => "9.8.7",
        runCommand: (command, args, options) => {
          calls.push(`${command} ${args.join(" ")}`);

          if (command === "brew") {
            return { status: 1 };
          }

          if (command === "bun" && args[0] === "--version") {
            return { status: 0 };
          }

          if (command === "bun" && args.join(" ") === "pm bin -g") {
            return { status: 0, stdout: "/Users/test/.bun/bin\n" };
          }

          if (command === "bun" && args.join(" ") === "remove -g claudex-switch") {
            expect(options?.env?.CLAUDEX_SKIP_AUTO_UPDATE).toBe("1");
            expect(options?.env?.CLAUDEX_DISABLE_AUTO_UPDATE).toBe("1");
            return { status: 0 };
          }

          if (command === "bun" && args[0] === "install") {
            expect(options?.env?.CLAUDEX_SKIP_AUTO_UPDATE).toBe("1");
            expect(options?.env?.CLAUDEX_DISABLE_AUTO_UPDATE).toBe("1");
            return { status: 0 };
          }

          throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
        },
      },
      { respectDisableEnv: false },
    );

    expect(available.status).toBe("available");

    if (available.status !== "available") {
      throw new Error(`Expected available update, received ${available.status}`);
    }

    const installed = installLatestUpdate(available);

    expect(installed.ok).toBe(true);
    expect(installed.env.CLAUDEX_SKIP_AUTO_UPDATE).toBe("1");
    expect(calls).toEqual([
      "brew --prefix",
      "bun --version",
      "bun pm bin -g",
      "bun --version",
      "bun remove -g claudex-switch",
      "bun install -g git+https://github.com/Holden-Lin/claudex-switch.git#v9.8.7",
    ]);
  });

  test("continues when auto update is disabled", async () => {
    const result = await runAutoUpdateIfNeeded({
      env: { CLAUDEX_DISABLE_AUTO_UPDATE: "1" },
      fetchLatestVersion: async () => {
        throw new Error("should not fetch");
      },
    });

    expect(result).toEqual({ action: "continue" });
  });
});
