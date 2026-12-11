When there is a push, check if a new release is necessary.

Checks: `bun run verify` (docs, tests, build, smoke) is what CI runs; `bun run release:guard` is the release policy (any change to main needs a `package.json` bump; only the generated Formula is exempt). Enable the hook once per clone with `git config core.hooksPath .githooks`: a push to main then runs `scripts/pre-push-check.sh`, which refuses a local Bun other than `.bun-version` (the Bun CI runs) and runs release:guard on the exact commit being pushed, so a missing bump fails before the push instead of as a red main. Bump `.bun-version` only in its own commit; both workflows read it.

For Claude Code auto-mode startup failures or unusable tool permission verdicts through a proxied provider, read [proxy-auto-mode](skills/proxy-auto-mode/SKILL.md). It covers classifier capture, model routing, transport, reasoning budgets, and live verification.

## Account invariants (all commands, all providers, every new feature)

claudex-switch manages stateful accounts; its promise is that each alias keeps working on its own. These five rules outrank any single command's convenience. A change that breaks one is a bug even if every unit test passes. Who reads and writes which store, per provider, is in [docs/account-lifecycle.md](docs/account-lifecycle.md); the business-level sequence tests are `tests/account-flows*.test.ts` (one file per provider family, each on a fake CLI + fake authorization server). A real-account check of the Claude staged login uses `scripts/verify-claude-staged-login.ts` only; a temporary HOME alone does not isolate the macOS Keychain.

| Rule | Explicitly excluded |
|---|---|
| 1. Identity is consistent (账号身份一致) | Alias A actually sends requests with B's grant; a session or `/status` shows one account while tokens belong to another. |
| 2. Accounts are independent (账号相互独立) | Adding or refreshing B makes A fail (local overwrite **or** server-side revocation of A's grant). |
| 3. Credentials never regress (凭据不倒退) | An older snapshot overwrites a newer, rotated token in any store (alias snapshot, private store, global store). |
| 4. Failures are recoverable (操作失败可恢复) | A cancelled/failed login, crash or refused step loses the credential that was valid before, or leaves the global default pointing elsewhere. |
| 5. Running sessions are stable (运行会话稳定) | An operation in another terminal (add, refresh, use of another alias, remove, list) breaks or retargets a running `<alias> --run` or plain session. Only an explicit `use` may retarget plain sessions that read the global store. |

Every `add` / `refresh` sign-in page opens in a private window: a normal window silently reuses whichever account the browser is signed in to (rule 1). How a CLI opens its page changes with its version and the fakes cannot notice, so run `bun scripts/verify-private-browser.ts` (real CLIs, no sign-in) before a release.

Only `use` (`claudex-switch <alias>`) changes the global default account. `add` and `refresh` log in in a private, throw-away store and commit into the alias; they never borrow the global store as a work area.

### Before calling an external program that changes persisted state

Write down (in the code comment or the commit) four things, and test the business result, not the call:

- **Target**: which store it actually acts on (file path, Keychain service name, server-side grant), not which one you meant.
- **Inherited context**: env (`HOME`, `CLAUDE_CONFIG_DIR`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, `CODEX_HOME`, `XDG_*`, injected tokens), cwd, and the Keychain name the env derives. A shell inside a `--run` session carries that alias's private store env.
- **Remote side effects**: e.g. `claude auth logout` revokes the grant server-side; copying a token copies access to one grant, not a second grant, and a refresh in one copy rotates the others out.
- **Other consumers**: running sessions, other aliases on the same grant, the user's own CLI, the test suite (the macOS Keychain is not scoped by `HOME`).

Tests assert outcomes (“after adding B, A still sends requests as A”), never implementation (“logout was / was not called”). A test that only restates the implementation proves nothing about these rules.
