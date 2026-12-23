#!/usr/bin/env node

import { getProfileData } from "./providers/claude/profiles";
import chalk from "chalk";
import { aliasSection } from "./lib/account-display";
import { select } from "@inquirer/prompts";
import { existsSync, readFileSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import { loadAliases, findAlias } from "./alias/store";
import { readState } from "./providers/claude/profiles";
import { loadRegistry } from "./providers/codex/registry";
import { readOpenCodeState } from "./providers/opencode/profiles";
import { add } from "./commands/add";
import { use } from "./commands/use";
import { isRunFlag, isCliproxyRunInvocation, runAliasSession } from "./commands/run";
import { isAntigravityName, isSubscriptionName } from "./commands/cliproxy";
import { readManagedCLIProxyAPIEmail, runManagedSubscriptionProxy } from "./providers/cliproxyapi/managed";
import { list, refreshUsageCache, type ListOptions } from "./commands/list";
import { refreshActivityCache } from "./lib/activity";
import { captureUsage } from "./lib/usage-ledger";
import { remove } from "./commands/remove";
import { rename } from "./commands/rename";
import { purge } from "./commands/purge";
import { current } from "./commands/current";
import { importAccounts } from "./commands/import";
import { refresh } from "./commands/refresh";
import { model } from "./commands/model";
import { version } from "./commands/version";
import { update } from "./commands/update";
import { syncCheck } from "./commands/sync-check";
import { webconfig } from "./commands/webconfig";
import { doctor } from "./commands/doctor";
import { wrapped } from "./commands/wrapped";
import { WRAPPED_COMMAND } from "./lib/wrapped/brand";
import { blank, error, hint } from "./lib/ui";
import { runAutoUpdateIfNeeded } from "./lib/update";

const HELP = `
  ${chalk.bold("claudex-switch")} — Manage Claude Code, Codex, and OpenCode accounts

  ${chalk.dim("Usage:")}
    claudex-switch                     Interactive account picker
    claudex-switch <alias>             Switch to an account
    claudex-switch <alias> --run [--model <model> [effort]] [--attribution-header <true|false>] [--autoreview <on|off>] [args...]  Switch, save the selected model, and run (Codex defaults to --approve-for-me)
    claudex-switch <alias> --run  Start the native CLI with this alias's login (AGY / Cursor / WorkBuddy through CodeBuddy supported)
    claudex-switch <alias> --run --cliproxy claudecode [--model <model>]  Run Claude Code on Codex / OpenCode Go, agy, workbuddy, workbuddy-ai or cursor
    claudex-switch <alias> cc [args...]  Same as '<alias> --run --cliproxy claudecode'
    claudex-switch add <alias>         Add a new account
    claudex-switch use <alias>         Switch to an account
    claudex-switch use <alias> --force  Switch Codex even while a default-account --run session is open (that session follows the switch)
    claudex-switch list [--json] [--no-usage] [--cached]  List accounts with remaining quota (--cached: instant, for shell startup)
    claudex-switch rename <from> <to>  Rename an alias
    claudex-switch model <alias> <model>  Update an account's default model (Claude: 5.6, sonnet5, fable; Codex: astra → gpt-6.3-astra, sol → gpt-6.2-sol, terra → gpt-6.1-terra, luna; OpenCode: provider/model)
    claudex-switch remove <alias>      Remove an alias only
    claudex-switch purge <alias>       Delete an account and all linked aliases
    claudex-switch refresh <alias> [--cliproxy claudecode]  Refresh a login (AGY defaults to native)
    claudex-switch doctor <alias> [--live] [--restart] [--binary <path>]  Check or update this account's local provider proxy (Antigravity / WorkBuddy / Cursor)
    claudex-switch webconfig [--port <n>] [--no-open]  Open the local config UI
    claudex-switch current             Show active accounts
    claudex-switch wrapped [--year <yyyy>] [--scan <dir>] [--lang zh|en] [--out <file>] [--no-open] [--json]  Your year in AI coding as shareable cards (also: ${WRAPPED_COMMAND})
    claudex-switch import              Import existing accounts
    claudex-switch update              Upgrade to the latest release
    claudex-switch sync-check [--apply] [--json] [--health]  Compare agent CLIs and model aliases with what was published
    claudex-switch sync-check --hold <cli>[@<version>] | --unhold <cli>  Keep claude, codex or opencode at one version / resume upgrades
    claudex-switch --version           Show version and auto-update to the latest release
    claudex-switch help                Show this help

  ${chalk.dim("Shortcuts:")}
    claudex-switch ls                  Same as 'list'
    claudex-switch rm <alias>          Same as 'remove'
    claudex-switch use <alias> --run [--autoreview <on|off>]  Same as '<alias> --run' (Codex defaults to --approve-for-me)
    claudex-switch -V                  Same as '--version'

  Autoreview defaults to off for Codex and OpenCode sessions; use --autoreview on to enable it for one session.
`;

function isVersionCommand(command?: string): boolean {
  return command === "--version" || command === "-V";
}

function isHelpCommand(command?: string): boolean {
  return command === "help" || command === "--help" || command === "-h";
}

function isRepoLocalEntrypoint(scriptPath?: string): boolean {
  if (!scriptPath) return false;

  const entry = resolve(scriptPath);
  const entryName = basename(entry);
  const parentName = basename(dirname(entry));

  let root: string | null = null;
  if (parentName === "src" && entryName === "index.ts") {
    root = dirname(dirname(entry));
  } else if (
    parentName === "dist" &&
    (entryName === "claudex-switch.js" || entryName === "claudex-switch")
  ) {
    root = dirname(dirname(entry));
  }

  if (!root) return false;

  const packageFile = join(root, "package.json");
  if (!existsSync(packageFile)) return false;

  try {
    const pkg = JSON.parse(readFileSync(packageFile, "utf-8")) as {
      name?: string;
    };
    return pkg.name === "claudex-switch";
  } catch {
    return false;
  }
}

function enforceRepoLocalHomeSafety(
  command?: string,
  machineReadable = false,
): void {
  if (process.env.CLAUDEX_TEST_HOME) return;
  if (process.env.CLAUDEX_ALLOW_REAL_HOME === "1") return;
  if (!isRepoLocalEntrypoint(process.argv[1])) return;
  if (isVersionCommand(command) || isHelpCommand(command)) return;
  // Read-only: it only reads logs and git history and writes the report to a temp file.
  if (command === "wrapped") return;

  if (machineReadable) {
    console.error(
      "Refusing to run repo-local claudex-switch against your real HOME. Set CLAUDEX_TEST_HOME for an isolated inventory.",
    );
  } else {
    blank();
    error("Refusing to run repo-local claudex-switch against your real HOME.");
    hint(
      `Use ${chalk.cyan("CLAUDEX_TEST_HOME=$(mktemp -d) bun ./dist/claudex-switch.js <command>")} for test data.`,
    );
    hint(
      `Set ${chalk.cyan("CLAUDEX_ALLOW_REAL_HOME=1")} only when you intentionally want to touch real account files.`,
    );
    blank();
  }
  process.exit(1);
}

function parseListOptions(args: string[]): ListOptions | null {
  let json = false;
  let usage = true;
  let cached = false;
  for (const arg of args) {
    if (arg === "--json") {
      json = true;
    } else if (arg === "--no-usage") {
      usage = false;
    } else if (arg === "--cached") {
      cached = true;
    } else {
      console.error(
        "Unsupported list option. Supported options are --json, --no-usage and --cached.",
      );
      process.exitCode = 2;
      return null;
    }
  }
  return { json, usage, cached, background: true };
}

async function interactivePicker(): Promise<void> {
  const aliasReg = await loadAliases();

  const accounts = await Promise.all(aliasReg.aliases.map(async (entry) => {
    const profile = entry.target.provider === "claude" ? await getProfileData(entry.target.profileName) : null;
    const email = profile?.type === "local-cliproxyapi" ? await readManagedCLIProxyAPIEmail(profile) : null;
    return { entry, section: await aliasSection(entry), email };
  }));
  const visibleAccounts = accounts.filter((account) => account.section !== null);

  if (visibleAccounts.length === 0) {
    blank();
    console.log(chalk.bold("  Welcome to claudex-switch"));
    blank();
    console.log(
      chalk.dim(
        `  Run ${chalk.cyan("claudex-switch import")} to import existing accounts`,
      ),
    );
    console.log(
      chalk.dim(
        `  or  ${chalk.cyan("claudex-switch add <alias>")} to add a new one`,
      ),
    );
    blank();
    return;
  }

  blank();

  // Build choices with provider info
  const claudeState = await readState();
  let codexReg = null;
  try {
    codexReg = await loadRegistry();
  } catch {
    // No codex registry
  }
  const openCodeState = await readOpenCodeState();

  const choices = visibleAccounts.map(({ entry, section, email }) => {
    let isActive = false;

    if (entry.target.provider === "claude") {
      isActive = claudeState.active === entry.target.profileName;
    } else if (entry.target.provider === "codex" && codexReg) {
      isActive = codexReg.active_account_key === entry.target.accountKey;
    } else if (entry.target.provider === "opencode") {
      isActive = openCodeState.active === entry.target.profileId;
    }

    const active = isActive ? chalk.dim(" (active)") : "";

    return {
      name: `${entry.alias}  ${section}${email ? `  ${chalk.dim(email)}` : ""}${active}`,
      value: entry.alias,
    };
  });

  const choice = await select({
    message: "Switch to account",
    choices,
  });

  await use(choice);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "__opencode-console-proxy-ensure") {
    const { ensureConsoleProxy } = await import("./providers/opencode/console-proxy");
    await ensureConsoleProxy(args[0] ?? "", args[1] ?? "");
    return;
  }
  if (command === "__opencode-console-proxy") {
    const { runConsoleProxy } = await import("./providers/opencode/console-proxy");
    await runConsoleProxy(args[0] ?? "", args[1] ?? "", args[2] === "--recover");
    return;
  }
  const shortcutIndex = command === "use" ? 1 : 0;
  if ((command === "use" || command && !["add", "model", "rename", "remove", "rm", "purge", "refresh", "doctor", "list", "ls", "webconfig", "import", "update", "sync-check", "current", "wrapped"].includes(command)) && args[shortcutIndex] === "cc") {
    args.splice(shortcutIndex, 1, "--run", "--cliproxy", "claudecode");
  }

  try {
    if (command === "-run" || args.includes("-run")) {
      error("-run is no longer supported. Use --run instead.");
      process.exitCode = 1;
      return;
    }
    const runIndex = args.findIndex(isRunFlag);
    const ownArgs = runIndex < 0 ? args : args.slice(0, runIndex);
    if (isHelpCommand(command) || ownArgs.includes("--help") || ownArgs.includes("-h")) {
      console.log(HELP);
      return;
    }
    const jsonListCommand =
      (command === "list" || command === "ls") && args.includes("--json");
    enforceRepoLocalHomeSafety(command, jsonListCommand);

    if (command === "__subscription-proxy") {
      if (args.length !== 3) throw new Error("Invalid subscription proxy arguments");
      await runManagedSubscriptionProxy(args[0]!, args[1]!, args[2]!);
      return;
    }

    if (args.includes("--autoreview") && !jsonListCommand) {
      const runFlag = command === "use" ? args[1] : args[0];
      if (!isRunFlag(runFlag)) {
        error("--autoreview can only be used with --run.");
        hint(
          `Example: ${chalk.cyan("claudex-switch cx --run --autoreview off")}`,
        );
        blank();
        process.exit(1);
      }
    }

    if (args.includes("--cliproxy") && !jsonListCommand && command !== "refresh") {
      const runFlag = command === "use" ? args[1] : args[0];
      if (!isRunFlag(runFlag)) {
        error("--cliproxy can only be used with --run.");
        hint(
          `Example: ${chalk.cyan("claudex-switch cx --run --cliproxy claudecode")}`,
        );
        blank();
        process.exit(1);
      }
    }

    if (isVersionCommand(command)) {
      const autoUpdate = await runAutoUpdateIfNeeded();
      if (autoUpdate.action === "restart") {
        process.exit(autoUpdate.exitCode);
      }

      version();
      return;
    }

    switch (command) {
      case "add":
        if (!args[0]) {
          console.error(
            chalk.red("\n  Usage: claudex-switch add <alias>\n"),
          );
          process.exit(1);
        }
        await add(args[0]);
        break;

      case "use":
        if (!args[0]) {
          console.error(
            chalk.red(
              "\n  Usage: claudex-switch use <alias> [--run [--model <model> [effort]] [--attribution-header <true|false>] [--autoreview <on|off>] [args...]]\n",
            ),
          );
          process.exit(1);
        }
        if (isRunFlag(args[1])) {
          const exitCode = await runAliasSession(args[0], args.slice(2));
          process.exit(exitCode);
        }
        const useForce = args.length === 2 && args[1] === "--force";
        if (args.length > 1 && !useForce) {
          console.error(chalk.red("\n  Usage: claudex-switch use <alias> [--force | --run [args...] | cc [args...]]\n"));
          process.exit(1);
        }
        await use(args[0], { force: useForce });
        break;

      case "list":
      case "ls":
        if (args.length === 1 && args[0] === "--refresh-cache") {
          // Internal: the detached quota / activity refresher started by `list`.
          await Promise.all([refreshUsageCache(), refreshActivityCache().catch(() => false)]);
          await captureUsage().catch(() => false);
          break;
        }
        {
          const options = parseListOptions(args);
          if (!options) break;
          try {
            await list(options);
          } catch (err) {
            if (!options.json) throw err;
            console.error("Unable to produce the requested JSON account inventory.");
            process.exitCode = 1;
          }
        }
        break;

      case "remove":
      case "rm":
        if (!args[0]) {
          console.error(
            chalk.red("\n  Usage: claudex-switch remove <alias>\n"),
          );
          process.exit(1);
        }
        await remove(args[0]);
        break;

      case "model":
        if (!args[0] || !args[1]) {
          console.error(
            chalk.red("\n  Usage: claudex-switch model <alias> <model>\n"),
          );
          process.exit(1);
        }
        // Join the remaining tokens so an unquoted trailing effort tier
        // ("model cx 4.8 max") reaches the effort guard instead of being
        // silently dropped.
        await model(args[0], args.slice(1).join(" "));
        break;

      case "rename":
        if (!args[0] || !args[1]) {
          console.error(
            chalk.red("\n  Usage: claudex-switch rename <from> <to>\n"),
          );
          process.exit(1);
        }
        await rename(args[0], args[1]);
        break;

      case "purge":
        if (!args[0]) {
          console.error(
            chalk.red("\n  Usage: claudex-switch purge <alias>\n"),
          );
          process.exit(1);
        }
        await purge(args[0]);
        break;

      case "current":
        await current();
        break;

      case "wrapped":
        await wrapped(args);
        break;

      case "refresh":
        if (!args[0] || !(args.length === 1 || args.length === 3 && args[1] === "--cliproxy" && args[2] === "claudecode")) {
          console.error(
            chalk.red("\n  Usage: claudex-switch refresh <alias> [--cliproxy claudecode]\n"),
          );
          process.exit(1);
        }
        await refresh(args[0], { cliproxy: args.length === 3 });
        break;

      case "doctor": {
        const doctorOptions: { live?: boolean; restart?: boolean; binaryPath?: string } = {};
        let validDoctorArgs = !!args[0];
        for (let i = 1; i < args.length; i += 1) {
          if (args[i] === "--live") doctorOptions.live = true;
          else if (args[i] === "--restart") doctorOptions.restart = true;
          else if (args[i] === "--binary" && !doctorOptions.binaryPath && args[i + 1] && !args[i + 1]!.startsWith("-")) {
            doctorOptions.binaryPath = args[++i];
          } else validDoctorArgs = false;
        }
        if (!validDoctorArgs) {
          console.error(
            chalk.red("\n  Usage: claudex-switch doctor <alias> [--live] [--restart] [--binary <path>]\n"),
          );
          process.exit(1);
        }
        await doctor(args[0]!, doctorOptions);
        break;
      }

      case "webconfig":
        await webconfig(args);
        break;

      case "import":
        await importAccounts();
        break;

      case "update":
        await update();
        break;

      case "sync-check":
        await syncCheck(args);
        break;

      case "help":
      case "--help":
      case "-h":
        console.log(HELP);
        break;

      case "--version":
      case "-V":
        version();
        break;

      case undefined:
        await interactivePicker();
        break;

      default: {
        // Try as alias shortcut
        const aliasReg = await loadAliases();
        const match = findAlias(aliasReg, command);
        if (match) {
          if (isRunFlag(args[0])) {
            const exitCode = await runAliasSession(command, args.slice(1));
            process.exit(exitCode);
          }
          const useForce = args.length === 1 && args[0] === "--force";
          if (args.length > 0 && !useForce) {
            console.error(chalk.red("\n  Usage: claudex-switch <alias> [--force | --run [args...] | cc [args...]]\n"));
            process.exit(1);
          }
          await use(command, { force: useForce });
        } else if (isCliproxyRunInvocation(args) || (isRunFlag(args[0]) && isSubscriptionName(command))) {
          // The alias may not exist yet: `agy`, `workbuddy` and `cursor` create
          // themselves on first use.
          // The cliproxy resolver owns that decision and its error messages.
          const exitCode = await runAliasSession(command, args.slice(1));
          process.exit(exitCode);
        } else {
          console.error(chalk.red(`\n  Unknown command: "${command}"`));
          if (isAntigravityName(command) || isSubscriptionName(command)) {
            hint(
              `Run through the proxy: ${chalk.cyan(`claudex-switch ${command} --run --cliproxy claudecode`)}`,
            );
          }
          console.log(HELP);
          process.exit(1);
        }
      }
    }
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.includes("User force closed")
    ) {
      blank();
      process.exit(0);
    }
    throw err;
  }
}

main();
