# claudex-switch

[![Release](https://img.shields.io/github/v/release/Holden-Lin/claudex-switch?style=flat-square)](https://github.com/Holden-Lin/claudex-switch/releases/latest)
[![License: MIT + Commons Clause](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-blue?style=flat-square)](./LICENSE)
![Platforms: macOS | Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey?style=flat-square)
[![Built with Bun](https://img.shields.io/badge/built%20with-Bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)

> **Say goodbye to multi-account chaos and quota anxiety.**  
> A local CLI multi-account manager and real-time quota dashboard built for Claude Code, Codex, and OpenCode Go.

**Languages:** [中文](./README.md) | [English](./README.en.md)

---

## 🎉 2026 AI Coding Wrapped

How much code did you and your AI write this year? See your token burn, coding habits, top projects and how you work with AI, one finding per card, each one ready to save and share.

No need to install Claudex Switch. Just run:

```bash
npx @claudex-switch/wrapped
```

Generated locally · no sign-up · your coding history never leaves your machine

On your phone? The [Wrapped page](https://holden-lin.github.io/claudex-switch/wrapped/) gives you a message to send to an AI agent that can work on your computer, so it makes the card images and sends them back.

<p>
  <img src="docs/images/wrapped/wrapped-en-cover.jpg" width="31%" alt="Wrapped cover: lines of code, tokens, active days">
  <img src="docs/images/wrapped/wrapped-en-autonomy.jpg" width="31%" alt="A finding: one prompt from you, 12 steps from your AI">
  <img src="docs/images/wrapped/wrapped-en-persona.jpg" width="31%" alt="Your card: your title for the year and key figures">
</p>
<sub>Sample data, not a real person's year. Details in <a href="#5-your-year-in-review-wrapped">Your Year in Review</a>.</sub>

**Wrapped is just one feature of Claudex Switch.** Switch accounts, check quotas, and manage your AI coding tools from one terminal 👇

---

## 💡 What Pain Points Does It Solve?

When using Claude Code, Codex, or OpenCode for daily AI coding, developers often juggle multiple accounts (personal, work, backup, and relay APIs). Single-account native CLIs lead to four major pain points:

### 1. Tedious Auth Switching & Multi-Terminal Conflicts
- **The Pain**: Switching accounts requires repeating browser OAuth, modifying config files, or exporting environment variables. Running tasks in multiple terminals causes global credentials to overwrite each other, causing authentication failures or task aborts.
- ⚡ **The Solution**: Unified alias management. `claudex-switch <alias>` instantly switches your default account; `claudex-switch <alias> --run` launches an isolated session with its own credential sandbox—true multi-terminal parallel runs without collision.

### 2. Lost History & Broken Context Resume
- **The Pain**: When switching accounts or hopping between official endpoints and relays, historical sessions often vanish from `/resume`, breaking prior conversation context.
- ⚡ **The Solution**: Intelligent metadata synchronization. Automatically maintains session visibility metadata (e.g. Codex rollout files and SQLite state), ensuring historical sessions stay fully visible and resumable via `/resume` across accounts and providers.

### 3. Quota as a Black Box & Mid-Work Rate Limits
- **The Pain**: Account quotas are scattered across different platforms. You rarely know how much quota remains or when 5-hour / weekly limits reset, and checking relay balances requires visiting web consoles. You end up hitting sudden rate limits right in the middle of a coding flow.
- ⚡ **The Solution**: `claudex-switch list` pulls live quota across all accounts in parallel (5h window percentages, exact local weekly reset times like `Wed16`, and relay key/wallet balances), plus a 30-day token and git commit activity trend.

### 4. Siloed Quotas & Fragmented Configuration
- **The Pain**: You have abundant quota on ChatGPT / Codex / OpenCode Go, but can't use it in Claude Code. Custom Base URLs, model mappings, and environment variables are scattered across disparate JSON/TOML files.
- ⚡ **The Solution**: Built-in `--cliproxy claudecode` lets you bridge Codex/Go quota into Claude Code. Built-in `webconfig` provides a local web UI to view, edit, and paste-import `export` env blocks in one place.

---

## ⚡ Quick Install

### Recommended: One-line Installer Script
```bash
curl -fsSL https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/install.sh | bash
```

<details>
<summary>Other Installation Methods (Homebrew / Bun)</summary>

**Homebrew:**
```bash
brew install --formula https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/Formula/claudex-switch.rb
```

**Bun Global (needs Bun 1.3.5+):**
```bash
bun install -g git+https://github.com/Holden-Lin/claudex-switch.git
```
</details>

---

## 🚀 3-Step Quick Start

### 1. Add or Import Accounts
Run the interactive command to add OAuth subscriptions or API keys:
```bash
claudex-switch add work      # Add work account
claudex-switch add personal  # Add personal account
claudex-switch work          # Make it the default (the only step that changes the global default)
```
> 💡 **Migrating from older tools**: If you previously used `claude-switch` or `codex-auth`, simply run `claudex-switch import` to bring over all existing profiles.

### 2. Check All Accounts & Live Quota Dashboard
```bash
claudex-switch list
# Shortcut: claudex-switch ls
```
Accounts appear in separate Claude, Antigravity, WorkBuddy China / international, Cursor, Codex, and OpenCode sections; empty sections stay hidden. Legacy ChatGPT proxy accounts are hidden from the list, picker, and `current`, and are no longer offered by `add`. Existing aliases still run; `list --json` keeps the complete inventory.

Displays account status, 5-hour / weekly remaining quota percentages (e.g., `5h 89% · wk 61% Wed16`), and relay balances.

### 3. Launch a Session or Switch Account
- **Option A (Recommended): Isolated Session (does not alter global default, safe for parallel terminals)**
  ```bash
  claudex-switch work --run
  ```
- **Option B: Switch Global Default Account**
  ```bash
  claudex-switch personal
  ```

---

## 🔎 Run Mode Details & Caveats

Extra notes on `--run`, proxy accounts, and settings behavior. The 3 steps above are all you need to get started.

`claudex-switch add <alias>` supports WorkBuddy (international / China), Antigravity, and Cursor. For a saved Antigravity alias, `claudex-switch <alias> --run` opens an independent native `agy` profile. On first launch, select the intended account in agy's Google OAuth flow. Later runs reuse that profile's sign-in, settings, and sessions. Use `/usage` for subscription quota, `/model` to save the native default, or `--model gemini-4-neon xhigh` to select a model for this run. The profile directory and file credential options are undocumented and have been checked with agy 1.5.17.

Cursor's `--run` starts native `cursor-agent` (falling back to `cursor agent`) with the subscription login saved for that alias. The first launch opens browser sign-in; existing browser credentials are reused. Two aliases can run at once without changing Cursor's default login. Aliases that previously followed the app's login need one browser sign-in on their first native launch. `claudex-switch refresh <alias>` renews the same subscription credential. Explicit `--cliproxy claudecode` (or `cc`) starts Claude Code with that subscription, including aliases created by older subscription menu entries. Enter an alias or `use <alias>` to make the account the global default for bare `claude`. Claude Code sessions started with `--run` keep their own model and routing. `<alias> --help` / `-h` only prints help.

```bash
claudex-switch add cursor-a  # choose Cursor Subscription
claudex-switch cursor-a --run
claudex-switch cursor-b --run  # another saved Cursor account
```

WorkBuddy's `--run` starts the official CodeBuddy Code (`codebuddy`, installed with `npm install -g @tencent-ai/codebuddy-code`) with the subscription login saved for that alias, in its international or China region. Several aliases can run at once without changing CodeBuddy's own login; settings and sessions are kept per alias. Without an alias, `claudex-switch workbuddy --run` starts with sign-in (this step needs CLIProxyAPI).

```bash
claudex-switch workbuddy --run                                    # native CodeBuddy
claudex-switch workbuddy --run --model deepseek-v4.1-flash high   # model and effort for this run
claudex-switch workbuddy cc                                       # same subscription in Claude Code
```

`claudex-switch agy cc` is short for `agy --run --cliproxy claudecode`, also available for other proxy / Codex / Go aliases. Unrecognized arguments after an alias fail without switching accounts. In a Claude `--run` session, `/model` saves only to that account's private user settings; skills, hooks, and CLAUDE.md remain available.

Only `--run` is supported. The old single-dash spelling fails with a migration hint. Repeated `--run` flags are ignored and never forwarded to the client CLI.

Each `--run` reloads the current shared user settings, so new hooks and permission rules take effect on the next launch. In-session user settings changes, including `/model`, are discarded on relaunch; account configuration saved through `model` / `webconfig` is retained.

---

## 🛠️ Common Workflows

### 1. Specify Model & Reasoning Effort on Launch
Supports clean shorthand names, takes effect immediately, and saves as the account's default:
```bash
# Claude: bare numbers map to Opus (5.6 → claude-opus-5-6)
claudex-switch work --run --model 5.6 max

# Codex: supports astra / sol / luna / terra (astra → gpt-6.3-astra, sol → gpt-6.2-sol, terra → gpt-6.1-terra)
claudex-switch cx --run --model sol xhigh
```

### 2. Local Visual Web Configuration (Web Config)
Prefer a GUI over editing configs by hand? Launch a local-only private web dashboard:
```bash
claudex-switch webconfig
```
- Batch view and update Base URLs, API keys, default models, and model mappings.
- Directly paste an entire `export ANTHROPIC_*` block to auto-parse and populate fields.

### 3. Run Claude Code Using Codex / Go Quota (Cliproxy)
Have spare quota on Codex / ChatGPT / OpenCode Go and want to use it in Claude Code? No manual proxy setup required:
```bash
# Run Claude Code with Codex (ChatGPT) quota
claudex-switch cx --run --cliproxy claudecode

# Run Claude Code with OpenCode Go quota
claudex-switch go-work --run --cliproxy claudecode

# Run Claude Code with an Antigravity (agy / Gemini), WorkBuddy, or Cursor subscription
claudex-switch agy --run --cliproxy claudecode
claudex-switch workbuddy --run --cliproxy claudecode
claudex-switch workbuddy-ai --run --cliproxy claudecode  # international
claudex-switch cursor --run --cliproxy claudecode
```

Antigravity asks you to confirm the proxy-use risk before browser login. WorkBuddy asks you to select its region; WorkBuddy and Cursor then offer their supported login methods. You can also add a custom alias through `claudex-switch add <alias>` and use the same `--cliproxy claudecode` command.

### 4. Refresh Expired Logins
When an OAuth session expires locally, refresh it in one command without re-adding the account:
```bash
claudex-switch refresh <alias>
```

### 5. Your Year in Review (Wrapped)
One command turns your year of AI coding into Spotify-Wrapped-style cards, one finding each: "In October, your output jumped 4×", "One prompt from you. 14 steps from your AI.", your phrase of the year, and a title to end on. Every card is 1080×1350 and saves as an image to post, with a switch to hide project names and a button to copy a ready-made post. Without claudex-switch installed, run `npx @claudex-switch/wrapped` (needs Node 18+).
```bash
claudex-switch wrapped                # or: npx @claudex-switch/wrapped
claudex-switch wrapped --scan ~/code  # also count every git repo under a folder
claudex-switch wrapped --lang zh      # Chinese cards (default follows your system language; ja for Japanese share cards)
```

**Your card**: the last card of the same report, ready to save. Hit "Change template or figures" to pick a template (Compute Tycoon, Agent Conductor, One-Person Team, The Engineer and more; the two or three your data tells best are starred), choose 3–5 figures, add a nickname, switch theme (Brand, Minimal, Party) and size (1:1, 4:5, 9:16), then save the image or copy the text. "Share from my phone" shows a QR code: scan it and the [Wrapped page](https://holden-lin.github.io/claudex-switch/wrapped/) rebuilds the same card on your phone, ready to save or share. The card's figures live after the `#` in the link and are never stored on a server; project names and your catchphrase stay out of images, text and QR codes unless you turn them on.

**Images straight from the terminal (for agents and remote shells)**:
```bash
npx @claudex-switch/wrapped --png              # the 2–3 recommended cards as PNG, plus the full HTML report, share.txt and summary.json
npx @claudex-switch/wrapped --png ./out --all  # into ./out, with every story card (project names hidden)
npx @claudex-switch/wrapped --png --template engineer --theme mono --ratio 9:16 --nick yourname
```
Rendering borrows the Chrome or Edge you already have, headless (no browser download); without one, cards are saved as SVG. The HTML report beside them names your projects: keep it to yourself and share the images.

**Several computers**: export on one, merge on another. An export holds figures, times and project names only: no conversations, code, paths or accounts. History that exists on several machines (a synced `~/.claude`, a moved `~/.codex`, clones of one repo) counts once.
```bash
npx @claudex-switch/wrapped --export macbook.wrapped     # on the MacBook
npx @claudex-switch/wrapped --import macbook.wrapped     # on your main machine
npx @claudex-switch/wrapped --host dev-server            # or read it over SSH you already use (nothing installed there)
npx @claudex-switch/wrapped --multi                      # pick machines from Tailscale and ~/.ssh/config
npx @claudex-switch/wrapped --serve                      # read your private report on your phone via Tailscale (tailnet only, time-limited, no Funnel)
```

It only reads what is already on your machine, uploads nothing, and needs no setup:
- **Code**: source lines you (the repo's `user.email`) committed. Local and remote branches only (backup refs and stashes do not count), a rebased or cherry-picked copy counts once, and generated paths, single files over 2,000 lines and commits over 10,000 lines are left out. By default it covers repos your AI tools worked in or Claude Code opened.
- **Tokens**: usage, sessions, prompts and top models from the local history of Claude Code, Codex, OpenCode, Antigravity (agy), Cursor and CodeBuddy / WorkBuddy, each alias's private sessions included. Older Cursor CLI versions record no tokens; the report says so when their sessions are left out. The 30-day trend under `list` uses the same sources. Codex and OpenCode keep everything; Claude Code keeps 30 days of session logs by default. With claudex-switch installed, `list` notes their usage once a day in the background (figures, times, session ids, models and project names only) in `~/.claudex-switch/usage-ledger/`, so it still counts after the logs are gone. Older usage is recovered from Claude Code's own statistics file where possible, and the report names any period it cannot recover, and estimates it from your own usage per prompt around it. The middle of that range counts towards the total and the tool, model, project and machine shares, and the cards state the range and the reason. Desktop apps count too: the Claude app's Code tab and Cowork, the Codex app, the Cursor editor and the Antigravity app. For each request the Cursor editor records only the last model call, so the calls before it are estimated from their number and the context's size. The Antigravity app encrypts its conversations, so their tokens are estimated from the steps of each and its prompts are not counted. Both count at the middle of a range the report states.
- **How you work**: how many steps and how long the AI runs after each prompt, how many sessions ran at once, when you and your agents work, and your most repeated phrases (only phrases of up to 12 characters said at least 3 times; full prompts never appear).

---

## 📖 Command Cheat Sheet

| Command | Alias | Description |
|---|---|---|
| `claudex-switch` | - | Open interactive account selection menu |
| `claudex-switch list` | `ls` | List all accounts, active status, 5h/weekly quota, and 30-day trends |
| `claudex-switch <alias> --run` | - | **[Recommended]** Launch isolated session (credential sandbox, no global conflict) |
| `claudex-switch <alias>` | `use` | Switch active global default account (including local CLIProxyAPI); refused while a Codex default-account `--run` is open (the sessions are listed), `--force` switches anyway and those sessions follow |
| `claudex-switch add <alias>` | - | Add an account (OAuth, API Key, WorkBuddy, Antigravity, Cursor, or Relay); saves it without changing the default account or any running session |
| `claudex-switch import` | - | One-click import from `claude-switch` / `codex-auth` |
| `claudex-switch refresh <alias>` | - | Re-authenticate in a throw-away login space; cancelling or signing in as another account changes nothing |
| `claudex-switch webconfig` | - | Open local web UI for batch configuration |
| `claudex-switch wrapped` | - | Your year in code and AI tokens (without installing: `npx @claudex-switch/wrapped`) |
| `claudex-switch model <alias> <model>` | - | Change default model for an account |
| `claudex-switch rename <old> <new>` | - | Rename an alias |
| `claudex-switch remove <alias>` | `rm` | Remove alias only (preserves underlying credentials) |
| `claudex-switch purge <alias>` | - | Delete account data and all associated aliases |
| `claudex-switch update` | - | Check and update to latest release |
| `claudex-switch sync-check --hold codex@0.177.4` | - | Keep one CLI (claude / codex / opencode) at a version so `sync-check --apply` stops upgrading it; resume with `claudex-switch sync-check --unhold codex` |

Autoreview defaults to off for Codex and OpenCode sessions. Use `claudex-switch <alias> --run --autoreview on` to enable it for one session.

---

## 📚 Deep Dive & Documentation

For platform-specific isolation boundaries, advanced settings, and automation:
- [Use Cases & Architecture Guide](./docs/use-cases.md)
- [Frequently Asked Questions (FAQ)](./docs/faq.md)
- [CLIProxyAPI Cross-Quota Bridge Details](./docs/local-cliproxyapi.md)
- [JSON Automation Reference](./docs/list-json.md)
- [Explainer Videos: 中文 (60s)](./docs/media/claudex-switch-explainer-zh-60s.mp4) · [English (60s)](./docs/media/claudex-switch-explainer-en-60s.mp4)

---

## 📄 License

Source-Available under the MIT License with the Commons Clause v1.0. Free for personal, internal company, and client/freelance work; commercial resale or charging for products/services whose value derives substantially from this tool is prohibited without a separate license. See [LICENSE](./LICENSE) and [Commercial Licensing](./COMMERCIAL-LICENSING.md).
