#!/usr/bin/env node

// Entry of the standalone `claudex-wrapped` npm package: the `wrapped` command
// alone, so `npx claudex-wrapped` works without installing claudex-switch.
import chalk from "chalk";
import { wrapped, WRAPPED_USAGE } from "./commands/wrapped";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(`
  ${chalk.bold("claudex-wrapped")} — your year in code and AI tokens, from this machine's
  Claude Code / Codex / OpenCode history and git. Nothing leaves your machine.

  ${chalk.dim("Usage:")}
    npx claudex-wrapped ${WRAPPED_USAGE.replace(/^wrapped /, "")}

  ${chalk.dim("Options:")}
    --year <yyyy>     Year to summarize (default: this year)
    --scan <dir>      Also count every git repo under <dir> (repeatable)
    --lang zh|en      Card language (default: from your system locale)
    --out <file>      Where to write the HTML report (default: a temp file)
    --no-open         Do not open the report in a browser
    --json            Print the numbers as JSON instead

  Part of claudex-switch: https://github.com/Holden-Lin/claudex-switch
`);
} else {
  await wrapped(args);
}
