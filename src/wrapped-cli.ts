#!/usr/bin/env node

// Entry of the standalone `@claudex-switch/wrapped` npm package: the `wrapped`
// command alone, so `npx @claudex-switch/wrapped` works without installing claudex-switch.
import chalk from "chalk";
import { wrapped, WRAPPED_USAGE } from "./commands/wrapped";
import { BRAND, INSTALLED_COMMAND, REPO_URL, WRAPPED_COMMAND } from "./lib/wrapped/brand";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(`
  ${chalk.bold(`${BRAND} Wrapped`)} — your year of coding with AI, as shareable cards.
  Made from this machine's Claude Code / Codex / OpenCode history and git.
  Nothing leaves your machine.

  ${chalk.dim("Usage:")}
    ${WRAPPED_COMMAND} ${WRAPPED_USAGE.replace(/^wrapped /, "")}

  ${chalk.dim("Options:")}
    --year <yyyy>     Year to summarize (default: this year)
    --scan <dir>      Also count every git repo under <dir> (repeatable)
    --lang zh|en      Card language (default: from your system locale)
    --out <file>      Where to write the HTML report (default: a temp file)
    --no-open         Do not open the report in a browser
    --json            Print the numbers as JSON instead

  ${BRAND} switches accounts and shows quotas for Claude Code, Codex and OpenCode.
  Installed it? The same report is \`${INSTALLED_COMMAND}\`.
  ${REPO_URL}
`);
} else {
  await wrapped(args, "npx");
}
