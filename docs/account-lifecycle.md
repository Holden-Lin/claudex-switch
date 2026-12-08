# 账号生命周期图：每份凭据的读写者、作用域与远端副作用

本文件是 [AGENTS.md](../AGENTS.md) 五条规则（R1 身份一致 / R2 相互独立 / R3 凭据不倒退 / R4 失败可恢复 / R5 会话稳定）的对照底图。改任何读写下列状态的代码前，先在这里找到同一状态的其他读写者；改完同步更新本表。业务级序列测试在 `tests/account-flows.test.ts`。

行号以 v1.33.2（9679c4f）为准，修复后的位置以代码为准。

## 0. 已用真实 CLI 确认的外部行为

| 事实 | 来源 |
|---|---|
| macOS 上 Claude Code 凭据存于 Keychain，服务名 `Claude Code-credentials`；设了 `CLAUDE_CONFIG_DIR` 时变为 `Claude Code-credentials-<sha256(dir)前8位>`；设了 `CLAUDE_SECURESTORAGE_CONFIG_DIR` 时以它为准（优先于 `CLAUDE_CONFIG_DIR`）。经 PATH 上的 `security` 命令读写。 | 2026-12-08 用 2.1.339 在临时 HOME + 拦截用 `security` 垫片、未登录状态下 `auth status` / `auth login` 观察；68ac681（7/3，2.1.198）同结论 |
| `oauthAccount` 写在 `$CLAUDE_CONFIG_DIR/.claude.json`，未设时为 `~/.claude.json`。 | 同上（运行后文件出现位置） |
| 私有空间里的 `auth login` 登录前只读私有槽，不读全局槽；走到"打开浏览器 / 等回调"。 | 同上（未完成 OAuth，无账号） |
| 私有空间里完成的 `auth login` 把新账号写进私有槽。 | v1.33.1 事故（hmanka 私有槽被 Team 账号覆盖） |
| `claude auth logout` 在服务端吊销该授权（不只是删本地）。 | v1.33.2 事故（"OAuth access token has been revoked"，expiresAt 未到） |
| 复制 token ≠ 复制授权：同一授权的多份副本中任何一份刷新，refresh token 轮换，其余副本的 refresh token 失效。 | 代码注释与 4b9249b / 68ac681 的推断；**未用测试账号直接验证** |
| 运行中的 Claude Code 在刷新 / 401 时会重读自己的凭据槽，所以改了它的槽就改了它的身份。 | 68ac681（真实二进制验证） |

## 1. Claude OAuth

### 1.1 状态

| 状态 | 位置 | 作用域 |
|---|---|---|
| 全局登录 G | Keychain `Claude Code-credentials`（非 mac：`~/.claude/.credentials.json`）+ `~/.claude.json` 的 `oauthAccount` | 全局：普通终端里的 `claude`、`use` 选中的默认别名都读它 |
| 全局默认指针 | `~/.claude-profiles/state.json` `active` + `~/.claude/settings.json`（模型 / API 路由） | 全局 |
| 别名快照 S(A) | `~/.claude-profiles/A/.credentials.json` + `account.json` | 别名私有，**无人在运行中直接用它**，只作种子与备份 |
| 别名私有槽 I(A) | Keychain `Claude Code-credentials-<sha8(~/.claude-profiles/A)>`（非 mac：与 S(A) 同一文件）+ `~/.claude-profiles/A/config/.claude.json` | 别名私有：`A --run` 会话读写它 |
| 服务端授权 | Anthropic 侧每次 `auth login` 产生一份授权（grant）；refresh 轮换 refresh token；logout 吊销 | 远端 |

### 1.2 读写者（v1.33.2）

