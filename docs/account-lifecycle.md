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

### 1.3 Claude API-key `--run`

`prepareIsolatedApiRun` 每次启动准备 `~/.claude-profiles/A/config`：共享配置项以符号链接/副本接入，`settings.json` 为私有副本，`--settings` 私有文件覆盖路由（见 `prepareApiProfileClaudeSettings`）。`.claude.json` 从全局 `~/.claude.json` 复制 UI 元数据后删掉 `oauthAccount`，并把当前 profile key 的末 20 位写入私有 `customApiKeyResponses.approved`、从 `rejected` 移除，使非 `--bare` 的交互式启动不再弹「Do you want to use this API key?」；只写这个 profile 的私有 config，不写全局 `~/.claude.json`。子进程的 `CLAUDE_CONFIG_DIR` 指到该私有 config，Claude Code 的 Keychain 查询因此落到 `Claude Code-credentials-<sha8(config)>` 私有槽（不读全局槽）；继承的 OAuth token 和 Bedrock/Vertex/Foundry 路由在子进程 env 与私有设置文件里都被清空/中和；`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` 保留 `--bare` 跳过后台预取/遥测的行为，使模型请求与非必要后台流量只发往该账号的端点（用户配置的 hooks/MCP/WebFetch 等工具仍可自行访问其他主机）。复制进私有 `settings.json` 的共享设置会删掉顶层 `apiKeyHelper`（`local-cliproxyapi` 同样处理），避免全局 helper 另行给隔离会话的请求附上 `Authorization`；全局 `settings.json` 不变。

## 2. Codex

| 状态 | 位置 | 读写者 |
|---|---|---|
| 全局登录 | `~/.codex/auth.json` | `switchToAccount` auth.ts:35（add.ts:674、refresh.ts:460 仅当原为默认、use.ts:161、usage.ts:109、create.ts:170）；普通 `codex` 与默认账号的 `--run` 直接用它 |
| 账号快照 | `~/.codex/accounts/<key>.auth.json` | `saveAccountAuth`（add、refresh、usage、run-home、create）；`syncActiveAuthSnapshot` auth.ts:266（add.ts:651、use.ts:158、list.ts:314、run.ts:763）|
| 非默认账号的 run home | `~/.claudex-switch/codex-run/<key>/auth.json` | 同账号的所有会话共用；启动在初始化锁内重读快照和 live 凭据：首次原子初始化，同版本或较新的 live 不重写，较新快照更新落后的 live（例如普通 Codex 在账号为默认时已轮换）；`refresh` 只向目标账号已有的 run-home 原子发布新登录；退出时 `syncCodexRunAuth` 折回（有 `last_refresh` 防倒退）|
| 注册表 `active_account_key` | `~/.codex/accounts/registry.json` | add.ts:671、refresh.ts:459/464、use.ts:166 |
| 默认账号 `--run` 租约 | `~/.claudex-switch/codex-default-sessions/<pid>-<uuid>.json` | run.ts 启动默认账号会话时写、退出时删（`acquireCodexDefaultSessionLease`）；`use` 切到其他 Codex 账号前读（`liveCodexDefaultSessions`，进程已不在的租约删掉）|

子进程：`codex app-server` 的 `account/login/start`（login.ts）在 0700 临时 `CODEX_HOME` 里登录，由 claudex-switch 在无痕窗口打开返回的登录页；App Server 不支持时才退回 `codex login`，并提示可能是普通窗口。两者都去掉 `OPENAI_API_KEY` / `CODEX_API_KEY` / `CODEX_ACCESS_TOKEN`。App Server 以独立进程组启动；结束时先 SIGTERM，100 ms 后对整组 SIGKILL，等它退出后才删临时 `CODEX_HOME`（已登录的 App Server 收到 SIGTERM 后还要 0.2–1.3 s 才退出，期间会把删掉的目录重建出来）。额度查询另开空的临时 `CODEX_HOME`，不复制配置和凭据（只写一行 `[features] plugins = false`，免得每次启动都把插件仓库克隆进 `.tmp`），以 `chatgptAuthTokens` 只发送 access token、account ID、plan；不发送 refresh token，也不响应刷新请求。access token 过期、403、网络错误及旧 CLI 不支持该协议时显示 `usage n/a`，只有明确的永久凭据失效错误才显示 `login expired`。全仓库无 Codex logout / revoke 调用。

