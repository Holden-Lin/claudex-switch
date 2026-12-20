# claudex-wrapped

Your year in AI coding as Spotify-Wrapped-style cards, in one command:

```sh
npx claudex-wrapped
```

It reads what is already on your machine and opens a deck of cards, one finding each: your code burst month, which tool and model carried your tokens, your main project, how many steps your AI takes per prompt, how many agents you ran at once, when you and your agents work, your phrase of the year, your most extreme days, and a title for your year. Every card is 1080×1350 and saves as a PNG, with a switch to hide project names.

Nothing is uploaded. No install, no account, no setup.

## What it can see

Each tool keeps its own history, and the report says which dates each figure covers:

| Source | Kept on disk |
|---|---|
| git | full history |
| Codex | thread database, all threads |
| OpenCode | its database, all sessions |
| Claude Code | session logs for 30 days by default (`cleanupPeriodDays`); prompt history longer |

Repos count when one of the tools worked in them, or when Claude Code opened them. Add `--scan ~/code` to count every repo under a folder.

Lines are counted on local and remote branches, once per change: a rebased or cherry-picked copy counts once, backup refs and stashes do not count, and generated output, single files over 2,000 lines and bulk commits over 10,000 lines are left out.

## Options

```
--year <yyyy>   Year to summarize (default: this year)
--scan <dir>    Also count every git repo under <dir> (repeatable)
--lang zh|en    Card language (default: your system language)
--out <file>    Where to write the HTML report (default: a temp file)
--no-open       Do not open the report in a browser
--json          Print the numbers as JSON
```

Needs Node 18+ and git. Reading the Codex and OpenCode databases uses `sqlite3` when present, else Node 22.5+'s built-in SQLite.

Installed [claudex-switch](https://github.com/Holden-Lin/claudex-switch)? The same report is `claudex-switch wrapped`.