| 入口 | 对 G | 对 S / I | 子进程与继承上下文 | 远端副作用 |
|---|---|---|---|---|
| `add`（OAuth）add.ts:325-397 | 读 G（329）；导入时把 G 复制进新别名并设为全局默认（355 → profiles.ts:272 `activateProfile`+`writeState`）；不导入时 `releaseGlobalOAuthSession` 把 G 折回所属别名后**清空 G**（366），登录写入 G，再设新别名为全局默认（391） | 写 S(owner)、S(new) | `claude auth status`（95）、`claude auth login`（375），env 经 `globalClaudeAuthEnv()` 去掉会话私有槽 | 新授权；v1.33.1 及以前 `auth logout` **吊销 G 的授权** |
| `refresh A`（OAuth）refresh.ts:218-280 | `switchProfile(A)` 把 A 放进 G 并设为全局默认（224），随即清空 G（225），登录写 G（232），成功后 A 仍是全局默认；失败时 `switchProfile(A)`（238/247/262）——仍是 A，不是原默认 | 写 S(A) | `claude auth login`，env 同上 | 新授权 |
| `use A` → `switchProfile` profiles.ts:362 | 先把 G 快照回旧默认别名（`snapshotCurrentOAuthProfileIfLiveMatches` 402 → 386 **不比新旧**直接覆盖 S(旧)）；再 `restoreOAuthCredentials`（444）：G 已是 A 时保留 G 并用 G 覆盖 S(A)（**不比新旧**），否则写入 S/I 中较新的一份；若 `state.active===A` 且"已应用"（369）则什么都不做（**不看是否有更新的副本**） | 写 S(旧)、S(A) | 无 | 无 |
| `A --run` → `prepareIsolatedOAuthRun` profiles.ts:538；退出时 `syncIsolatedOAuthSnapshot` 712 | 只读（A 为全局默认且同账号时把 G 计入"最新"候选） | 取 S/I/G 中最新写入 I(A) 与 S(A)；退出时 I 比 S 新才写 S | `claude`，env `CLAUDE_SECURESTORAGE_CONFIG_DIR=~/.claude-profiles/A`、`CLAUDE_CONFIG_DIR=.../A/config`；从这个会话里开的 shell 都继承这两个变量 | 会话自身刷新轮换 |
| `list`（额度）usage.ts:39-80，list.ts:718/723 | 过期时用最新副本刷新，并写回 S、I（若有）、G（若同账号） | 写 S、I | 无（进程内 HTTP） | **轮换 refresh token**：其他持有旧副本的进程须重读 |
| `purge A` → `removeProfile` profiles.ts:840 | 不动 G；清 `state.active` | 删 I(A)（849）与整个别名目录 | 无 | 无（不吊销） |
| 测试套件 | macOS 上不设 `CLAUDEX_FORCE_FILE_CREDENTIALS=1` 就读写**真实** Keychain（Keychain 不随 HOME 隔离） | 同 | `security` | 无 |

## 2. Codex

| 状态 | 位置 | 读写者 |
|---|---|---|
| 全局登录 | `~/.codex/auth.json` | `switchToAccount` auth.ts:35（add.ts:674、refresh.ts:460 仅当原为默认、use.ts:161、usage.ts:109、create.ts:170）；普通 `codex` 与默认账号的 `--run` 直接用它 |
| 账号快照 | `~/.codex/accounts/<key>.auth.json` | `saveAccountAuth`（add、refresh、usage、run-home、create）；`syncActiveAuthSnapshot` auth.ts:266（add.ts:651、use.ts:158、list.ts:314、run.ts:763）|
| 非默认账号的 run home | `~/.claudex-switch/codex-run/<key>/auth.json` | 启动时由快照写入 run-home.ts:72，退出时 `syncCodexRunAuth` run-home.ts:101 折回（有 `last_refresh` 防倒退）|
| 注册表 `active_account_key` | `~/.codex/accounts/registry.json` | add.ts:671、refresh.ts:459/464、use.ts:166 |

子进程：`codex login`（login.ts:27）在 0700 临时 `CODEX_HOME` 里登录，去掉 `OPENAI_API_KEY` / `CODEX_API_KEY` / `CODEX_ACCESS_TOKEN`，不写全局；额度用 `codex app-server` 在临时 `CODEX_HOME` 的副本上刷新再写回快照（usage.ts:64-110）。全仓库无 Codex logout / revoke 调用。

## 3. OpenCode

| 状态 | 位置 | 读写者 |
|---|---|---|
| Go key（V1/V2） | `~/.claudex-switch/opencode/profiles/<id>/…/auth.json` | add / refresh 写；V1 refresh 由 OpenCode TUI 在**原文件上**改；run 以 `OPENCODE_AUTH_CONTENT` 注入，会话不受后续改动影响 |
| 订阅（Console） | 每个 profile 私有 SQLite + 私有 XDG 目录 | 登录在暂存目录完成，核对身份后才发布（console.ts:241-296）；运行 / 额度刷新持 profile 锁 |
| V2 API-key 私有 DB | profile 私有 | 每次 `--run` 同步新凭据并删除本 profile 旧凭据行（runtime.ts:1003-1011），锁只在同步期间持有 |
| 全局 OpenCode 数据 | `~/.local/share/opencode` | 只读（导入） |

## 4. Antigravity / Cursor / WorkBuddy