并发边界（2026-12-11，Codex 0.174.0）：`AuthManager.refresh_lock` 是进程内 `Semaphore`，不是跨进程文件锁。共用 run-home 能让后续重读看到新凭据，不能阻止两个 Codex 进程同时从内存中的旧 refresh token 发起刷新；普通 `codex`、审批会话及子代理都可能参与。claudex-switch 的文件锁只串行化自身的初始化与显式登录发布，Codex 不遵守这个锁，不能宣称刷新已串行化。ROOT 决定保留多进程；上游令牌轮换重用或撤销仍可能要求重新登录。已确认的本地风险是临时副本独立刷新和启动重写，不能据此认定 OpenAI 已对这次事故执行整族令牌撤销。真实账号登录、登出和刷新均未用于验证。

并发更新：注册表的运行时修改统一走 `updateRegistry`，在同一进程间锁内读取最新内容、修改并备份，再用同目录临时文件加 `rename` 替换原文件。`saveRegistry` 只用于完整初始化；不要用旧快照执行运行时修改。模型迁移也走同一入口。`aliases.json` 的增删改使用同样的锁；Claude / OpenCode profile 的模型修改与共享 JSON 写函数也已改为原子替换。

损坏恢复：注册表只有在文件不存在时才返回空表。解析失败或 `accounts` 不是数组时会报出文件路径和备份目录，拒绝后续保存，并保留原文件字节。先保存损坏文件的副本，再从报错指定的备份目录选择一份已核实账号齐全的 JSON 恢复到原路径；不要用空表覆盖。此过程不需要登录、登出或刷新账号。

## 3. OpenCode

| 状态 | 位置 | 读写者 |
|---|---|---|
| Go key（V1/V2） | `~/.claudex-switch/opencode/profiles/<id>/…/auth.json` | add / refresh 写；V1 refresh 由 OpenCode TUI 在**原文件上**改；run 以 `OPENCODE_AUTH_CONTENT` 注入，会话不受后续改动影响 |
| 订阅（Console） | 每个 profile 私有 SQLite + 私有 XDG 目录 | 登录在暂存目录完成，核对身份后才发布；启动 / 登录 / 删除持短期 admission 锁，运行窗口各持 PID 租约；本机刷新进程统一兑换并落盘，额度查询使用原始 Console 地址 |
| V2 API-key 私有 DB | profile 私有 | 每次 `--run` 同步新凭据并删除本 profile 旧凭据行（runtime.ts:1003-1011），锁只在同步期间持有 |
| 全局 OpenCode 数据 | `~/.local/share/opencode` | 只读（导入） |

订阅的多窗口机制见[完整说明](./opencode-multi-session.md)。本机进程只监听 `127.0.0.1`；除令牌兑换外，仅转发原始 Console 的 `/api/v2/config`、`/api/user`、`/api/orgs` 三个只读 GET，不跟随跳转。推理地址保持原值。原生多个进程可能在 HTTP 响应之后再次写库，因此兑换结果与 `claudex_console_token` 最新值在同一事务提交；触发器拒绝过期快照写回。最后一个租约退出时，同一事务还原 `metadata.server` 并移除该凭据的写入保护，之后原生登录与刷新可独立工作。进程异常退出或重启后的下一次启动会先处理失效租约和遗留本机地址；其他窗口仍存活时则在原端口恢复刷新进程。

## 4. Antigravity / Cursor / WorkBuddy

