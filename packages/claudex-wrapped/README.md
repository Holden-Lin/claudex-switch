# Claudex Switch Wrapped

Your year of coding with AI, as shareable cards. One command:

```sh
npx @claudex-switch/wrapped
```

Generated locally · no sign-up · your coding history never leaves your machine.

<p>
  <img src="https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/docs/images/wrapped/wrapped-en-cover.jpg" width="31%" alt="Wrapped cover: lines of code, tokens, active days">
  <img src="https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/docs/images/wrapped/wrapped-en-autonomy.jpg" width="31%" alt="A finding: one prompt from you, 12 steps from your AI">
  <img src="https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/docs/images/wrapped/wrapped-en-persona.jpg" width="31%" alt="Your card: your title for the year and key figures">
</p>
<sub>Sample data, not a real person's year.</sub>

It opens a deck of cards in your browser, one finding each: your code burst month, which tool and model carried your tokens, your main project, how many steps your AI takes per prompt, how many agents you ran at once, when you and your agents work, your phrase of the year, your most extreme days, and a name card with your title for the year. Every card is 1080×1350 and saves as a PNG. There is a switch to hide project names, and a button that copies a ready-made post with your top three figures.

## Privacy

- Reads only what is already on your machine. Nothing is uploaded, and the report page makes no network requests.
- Does not read credentials or API keys.
- Cards and the share text never show local paths or full prompts. Project and file names appear on a few cards, and the switch hides them. Phrases appear only if they are 12 characters or fewer and you used them at least 3 times.

## What it can see

Each tool keeps its own history, and the report says which dates each figure covers:

| Source | Kept on disk |
|---|---|
| git | full history |
| Codex | thread database, all threads |
| OpenCode | its database, all sessions |
| Claude Code | session logs for 30 days by default (`cleanupPeriodDays`); prompt history longer |

A repo counts when one of the tools worked in it or Claude Code opened it. Add `--scan ~/code` to count every repo under a folder.

Lines are counted on local and remote branches, once per change. A rebased or cherry-picked copy counts once. Backup refs and stashes do not count. Generated output, single files over 2,000 lines and bulk commits over 10,000 lines are left out.

## Options

```
--year <yyyy>   Year to summarize (default: this year)
--scan <dir>    Also count every git repo under <dir> (repeatable)
--lang zh|en    Card language (default: your system language)
--out <file>    Where to write the HTML report (default: a temp file)
--no-open       Do not open the report in a browser
--json          Print the numbers as JSON
```

Needs Node 18+ and git. Reading the Codex and OpenCode databases uses `sqlite3` when present, otherwise the SQLite built into Node 22.5+.

## Part of Claudex Switch

Wrapped is one feature of [Claudex Switch](https://github.com/Holden-Lin/claudex-switch), a local CLI that switches accounts and shows the remaining quota and reset times for Claude Code, Codex and OpenCode from one terminal. Once it is installed, the same report is `claudex-switch wrapped`.

Source-available under MIT with the Commons Clause; see `LICENSE`.