| 状态 | 位置 | 读写者 |
|---|---|---|
| agy 原生 token | `~/.claude-profiles/<p>/agy-native/antigravity-cli/antigravity-oauth-token` | `refresh` 与 `--run` 都以 `agy --gemini_dir <私有>` + `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` 在原位读写（refresh.ts:286，run.ts:804），无暂存、无身份核对、无会话租约 |
| CLIProxyAPI 授权目录（agy / Cursor / WorkBuddy 经代理） | `~/.claudex-switch/cliproxyapi/<id>/auth…` | 登录写暂存目录、核对 `authIdentity` 后整体替换并留备份（managed.ts:1822-1862）；有 `--run` 租约时拒绝 |
| 订阅插件 `plugin-auth.json` | CLIProxy profile 目录 | 登录暂存后 rename；`list` 额度刷新与常驻代理都可能写，**仅进程内串行** |
| Cursor 原生运行 | `CURSOR_CONFIG_DIR` 私有、`AGENT_CLI_CREDENTIAL_STORE=memory`、只注入 access token | 会话不受外部刷新影响 |

## 5. 违反点清单（按五条规则逐条对照）

查找方法：对上面每份状态，列出全部读写入口，逐条问"这个入口在别的别名 / 别的终端 / 失败时会不会让 R1–R5 不成立"。Claude 部分逐行读 add / refresh / use / run / list / purge / profiles；其余 provider 由只读子代理逐文件梳理、主代理抽查关键行（add.ts:651-674、auth.ts:266-279、run-home.ts:101-119、use.ts:157-161 已核）。共 **25** 处：Claude 10（含修复中发现的 C10）、Codex 8、OpenCode 3、Antigravity 2、Cursor/WorkBuddy 2。"状态"列在修复后更新。