| 状态 | 位置 | 读写者 |
|---|---|---|
| agy 原生 token | `~/.claude-profiles/<p>/agy-native/antigravity-cli/antigravity-oauth-token` | `refresh` 与 `--run` 都以 `agy --gemini_dir <私有>` + `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` 在原位读写（refresh.ts:286，run.ts:804），无暂存、无身份核对、无会话租约 |
| CLIProxyAPI 授权目录（agy / Cursor / WorkBuddy 经代理） | `~/.claudex-switch/cliproxyapi/<id>/auth…` | 登录写暂存目录、核对 `authIdentity` 后整体替换并留备份（managed.ts:1822-1862）；有 `--run` 租约时拒绝 |
| CodeBuddy 自己的登录（WorkBuddy 原生 `--run`） | macOS `~/Library/Application Support/CodeBuddyExtension/Data/Public/auth`，不随 `CODEBUDDY_CONFIG_DIR` 移动 | 不读不写：会话经环境变量拿到该别名的 access token（不含 refresh token），`CODEBUDDY_CREDENTIALS_IN_MEMORY=1` 让会话内的 `/login`、`/logout` 不落盘；运行期间持租约，拒绝刷新和清除（native-codebuddy.ts） |
| 订阅插件 `plugin-auth.json` | CLIProxy profile 目录 | 登录暂存后 rename；`list` 额度刷新与常驻代理都可能写，**仅进程内串行** |
| Cursor 原生运行 | `CURSOR_CONFIG_DIR` 私有、`AGENT_CLI_CREDENTIAL_STORE=memory`、只注入 access token | 会话不受外部刷新影响 |

## 5. 违反点清单（按五条规则逐条对照）

查找方法：对上面每份状态，列出全部读写入口，逐条问"这个入口在别的别名 / 别的终端 / 失败时会不会让 R1–R5 不成立"。Claude 部分逐行读 add / refresh / use / run / list / purge / profiles；其余 provider 由只读子代理逐文件梳理、主代理抽查关键行（add.ts:651-674、auth.ts:266-279、run-home.ts:101-119、use.ts:157-161 已核）。首轮共 **25** 处：Claude 10（含修复中发现的 C10）、Codex 8、OpenCode 3、Antigravity 2、Cursor/WorkBuddy 2。评审 r1 与各 provider 流程测试又找到 **6** 处（C11 C12 C13 X9 O4 A3），评审 r2 又找到 1 处（X10），评审 r3 又找到 2 处（X11 X12），合计 34 处。"状态"列为当前状态；测试名指 `tests/account-flows*.test.ts` 中的用例。

