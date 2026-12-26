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

The last card of the deck is the one to share. **Make my card** starts from the template that fits your year best (Compute Tycoon, Agent Conductor, One-Person Team, The Engineer and more): choose the figures, a nickname, a theme and a size (1:1, 4:5, 9:16), in Chinese, English or Japanese. **Share from my phone** shows a QR code that opens the same card on the [Wrapped page](https://holden-lin.github.io/claudex-switch/wrapped/), ready to save or share. On a phone without your computer? That page gives you a message for an AI agent that can work on your computer.

## Privacy

- Reads only what is already on your machine. Nothing is uploaded, and the report page makes no network requests.
- Does not read credentials or API keys.
- A share card, its text and its QR link carry only the figures you picked. Project names and your catchphrase are off unless you turn them on. The QR link keeps the card after the `#`, which browsers never send to a server.
- Cards and the share text never show local paths or full prompts. Project and file names appear on a few cards, and the switch hides them. Phrases appear only if they are 12 characters or fewer and you used them at least 3 times.

## What it can see

Each tool keeps its own history, and the report says which dates each figure covers:

| Source | Kept on disk |
|---|---|
| git | full history |
| Codex | thread database, all threads, of the CLI, the desktop app and the IDE extension |
| OpenCode | its database, all sessions |
| Antigravity | `agy`: a database per conversation. Desktop app: its conversations are encrypted, so tokens are estimated from the steps of each, and prompts are not counted |
| Cursor | CLI: usage per turn; versions before it recorded that are named in the notes, not counted. Editor: sessions, prompts and the last model call of each request; the calls before it are estimated |
| CodeBuddy / WorkBuddy | session logs, of the CLI and the desktop app |
| Claude Code | session logs for 30 days by default (`cleanupPeriodDays`); before that, its own statistics file and, if you use claudex-switch, the usage ledger it keeps; prompt history longer. Includes the Claude desktop app: its Code tab and Cowork |

A repo counts when one of the tools worked in it or Claude Code opened it. Add `--scan ~/code` to count every repo under a folder.

Lines are counted on local and remote branches, once per change. A rebased or cherry-picked copy counts once. Backup refs and stashes do not count. Generated output, single files over 2,000 lines and bulk commits over 10,000 lines are left out.

## Options

```
--year <yyyy>        Year to summarize (default: this year)
--scan <dir>         Also count every git repo under <dir> (repeatable)
--lang zh|en|ja      Language (default: your system language)
--out <file>         Where to write the HTML report (default: a temp file)
--no-open            Do not open the report in a browser
--json               Print the numbers as JSON

--png [dir]          Save the recommended share cards as PNG, plus the HTML report, share.txt and summary.json
--all                Also save every story card (project names hidden)
--template <id>      tokens, conductor, solo, engineer, growth, efficiency, fun, cluster, starter
--theme <t>          classic, mono, festive
--ratio <r>          1:1, 4:5, 9:16
--nick <name>        Name on the card
--note <text>        Your own remark on the figures, on the report's cover and in its notes
--qr                 Add a "make yours" QR code (it links the public page, not your card)
--show-projects      Allow project names on cards
--show-phrase        Allow your catchphrase on cards
--private            Never project names or phrases (the default)

--export <file>      Save this machine's figures for merging elsewhere ("-" for stdout)
--import <file>      Merge another machine's export (repeatable)
--host <name>        Read another machine over SSH you already use (repeatable)
--multi              Pick machines from Tailscale and ~/.ssh/config
--serve              Show the private report on your phone through Tailscale (tailnet only, 30 min)
```

`--png` borrows a Chrome, Edge, Chromium or Brave you already have (or `rsvg-convert`) and never downloads one; without any, cards are saved as SVG.

Keep exports private because they contain usage figures, times, device labels, project names, and paths within repositories. Merging counts each session, commit and prompt once even when several machines hold a copy. `--host` runs this same version on the other machine through your existing SSH (host keys checked, nothing installed there); that machine needs Node 18+.

To merge devices without `npx`, give your agent the [Wrapped device sync skill](https://github.com/Holden-Lin/claudex-switch/blob/main/skills/wrapped-device-sync/SKILL.md) and tell it how you want to transfer the files.

Needs Node 18+ and git. Reading the Codex, OpenCode and Antigravity databases uses `sqlite3` when present, otherwise the SQLite built into Node 22.5+.

## Part of Claudex Switch

Wrapped is one feature of [Claudex Switch](https://github.com/Holden-Lin/claudex-switch), a local CLI that switches accounts and shows the remaining quota and reset times for Claude Code, Codex and OpenCode from one terminal. Once it is installed, the same report is `claudex-switch wrapped`.

Source-available under MIT with the Commons Clause; see `LICENSE`. QR codes are drawn with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT), bundled in `cli.js`.