| # | 位置 | 规则 | 场景 | 状态 |
|---|---|---|---|---|
| C1 | add.ts:366,391 / profiles.ts:272 | R5 R1 | `add B` 清空并改写全局槽、把 B 设为全局默认：另一终端里普通 `claude`（默认 A）下一次重读即变成 B | 已修 2b1927d（测试 1c） |
| C2 | refresh.ts:224-262 | R5 R4 | `refresh B` 把全局默认改成 B；取消登录后全局仍停在 B（原默认 A 没恢复） | 已修 2b1927d（测试 2b、4） |
| C3 | add.ts（≤v1.33.1） | R2 | `auth logout` 吊销全局槽所在授权（=默认别名的授权） | v1.33.2 已修；流程测试覆盖 |
| C4 | add.ts / refresh.ts（≤v1.33.0） | R2 R1 | 会话内 shell 里的 `add`/`refresh` 继承私有槽 env，登出并覆盖该别名 | v1.33.1 已修；流程测试覆盖 |
| C5 | profiles.ts:386-400 | R3 | 切走旧默认别名时，用全局槽**无条件**覆盖其快照；全局槽若比快照旧（快照已被 `--run` 退出同步或 `list` 更新）即倒退 | 已修 2ea3145（测试 5c） |
| C6 | profiles.ts:444-462 | R3 | `use A` 时全局槽已是 A：保留全局槽并用它覆盖 S(A)，即使 I(A)/S(A) 更新（全局那份的 refresh token 已被轮换作废） | 已修 2ea3145（测试 5a） |
| C7 | profiles.ts:369 | R3 | A 已是默认且"已应用"时 `use A` 直接返回，全局槽里作废的旧副本永远不被更新的副本替换 | 已修 2ea3145（测试 5a） |
| C8 | 架构 | R2 R5 | 同一授权同时存在于全局槽与 I(A)（`use A` 后再 `A --run`）且两边同时在用：一边刷新，另一边 refresh token 失效 | 未修，见第 6 节 |
| C9 | tests/*（Keychain 不随 HOME 隔离） | R2 | 某测试文件不设 `CLAUDEX_FORCE_FILE_CREDENTIALS=1` 就会读写真实 Keychain 全局槽（list.test.ts 的 afterEach 会删掉该变量）；本次基线实测 0 次调用，属潜在风险 | 已修 f0f2012（preload 测试 Keychain；守卫测试 home-isolation "test keychain"） |
| C10 | profiles.ts:291-306（`addApiKeyProfile`，经 accounts/create.ts:102） | R5 R1 | 添加 Claude API-key 账号即激活：删除全局 OAuth 登录、改写 settings.json，普通 `claude` 会话变成"未登录"或改走 API key | 已修 2b1927d（测试 1d） |
| X1 | add.ts:671-674，create.ts:170 | R5 R1 | Codex `add` 把新账号设为全局默认并改写 `~/.codex/auth.json`，普通 `codex` / 默认账号 `--run` 会话被换号 | 已修 3e2a429（测试 codex 1） |
| X2 | use.ts:157-161 | R3 | `use A` 未先折回 A 的 run home 里更新的 token，把较旧快照写进全局 | 已修 3752d68（测试 codex 5） |
| X3 | auth.ts:266-279 | R3 | `syncActiveAuthSnapshot` 无 `last_refresh` 防倒退（`syncCodexRunAuth` 有），较旧的全局 auth 可覆盖较新的快照 | 已修 3752d68（测试 codex 5） |
| X4 | refresh.ts:419-453 | R1 R2 | 同邮箱另一组织登录时把 A 的 key 迁到已被 B 占用的 key，覆盖 B 的快照 | 未修（需双组织测试账号确认） |
| X5 | usage.ts:36-110 | R2 R5 | 额度刷新在快照副本上轮换 refresh token，正在运行的私有 `B --run` 持旧副本 | 未修（同 C8，一授权多副本） |
| X6 | refresh.ts:452 + run-home.ts:112-118 | R3 | `refresh A` 期间 A 在私有 run 中，退出时较旧授权按 `last_refresh` 覆盖新登录 | 未修 |
| X7 | accounts/purge.ts:70-92 | R5 R4 | Codex purge 不查运行中会话；错误被吞后仍删别名 | 未修（删除本别名属用户明确操作；风险低） |
| X8 | refresh.ts:433-464 | R4 | 非原子：中途崩溃时全局 auth 已切、注册表仍旧 | 未修 |
| O1 | refresh.ts:163-176 | R4 | V1 refresh 在原 auth.json 上让 TUI 改，失败 / 改坏无法回滚 | 未修 |
| O2 | runtime.ts:1003-1011 | R5 | V2 API-key 第二个同别名 `--run` 删除第一个会话正在用的凭据行 | 未修 |
| O3 | opencode/profiles.ts（remove） | R5 | Go key 别名 purge 不等运行中会话 | 未修（同 X7） |
| A1 | refresh.ts:286-301 | R4 R1 | agy 原生 refresh 原位登录、无身份核对；取消时旧 token 仍在却报"ready" | 未修 |
| A2 | run.ts:804-823 | R5 | agy 原生会话无租约，purge / refresh 不知道它在跑 | 未修 |
| W1 | subscription-plugins/index.ts:162-209 | R1 | "跟随桌面 App 账号"的登录方式让别名身份随桌面 App 变 | 未修（设计选择，需用户决定） |
| W2 | subscription-plugins/index.ts:99-122 | R3 | `plugin-auth.json` 只有进程内串行，`list` 与常驻代理并发刷新可互相覆盖 | 未修 |

不是违反（已核）：Codex `codex login` 与 OpenCode Console 登录均在暂存空间完成并核对身份；CLIProxyAPI 登录暂存 + 备份 + 租约；Cursor 原生会话只在内存持 token；`remove`（仅删别名）不碰凭据；全仓库除 Claude 旧版 `add` 外无 logout / revoke 调用。

## 6. 处理结果

新的结构（2b1927d）：`add` / `refresh` 在 `~/.claudex-switch/claude-login/login-*` 一次性私有空间里运行 `claude auth login`（`CLAUDE_SECURESTORAGE_CONFIG_DIR` / `CLAUDE_CONFIG_DIR` 指向它，会话私有槽 env 与注入 token 已去掉），读出新授权与账号后删掉暂存槽。`add` 只保存为别名；`refresh` 只在账号与组织一致时提交到该别名的快照、`--run` 槽，以及"全局槽本来就是这个账号"时的全局槽。默认账号只由 `use` 改变；Codex 与 Claude API-key 的 `add` 同样不再激活。

已修：C1 C2 C5 C6 C7 C9 C10 X1 X2 X3（C3 C4 为今晚 v1.33.1/v1.33.2 已修，流程测试覆盖其回退）。

未修及原因：

- **C8 / X5（一授权多副本并发）**：根因是"复制 token ≠ 复制授权"。全局槽与别名私有槽持有同一授权时，任一方刷新即令另一方 refresh token 作废。根治需要"一份授权只在一个活跃槽里"（例如 `use` 后的普通会话与 `--run` 不同时用同一别名，或为它们分别登录），属产品取舍，且"refresh token 复用是否立即失效、有无宽限期"尚未用测试账号实测。流程测试刻意不并发刷新同一授权的两份副本。
- **X4**：需同邮箱双组织的 Codex 测试账号确认真实行为后再改。
- **X6 X7 X8 O1 O2 O3 A1 A2 W2**：均为中低置信度、需各自的假 CLI 流程测试（OpenCode TUI、agy、订阅插件）才能按"业务结果"验证；本单先列出，未改。
- **W1**："跟随桌面 App 账号"是现有设计选项，是否移除需用户决定。
