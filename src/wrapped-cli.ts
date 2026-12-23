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
  Made from this machine's Claude Code / Codex / OpenCode / Antigravity /
  Cursor / CodeBuddy history and git.
  Nothing leaves your machine.

  ${chalk.dim("Usage:")}
    ${WRAPPED_COMMAND} ${WRAPPED_USAGE.replace(/^wrapped /, "")}

  ${chalk.dim("Options:")}
    --year <yyyy>        Year to summarize (default: this year)
    --scan <dir>         Also count every git repo under <dir> (repeatable)
    --lang zh|en|ja      Language (default: from your system locale)
    --out <file>         Where to write the HTML report (default: a temp file)
    --no-open            Do not open the report in a browser
    --json               Print the numbers as JSON instead

  ${chalk.dim("Share cards as images (no browser window; for agents and remote shells):")}
    --png [dir]          Save the recommended cards as PNG, with the report page,
                         share.txt and summary.json beside them
    --all                Also save every story card
    --template <id>      tokens, conductor, solo, engineer, growth, efficiency, fun, cluster, starter
    --theme <t>          classic, mono, festive        --ratio 1:1|4:5|9:16
    --note <text>        Your own remark on the figures, on the cover and in the notes
    --nick <name>        Name on the card              --qr  Add a "make yours" QR code
    --show-projects      Allow project names on cards  --show-phrase  Allow your catchphrase
    --private            Never project names or phrases (the default)

  ${chalk.dim("Several machines:")}
    --export <file>      Save this machine's figures to merge elsewhere ("-" for stdout)
    --import <file>      Merge another machine's export (repeatable)
    --host <name>        Read another machine over SSH you already use (repeatable)
    --multi              Pick machines from Tailscale and ~/.ssh/config
    --serve              Show the report on your phone through Tailscale (private, temporary)

  ${BRAND} switches accounts and shows quotas for Claude Code, Codex and OpenCode.
  Installed it? The same report is \`${INSTALLED_COMMAND}\`.
  ${REPO_URL}
`);
} else {
  await wrapped(args, "npx");
}