| # | 位置 | 规则 | 场景 | 状态 |
|---|---|---|---|---|
| C1 | add.ts:366,391 / profiles.ts:272 | R5 R1 | `add B` 清空并改写全局槽、把 B 设为全局默认：另一终端里普通 `claude`（默认 A）下一次重读即变成 B | 已修 2b1927d（测试 1c） |
| C2 | refresh.ts:224-262 | R5 R4 | `refresh B` 把全局默认改成 B；取消登录后全局仍停在 B（原默认 A 没恢复） | 已修 2b1927d（测试 2b、4） |
| C3 | add.ts（≤v1.33.1） | R2 | `auth logout` 吊销全局槽所在授权（=默认别名的授权） | v1.33.2 已修；流程测试覆盖 |
| C4 | add.ts / refresh.ts（≤v1.33.0） | R2 R1 | 会话内 shell 里的 `add`/`refresh` 继承私有槽 env，登出并覆盖该别名 | v1.33.1 已修；流程测试覆盖 |
| C5 | profiles.ts:386-400 | R3 | 切走旧默认别名时，用全局槽**无条件**覆盖其快照；全局槽若比快照旧（快照已被 `--run` 退出同步或 `list` 更新）即倒退 | 已修 2ea3145（测试 5c） |
| C6 | profiles.ts:444-462 | R3 | `use A` 时全局槽已是 A：保留全局槽并用它覆盖 S(A)，即使 I(A)/S(A) 更新（全局那份的 refresh token 已被轮换作废） | 已修 2ea3145（测试 5a） |
| C7 | profiles.ts:369 | R3 | A 已是默认且"已应用"时 `use A` 直接返回，全局槽里作废的旧副本永远不被更新的副本替换 | 已修 2ea3145（测试 5a） |
| C8 | 架构 | R2 R5 | 同一授权同时存在于全局槽与 I(A)（`use A` 后再 `A --run`）：一边刷新，另一边 refresh token 失效 | 顺序部分已修 48c0d7b（退出时把新 token 交给仍是同账号的全局槽；测试 5d）；**并发部分未修**：需测试账号判定，见第 6 节 |
| C9 | tests/*（Keychain 不随 HOME 隔离） | R2 | 某测试文件不设 `CLAUDEX_FORCE_FILE_CREDENTIALS=1` 就会读写真实 Keychain 全局槽（list.test.ts 的 afterEach 会删掉该变量）；本次基线实测 0 次调用，属潜在风险 | 已修 f0f2012（preload 测试 Keychain；守卫测试 home-isolation "test keychain"） |
| C10 | profiles.ts:291-306（`addApiKeyProfile`，经 accounts/create.ts:102） | R5 R1 | 添加 Claude API-key 账号即激活：删除全局 OAuth 登录、改写 settings.json，普通 `claude` 会话变成"未登录"或改走 API key | 已修 2b1927d（测试 1d） |
| X1 | add.ts:671-674，create.ts:170 | R5 R1 | Codex `add` 把新账号设为全局默认并改写 `~/.codex/auth.json`，普通 `codex` / 默认账号 `--run` 会话被换号 | 已修 3e2a429（测试 codex 1） |
| X2 | use.ts:157-161 | R3 | `use A` 未先折回 A 的 run home 里更新的 token，把较旧快照写进全局 | 已修 3752d68（测试 codex 5） |
| X3 | auth.ts:266-279 | R3 | `syncActiveAuthSnapshot` 无 `last_refresh` 防倒退（`syncCodexRunAuth` 有），较旧的全局 auth 可覆盖较新的快照 | 已修 3752d68（测试 codex 5） |
| X4 | refresh.ts:419-453 | R1 R2 | 同邮箱另一组织登录时把 A 的 key 迁到已被 B 占用的 key，覆盖 B 的快照 | 已修 b926e3f（测试 codex 4b，合成同用户双组织） |
| X5 | usage.ts / app-server.ts | R2 R5 | 额度刷新在快照副本上轮换 refresh token，正在运行的私有 `B --run` 持旧副本 | 1b4ae4c 的事后同步仍有刷新竞态；本轮改为额度进程只接收 access token，永不刷新。流程测试 `codex list access-only quota` 覆盖成功、刷新请求、403 和服务不可用 |
| X6 | refresh.ts + run-home.ts | R3 | `refresh A` 后私有 run 仍持旧登录，之后折回快照 | 本轮在保存新登录后原子更新目标已有的 run-home，测试 `codex refresh B publishes the new grant only to B` 校验新凭据发布和其他账号字节不变。真实重新登录是否影响旧服务端授权未验证；无 logout/revoke 调用不能证明服务端不撤销旧授权 |
| X7 | accounts/purge.ts:70-92 | R5 R4 | Codex purge 不查运行中会话；错误被吞后仍删别名 | 排除（机制）：purge 只作用于用户明确要删除的这个别名，不碰其他别名或全局；吞错时注册表项与快照留在原处（凭据未丢，`import` 可重建别名），不违反 R4「不丢失原本有效的凭据」 |
| X8 | refresh.ts:433-464 | R4 | 非原子：中途崩溃时全局 auth 已切、注册表仍旧 | 排除（机制）：每个中间状态都保留同一账号的有效授权——同 key 时先写新授权（旧授权不被吊销）；迁移 key 时旧快照直到最后一步才删，崩溃后 `use` 恢复旧快照即可用 |
| O1 | refresh.ts:163-176 | R4 | V1 refresh 在原 auth.json 上让 TUI 改，失败 / 改坏无法回滚 | 已修 2871e01（TUI 在一次性 profile 副本上运行，干净退出且有新 Go 凭据才原子提交；测试 OpenCode 4） |
| O2 | runtime.ts:1003-1011 | R5 | V2 API-key 第二个同别名 `--run` 删除第一个会话正在用的凭据行 | 已修 9e8af66（每个会话持 PID 租约，有活租约时不删旧行；测试 OpenCode 5） |
| O3 | opencode/profiles.ts（remove） | R5 | Go key 别名 purge 不等运行中会话 | V2 已修 93a3d63（有活租约时拒绝删除；测试 OpenCode 6）；V1 排除（机制）：`--run` 启动时以 `OPENCODE_AUTH_CONTENT` 注入 key，此后不再读 profile，同一测试的 V1 分支证明 purge 后会话仍可用 |
| A1 | refresh.ts:286-301 | R4 R1 | agy 原生 refresh 原位登录、无身份核对；取消时旧 token 仍在却报"ready" | 已修 64fedfc（在空暂存目录登录，只有同账号（token 的 `id_token_email`）的非空 token 才替换；取消 / 换号 / 读不出账号均不改动；测试 agy native 4a、4b） |
| A2 | run.ts:804-823 | R5 | agy 原生会话无租约，purge / refresh 不知道它在跑 | 已修 1d19653（原生会话持 PID 租约，`removeProfile` 有活租约时拒绝；refresh 走暂存与同账号替换，不需租约；测试 agy native purge、native 2） |
| W1 | subscription-plugins/index.ts:162-209 | R1 | "跟随桌面 App 账号"的登录方式让别名身份随桌面 App 变 | WorkBuddy 已修 a736c83（保留选项，每次使用核对桌面登录的 uid 与登录时记录的一致，否则拒绝；测试 WorkBuddy W1）；Cursor 经代理已修 e847bc1（评审 r2 CF6：核对需读 cursor-agent 的 Keychain token，做不到，故移除该登录选项；已存的跟随型别名使用时拒绝并提示 `refresh` 改浏览器登录；测试 "proxy identity" 三条） |
| W2 | subscription-plugins/index.ts:99-122 | R3 | `plugin-auth.json` 只有进程内串行，`list` 与常驻代理并发刷新可互相覆盖 | 已修 4617580（跨进程锁 + 锁内重读 + "从已不在库中的凭据构造的写入一律丢弃"；测试 WorkBuddy W2 两条） |
| C11 | login.ts:55-74，refresh.ts:249（评审 F2） | R1 R4 | 核验输入缺失时放行：暂存登录读不到账号元数据、或别名有组织记录而登录缺组织，refresh B 仍把 C 的授权提交进 B | 已修 6bb4006（读不出身份即不提交；有组织记录必须一致；无身份记录的旧别名需用户确认，默认否；测试 4b、4c、4d） |
| C12 | add.ts:338 → profiles.ts:273（评审 F5） | R5 | `add` 的"导入当前会话"分支仍走激活式 `addOAuthProfile`，改写全局设置与默认指针 | 已修 a60439a（只保存；切换时按账号把全局槽折回其真正所有者；测试 1f） |
| C13 | 回执 §6 测试命令（评审 F1） | R1 R2 | macOS Keychain 不随 HOME 隔离：临时 HOME 里的 `add` 仍看到真实全局登录并默认导入为 cxtest | 已修 62101bf（专用探针 `scripts/verify-claude-staged-login.ts` 只走暂存登录；测试 Keychain 支持跨 HOME 共享后端；测试 1e） |
| X9 | run.ts:474，run-home.ts:39（评审 F3） | R5 R1 | 默认 Codex 账号的 `--run` 直接用 `~/.codex/auth.json`，之后 `use B` 改写它，运行中的 A 会话变成 B | 已修 17f7a17（在 `use` 一侧守住：默认账号的 `--run` 持 PID 租约 `~/.claudex-switch/codex-default-sessions/`，有活租约时 `use` 其他 Codex 账号拒绝并列出会话，`--force` 照旧切换并提示会话随之换号；测试 codex 3c）。c3bcfe2 曾改为默认账号也用私有 run home，评审 r2 F2 指出这形成两份副本互相轮换作废（测试 codex 3b 在 c3bcfe2 上红），已撤回 |
| X10 | usage.ts:108-113（评审 r2 F1） | R3 | `list` 额度刷新时全局副本与快照不同就把全局写回快照；快照刚从 run home 折回较新 token、全局落后时，快照倒退为已作废的旧 token，全局也仍是旧的 | 已修 75fb3c5（全局不比原副本旧才保留全局，否则保存新版本并写给全局；测试 codex 5c，含"全局较新"对照） |
| X11 | run.ts:457/495/675（评审 r3 F1） | R1 R2 | 默认账号的 `--run` 不设 `CODEX_HOME`，继承调用者的：在 `b --run` 的 shell 里启动默认 `a --run`，请求以 B 身份发出 | 已修 8ac7f8a（显式设为管理的 `~/.codex`，仍共享同一份全局登录；测试 codex 3d） |
| X12 | run-home.ts `finishCodexRunHome`（评审 r3 F2） | R3 R5 | 私有 `a --run` 运行中 `use a` 成为默认，之后会话内轮换，退出只写快照，`~/.codex` 留着已作废的 token，普通 `codex` 失败 | 已修 62c35b9（退出时账号仍为默认、全局同身份且全局比快照旧，才把快照交给全局；测试 codex 5d，对照 codex 5e：普通 codex 已自行刷新则保留全局） |
| O4 | add.ts（Console / Go add），refresh.ts（OpenCode 各成功路径） | R5（只有 `use` 改默认） | OpenCode 的 add / refresh 把别名设为默认 | 已修 b509ba6（测试 OpenCode 1、4b、console 1、console 4） |
| A3 | agy 自身 UI（`<alias> --run` 中 token 过期时） | R1 | agy 在会话里要求重新登录时直接写原生 token，claudex-switch 无法拦截核对身份 | 未修：发生在 agy 自己的界面内；可选缓解是会话前后比较 `id_token_email` 并提示，需先用真实 token 文件确认字段存在（见第 6 节） |

不是违反（已核）：Codex `codex login` 与 OpenCode Console 登录均在暂存空间完成并核对身份；CLIProxyAPI 登录暂存 + 备份 + 租约；Cursor 原生会话只在内存持 token；`remove`（仅删别名）不碰凭据；全仓库除 Claude 旧版 `add` 外无 logout / revoke 调用。

## 6. 处理结果

### 6.1 现行结构

- **Claude**（2b1927d、6bb4006、a60439a）：`add` / `refresh` 在 `~/.claudex-switch/claude-login/login-*` 一次性私有空间里运行 `claude auth login`（`CLAUDE_SECURESTORAGE_CONFIG_DIR` / `CLAUDE_CONFIG_DIR` 指向它，会话私有槽 env 与注入 token 已去掉），读出授权与账号后删掉暂存槽。读不出账号身份的登录一律不提交。`add` 只保存；"导入当前会话"也只保存。`refresh` 只在账号（及记录过的组织）一致时提交到该别名的快照、`--run` 槽，以及"全局槽本来就是这个账号"时的全局槽。切换时全局槽按账号折回其所有者，任何副本都不被更旧的副本覆盖；`--run` 退出时新 token 回到快照，并在全局槽仍是同账号时回到全局槽。
- **Codex**（3e2a429、3752d68、b926e3f、1b4ae4c、17f7a17、75fb3c5、8ac7f8a、62c35b9）：`add` 只保存；非默认账号的 `--run` 在 `~/.claudex-switch/codex-run/<key>` 私有 home 运行，默认账号的 `--run` 显式以 `CODEX_HOME=~/.codex` 运行（与普通 `codex` 共用一份登录，不继承调用者的 `CODEX_HOME`）并持租约；私有运行期间账号成为默认的，退出时把较新的 token 交给 `~/.codex`，有活租约时 `use` 其他账号拒绝、`--force` 才切换；`use` 与快照同步不让 token 倒退；refresh 不迁移到已被占用的 key；额度刷新不让运行中会话的 refresh token 作废，全局落后时把新版本交给全局。
- **OpenCode**（b509ba6、2871e01、9e8af66、93a3d63）：add / refresh 不改默认；V1 refresh 在副本上运行 TUI；V2 Go-key 会话持 PID 租约（`v2-runtime/sessions/<uuid>.json`），有活租约时不删旧凭据行、不允许 purge。
- **Antigravity**（64fedfc、1d19653）：原生 refresh 在空暂存目录登录、同账号才替换；原生会话持 PID 租约（`<profile>/agy-native-sessions`），`removeProfile` 有活租约时拒绝。
- **WorkBuddy / Cursor**（4617580、a736c83、e847bc1）：`plugin-auth.json` 的续期与写入在跨进程锁内进行；WorkBuddy 桌面登录方式每次使用核对 uid；Cursor 经代理只用浏览器登录（不再跟随 cursor-agent）。
- 默认账号只由 `use` 改变（所有 provider）。

### 6.2 已修

C1 C2 C5 C6 C7 C9 C10 C11 C12 C13，C8 的顺序部分；X1 X2 X3 X4 X5 X9 X10 X11 X12；O1 O2 O3（V2）O4；A1 A2；W1 W2。C3 C4 为 v1.33.1 / v1.33.2 已修，流程测试覆盖其回退。

### 6.3 排除（机制依据，详见第 5 节表内）

X6、X7、X8、O3（V1）。

### 6.4 未修：需要真实账号或用户决定

| # | 为什么离线判定不了 | 能判定的真实观察 |
|---|---|---|
| C8 并发部分 | 取决于 Anthropic 对已轮换 refresh token 的处理（立即拒绝还是有宽限期），合成服务只能假设 | 用测试账号：`use cxtest` 后同时开普通 `claude` 和 `cxtest --run`，让两边各自过期刷新一次（或等 8 小时），看后刷新的一方是否被要求重新登录 |
| A3 | 发生在 agy 自己的界面内；且 A1 依赖的 `id_token_email` 字段名来自 agy 二进制字符串，未读过真实 token 文件 | 列出真实 `antigravity-oauth-token` 的顶层 JSON 键名（不打印值），确认含 `id_token_email`；若不含，A1 的 refresh 会退回"请用户确认"，仍安全 |
| O2 的前提 | 真实 V2 TUI 是每次请求按启动时选中的凭据行查找，还是每次重读活动行 | 任一 key：先开 `A --run`（V2），再开第二个 `A --run`，在第一个里发一句话：报 "credential not found" 即确认问题存在；报供应商 401 说明它重读活动行。两种情况下修复都成立 |

登录窗口验证：`bun scripts/verify-private-browser.ts` 用本机真实的 claude / codex / opencode 走到打开登录页为止，确认请求的是无痕窗口；不弹窗、不登录、不读账号。

验证工具：`scripts/verify-claude-staged-login.ts`（只走暂存登录，在新的临时 HOME 里保存为 `cxtest` 并 `--run` 一次，结束删掉其私有槽；不读写 `Claude Code-credentials`）。
