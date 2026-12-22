# 本机 CLIProxyAPI：设计与使用

## 列表中的套餐与额度

`list` 查询 Antigravity 的额度汇总接口，并按服务端返回的模型组分别显示 5 小时 / 每周剩余额度；不会将 Claude/GPT 组的额度当成 Gemini 的额度。有 Gemini 数据时先显示 Gemini，再显示 Claude/GPT；只有 Claude/GPT 数据时只显示带标签的该组，不推断 Gemini 额度。Claude/GPT 指 Antigravity 提供的 Claude 和 GPT 模型共用的额度。WorkBuddy 复用已安装插件的套餐与积分查询。示例（数值会随用量变化）：

```text
── Antigravity ──
  agy        someone@gmail.com  running  gemini-3.8-flash-high  Gemini 5h 92% · wk 40% · Claude/GPT 5h 100% · wk 7% Thu20
── WorkBuddy AI (international) ──
  workbuddy  Free  someone@example.com  running  deepseek-v4.1-flash  credits 0% (0/350 left)
```

`list` 将 Antigravity、WorkBuddy (China)、WorkBuddy AI (international)、Cursor 分区显示，只显示已有账号的分区。ChatGPT 代理账号从人类可读的 `list`、无参数选择器和 `current` 隐藏；`add` 不再提供该类型。已有别名仍可运行、重命名、移除及清理；`list --json` 保留完整清单与原有字段。

代理邮箱以灰色显示在套餐之后；选择器和 `current` 同样显示可用的邮箱。邮箱只从现有本地登录记录读取，不增加网络请求。Antigravity 使用登录记录的 `email`，Cursor 使用插件保存的邮箱 `accountId`；WorkBuddy 仅在本地 `email` 或 `accountId` 本身是邮箱时显示。当前 WorkBuddy 插件通常只保存昵称、手机号或 UID，查不到邮箱时留空，不把昵称或 UID 当成邮箱，也不显示占位文字。

积分为零只表示收费模型的积分耗尽，不代表 x0.00 免费模型不能用。查不到的套餐、额度不显示 `unknown` / `quota unavailable`。接口超时或令牌尚未续期时，有历史额度就保留并标出时间，无历史数据就隐藏。Antigravity 的登录续期仍由 CLIProxyAPI 管理，查询不会另行轮换其令牌。`list --cached` 复用后台缓存；`--no-usage` 不请求额度。

## Antigravity / WorkBuddy / Cursor 订阅

可用 `claudex-switch add wb2`，选择 `WorkBuddy Subscription`（再选国际版 / 国内版）、`Antigravity Subscription — agy (Gemini)` 或 `Cursor Subscription`，完成现有登录流程后保存订阅。之后用 `claudex-switch wb2 --run --cliproxy claudecode`，自动配置本机代理并启动 Claude Code 前端。菜单不再单列「Claude Code · WorkBuddy / Antigravity / Cursor」组合。

旧组合创建的别名保留原有登录，直接使用同一条 `--cliproxy claudecode` 命令即可；`claudex-switch wb2 cc` 仍等价于 `--run --cliproxy claudecode`，包括 `--model hy4free -p "提示词"` 一次性调用。bare `--run` 现在按订阅选择原生前端：AGY 启动 `agy`，使用它自己的原生登录；Cursor 启动 `cursor agent`，WorkBuddy 启动 `codebuddy`，两者使用该别名保存的订阅登录，不启动代理。`list`、`rename`、`remove`、`purge`、`model` 和 `webconfig` 按现有账号流程管理；`claudex-switch wb2` 或 `use wb2` 切为全局默认，之后裸 `claude` 使用它。

`claudex-switch refresh agy` 在一个空的暂存目录里打开原生 agy，用该别名的 Google 账号登录后退出；只有登录的是同一账号（token 中的 `id_token_email`）时才替换 `agy --run` 使用的登录，取消、未登录或换了账号都保持原登录不变并返回失败；读不出账号时会询问是否保存（默认否）。每个别名独立使用 `~/.claude-profiles/<profile>/agy-native`，并强制使用文件存储，避免共用 macOS Keychain 登录。正在运行的 `agy --run` 不受刷新影响；它运行期间删除该账号会被拒绝。要重新登录 Claude Code 代理，运行 `claudex-switch refresh agy --cliproxy claudecode`；代理仍核对原账号身份。其他订阅的 `refresh <alias>` 流程保持原样。

```bash
claudex-switch agy --run --cliproxy claudecode
claudex-switch workbuddy --run --cliproxy claudecode
claudex-switch workbuddy-ai --run --cliproxy claudecode
claudex-switch cursor --run --cliproxy claudecode
```

Antigravity（agy / Gemini 订阅）首次运行时先确认代理使用风险，再完成浏览器登录；也可以通过 `add` 保存自定义别名。后续 `--cliproxy claudecode` 复用该订阅，在 Claude Code 的 `/model` 菜单选择其目录中的 Claude、Gemini 等模型。

首次运行 `workbuddy` 先选区域：国际版（workbuddy.ai）或国内版（workbuddy.cn），选定后该别名固定使用此版本；`workbuddy-ai` 直接使用国际版，无需选择。两个版本账号互不通用，登录与模型目录分别保存。之后选择登录方式，成功后建立别名；后续直接启动 Claude Code，在 `/model` 中选择该账号目录提供的模型。未指定 `--model` 时仍由 Claude Code 选择，不强制主模型；已保存但该订阅不存在的默认模型映射到该订阅的对应档位。不同版本的模型只要仍在订阅目录中就保留。

上下文窗口取自订阅目录：Claude Code 不认识这些模型 ID，默认按 200K 计算，1M 的模型会过早压缩。现在每个模型按订阅报告的窗口压缩（如 WorkBuddy AI 的 deepseek-v4.1-flash 为 1M，kimi-k2.6 为 256K），`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` 等百分比设置按此窗口生效。旧账号在代理空闲时下次启动会自动重启并补齐窗口。

WorkBuddy 按积分计费。目录标出免费（x0.00）模型时，Claude Code 的四个档位以及它自己的模型 ID（包括共享设置里 `/model` 存下的 `claude-opus-5-6`）默认都映射到窗口最大的免费模型，WorkBuddy AI 上是 `deepseek-v4.1-flash`（1M）。此前主档位默认映射到目录第一项 Auto（`default-model`，按实际路由扣积分，窗口 176K），haiku 档映射到 `glm-5.3-flash`（x0.08），不带 `--model` 启动时会悄悄消耗积分。免费计划的积分用完后，这两个模型返回 `14018 Credits exhausted`，免费模型照常可用。已有账号的代理空闲时，下次启动会自动重启；此前自动选中的付费档位迁移一次。之后若在私有 `.env` 里把档位手动改成付费模型，会保留；也可以随时在 `/model` 里选付费模型。

WorkBuddy（国内版与国际版）的 auto mode 权限分类器默认使用 `deepseek-v4.1-flash`（目录中存在时）；不设置时跟随 sonnet 档位，每次判定工具调用都会请求一次。此设置只写入该账号 `--run` 的私有设置文件，不影响普通 Claude Code 及其他账号；可在账号自定义 env 中设置 `CLAUDE_CODE_AUTO_MODE_MODEL` 覆盖。

WorkBuddy 只接受流式请求（否则报 `11101 Non-stream chat request is currently not supported`）。Claude Code 的分类器、标题等附带请求及流式失败后的重试是非流式的，本地桥会改用流式请求再合并为一次完整回复。旧版桥在代理空闲时下次启动会自动重启。

WorkBuddy 的非流式请求没有明确指定推理强度时，本地桥设置 `reasoning_effort=none`。hy4free 默认会思考；实测 auto mode 分类请求的 2112 个输出 token 全部用于思考，没有留下判定文本，因而反复显示 `auto mode's check had no usable answer`。关闭这类请求的额外思考后，同一检查用 8 个输出 token 返回有效判定。主对话的流式请求及显式指定的推理强度仍照常传递；此修复保留分类检查，不会自动放行工具。旧会话需退出后重新启动，空闲旧桥会自动替换。排查步骤见项目 [proxy-auto-mode skill](../skills/proxy-auto-mode/SKILL.md)。

内部复用 [Cursor](https://github.com/magpie-community/plugins/tree/main/packages/cursor) 与 [WorkBuddy](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy) 独立插件，随 claudex-switch 分发，无需安装完整 magpie。插件负责订阅登录、续期和原生协议；CLIProxyAPI 负责 Anthropic Messages 转换。请求由本机发往对应订阅服务。

浏览器登录使用 claudex-switch 私有目录中的 `plugin-auth.json`（0600）。WorkBuddy 可选沿用桌面应用登录：只保存引用，不复制其轮换令牌，每次使用核对桌面当前登录的 uid 与添加时记录的一致，不一致即拒绝。Cursor 经代理不再提供"沿用 cursor-agent 登录"（无法在不读 Keychain 的前提下核对其身份），旧别名使用时会提示 `refresh <alias>` 改为浏览器登录。`refresh <alias>` 可重新登录，取消或登录错账号不会替换原凭据；使用中的 Claude Code 代理会话会阻止刷新及删除。

Cursor 原生启动可直接用 `claudex-switch <别名> --run`。程序优先运行 `cursor-agent`，未找到时使用 `cursor agent`，把该别名的浏览器凭据传给原生 CLI；配置目录按别名底层 profile 隔离，凭据只放进子进程内存，不修改原生默认登录。首次未登录、登录过期或此前只保存原应用引用时，会要求独立浏览器登录。两个别名可同时运行；改名后沿用原登录和配置。`refresh <别名>` 更新原生与代理共用的订阅凭据。`--model`、`--print`、`--resume` 等原生参数照常传递。

希望保存多个同类账号时，可先 `rename cursor cursor-work`，再运行首次命令建立另一个 `cursor` 别名。`--run` 不改变全局活跃账号。模型目录在代理启动时获取；订阅增加新模型后，结束该账号会话并运行 `doctor <alias> --restart` 刷新。已有代理供多窗口复用，不因另开窗口而重启。

验证证据：[真实客户端配合合成上游](receipts/subscription-bridge-synthetic.json)，覆盖安装命令入口、auto 模式及两个独立 Read 回合。可在构建后运行 `bun scripts/verify-subscription-bridge.ts --binary <cliproxyapi路径> --claude <claude路径>` 复测；它使用临时 HOME 和合成授权，阻断外部请求，不验证真实订阅授权或额度。

## auto mode 提示与 429 配额错误

出现 “this session isn't eligible … requests go through 127.0.0.1” 表示网关无法提供新版服务端分类器，并非模型请求失败。对于本项目的协议转换上游，默认设置 `CLAUDE_CODE_AUTO_MODE_SERVER=0`，使用 Claude Code 原有的客户端分类检查。auto mode 保持可用；这**不会获得免费的服务端分类器，也不会免除客户端分类请求的用量**。需要显式覆盖时，可在账号自定义环境变量中设置该值；切换到其他类型账号会清理本项目生成的默认值。[官方说明](https://code.claude.com/docs/en/auto-mode-classifier-billing)

WorkBuddy 的 429 有两种：

- `6004` 是频率上限，报文写明重置时间（UTC+8）。本地桥把它转成 `Retry-After`，CLIProxyAPI 于是只冷却该模型，正好冷却到重置时刻；期间本机直接拒绝，不再请求 WorkBuddy。此前没有 `Retry-After` 时，冷却从 1 秒起翻倍，最长 30 分钟，可能比实际重置晚近半小时恢复。冷却期间可在 `/model` 换另一个免费模型继续。
- `14018` 是积分用尽，只拒绝收费模型，错误信息会列出仍可用的 x0.00 模型。

Claude Code 收到 429 会自动重试，实测约 10 次、3 分钟后报错停下。

截图中的 `429 / Individual quota reached / RESOURCE_EXHAUSTED` 是另一件事：Antigravity 个人配额耗尽，错误当时显示约 97 小时后重置。重启代理、重新登录及上述分类器设置都不能恢复配额；等待重置，或自行切换有可用额度的账号 / 模型。`doctor <alias> --live` 会消耗少量额度，配额耗尽时不应反复运行。

本功能让已有 `claudex-switch <alias> --run` 工作流可在 Claude Code 中使用 ChatGPT 登录。v1.21.0 起同一套代理还支持 OpenCode Go 和 Antigravity，并可通过 `--cliproxy claudecode` 直接借用已有别名的额度，见文末[「多上游与 `--cliproxy`」](#多上游与---cliproxy)。新增账号时完成一次独立 OAuth 登录，此后代理启动、端口选择、客户端密钥和模型映射由项目管理。既有 Claude OAuth、Claude API Key 和 Codex 账号类型保持原用途。

## 旧 ChatGPT 代理账号的输出约定

```text
$ claudex-switch chatgpt --run
  ● Running claude --permission-mode auto --model gpt-6.3-astra --settings <私有配置路径>
```

上述为格式示例，提示符和本机路径可随终端不同。启动输出不包含生成的客户端密钥。`--model` 会按项目既有规则保存为该账号下次启动的默认模型；其后的 effort 只影响本次运行。用 `claudex-switch model chatgpt fable` 可恢复默认。

## 执行方案与配置边界

1. WorkBuddy、Antigravity 和 Cursor 的新增流程复用本机代理管理；旧 ChatGPT 代理账号继续兼容。优先检测 `cliproxyapi` / `cli-proxy-api`，macOS 缺少时允许确认后由 Homebrew 安装。不运行 `brew services`，不自行安装 Homebrew。
2. 为每个账号生成稳定 UUID，作为独立存储和代理的标识；显示别名仅指向该 profile。重命名不搬迁登录态，删除别名后复用名称不会覆盖旧账号。
3. CLIProxyAPI 自己完成 ChatGPT OAuth，不读取或复制现有 Codex 登录。先写临时认证目录，检查仅有一个有效 Codex 凭据，再替换。刷新时核验同一账号的单向身份指纹，登录失败、取消或换错账号不覆盖原登录。
4. 每账号一个回环代理，同账号的多个会话复用它，不同账号不混池。生成配置固定监听 `127.0.0.1`，使用随机客户端密钥，禁用管理接口和控制面板；密钥不会放到命令行参数。
5. 所有 `local-cliproxyapi` 账号（包括 WorkBuddy、agy）均可切为全局默认账号；新增只保存账号，编辑当前全局账号时同步设置。Antigravity、Cursor 和 WorkBuddy 的 `--run` 默认启动原生终端。使用 `--cliproxy claudecode`（或 `cc` 简写）启动 Claude Code 时，给 Claude 独立配置和凭据目录，通过私有 `--settings` 文件注入路由。预先覆盖全局切换可写入的路由键，并保留启动时的模型设置，所以 OAuth、API Key 和代理独立会话不受之后的全局切换影响。保留正常配置发现，不加 `--bare`；中和继承的 OAuth token、Bedrock/Vertex/Foundry 路由，避免走错账号。未使用 `--run`、或由旧版启动器启动的会话会跟随全局切换，因为 Claude Code 会重新加载共享 `settings.json`。

所有 Claude `--run` 类型的用户 `settings.json` 在每次启动时从当前全局设置重建，再通过私有覆盖文件应用该账号的路由、模型和 env。全局 hooks、permissions、autoMode 规则和用户自定义键会进入下一次启动；旧符号链接和 v1.27.0 已生成的私有文件都会自动刷新。会话中的 `/model` 或其他用户设置写入只影响私有副本，不写回全局，下一次启动会被丢弃。要让设置长期生效，请修改共享用户设置，或用 `model` / `webconfig` 保存账号配置。此重建仅针对私有用户 `settings.json`，项目级配置写入仍正常保留。技能、agents、hooks 所需文件和 CLAUDE.md 继续共享，项目配置仍从启动目录发现。
6. 列表和普通 doctor 不请求上游模型。doctor 检查本机配置、认证文件、进程归属，运行中的代理另做本机鉴权探测；`--live` 明确只验证 Luna，不代表所有模型或剩余额度均可用。
7. 并发启动、登录和生命周期操作用锁串行化；`--run` 持有会话租约，防止使用中被刷新、重启或清理。停止进程前核验其归属；不按模糊进程名杀进程。

## 模型与 FORCE 的含义

| 入口 | 映射 | effort |
|---|---|---|
| 默认 / Fable | `gpt-6.3-astra` | 正常继承 Claude 当前设置 |
| Opus / Sonnet | `gpt-6.1-terra` | 正常继承 Claude 当前设置 |
| Haiku | `gpt-6-luna` | 正常继承 Claude 当前设置 |
| 普通子代理 | `claudex-terra-max` → `gpt-6.1-terra` | 仅该私有别名强制 `max` |

Fable / Opus / Sonnet 映射适用于新账号；已有账号保留保存的映射。子代理映射在代理下次空闲重启后更新。

`CLAUDE_CODE_SUBAGENT_MODEL` 设置子代理模型；`CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` 要求 Claude Code 强制使用它，包括通常自行指定模型的 Explore、Plan 等。FORCE 自身不设置推理强度，因此代理还对私有别名添加精确的 `reasoning.effort=max` 覆盖。主对话直接调用 Terra 时不匹配这条覆盖规则。

需要 Claude Code 2.1.257+；fork 模式以及 skill 子代理中显式的 `model: inherit` 仍存在继承主模型的上游例外，不能承诺所有继承机制均被 FORCE 改写。参见 [Claude Code 子代理文档](https://code.claude.com/docs/en/sub-agents)。

## 本机数据与手动配置

账号私有目录是 `~/.claudex-switch/cliproxyapi/<profile-id>/`，不是用户给别名的名称。

- `.env`：项目生成的客户端密钥和可选主模型映射，是配置源；目录 `0700`，敏感文件 `0600`。不要把它提交到版本库或粘贴到聊天中。
- `auth/`：CLIProxyAPI 的独立 OAuth 凭据。不要手动放入其他账号文件；多个凭据会被视为异常。
- `runtime.yaml`：根据私有配置生成，含仅供本机客户端使用的密钥。修改生成文件会被 doctor 识别为漂移；应修改配置源后重启。
- `claude-settings.json`：供 Claude Code 加载的私有配置文件，命令行只传其路径。

默认无需修改任何值。需要自定义时，用户可自行编辑私有 `.env` 中的 `CLAUDEX_CLIPROXYAPI_FABLE_MODEL`、`CLAUDEX_CLIPROXYAPI_OPUS_MODEL`、`CLAUDEX_CLIPROXYAPI_SONNET_MODEL`、`CLAUDEX_CLIPROXYAPI_HAIKU_MODEL`。不要随意更换 `CLAUDEX_CLIPROXYAPI_CLIENT_API_KEY`；停止相关会话，重启代理，再运行账号。子代理的 Terra/max 规则固定，不提供账号池或远端代理部署设置。

代理以该私有目录为工作目录，并清理上游远端凭据存储、部署和管理环境变量；项目工作目录的 `.env` 不会被 CLIProxyAPI 当作部署配置加载。正常网络代理环境变量仍可继承。

## 登录失败与日常维护

### agy 的 auto 模式不可用

`claudex-switch agy cc` 等同于 `claudex-switch agy --run --cliproxy claudecode`，明确启动独立会话并传入 `--permission-mode auto`。其他未知尾随参数会报 usage，不会变成全局切换。

请先区分两种错误：启动时的 `auto mode ... unavailable` 是 Claude Code 的版本、模型、快速模式、账号视图或权限设置限制；执行工具时的 `cannot determine the safety` / `could not evaluate this action` 是分类请求没有得到有效结果。后者可能是模型 ID 不在代理目录、429 配额耗尽，或分类回复格式错误。Google / Antigravity 登录不会给 Claude Code 提供 Claude 订阅套餐视图；该连接使用本机网关身份。不同 Claude Code 版本的可用范围有变化，参见[官方 auto 模式说明](https://code.claude.com/docs/en/permission-modes#eliminate-permission-prompts-with-auto-mode)。不要把显示的 API 计费身份误当成 Antigravity 订阅失效。

在有问题的电脑依次运行：

```bash
claudex-switch --version
claude --version
claudex-switch doctor agy
claudex-switch agy cc --debug-file /tmp/claudex-agy-auto.log
```

核对启动行确有 `--permission-mode auto`；在会话中用 `/status` 看模型和模式，若开了 fast，用 `/fast off` 后重开。检查用户、项目和组织管理设置是否含 `disableAutoMode: "disable"`，包括该账号的私有用户设置；存在时 auto 会被禁用，启动器不会绕过此限制。记录完整提示和两条版本号，升级 Claude Code 后开新会话复验，不能只根据另一台电脑正常就断定相同。

若 auto 已启用但工具分类失败：运行 `claudex-switch list` 查看 agy 对应模型组额度，再运行 `claudex-switch doctor agy --live` 发一个最小请求（会消耗少量额度）。429 表示对应上游额度或限流，等待重置；主模型 Gemini 可用不代表 Claude 模型组也可用。`doctor --live` 成功而分类仍失败时，只核对本机 debug 日志中分类请求的模型、HTTP 状态及解析错误；日志可能含对话和本机密钥，不要原样分享。分类默认模型会随 Claude Code 版本变化，本项目已映射 2.1.316 实际请求的 `claude-sonnet-5` 及 `claude-haiku-5-5`，前者此前可能触发 `unknown provider`。升级后重新启动账号，让私有模型映射生效。

本机以 Claude Code 2.1.316、合成 agy 账号和假代理核对 auto 分类：主模型 Opus 与 Gemini 均能通过分类器执行无害 Bash 写入；`disableAutoMode` 能复现 auto 不可用。未复现另一台电脑的具体账号 / 配额状态。复验脚本：`bun scripts/verify-proxy-auto-mode.ts`，全程不读取真实账号、不联系供应商。

### 工具调用后报 400 / concurrency

这条错误不一定意味着实际运行了多个工具。CLIProxyAPI 7.3.15 的 Antigravity 转换会把提示文本放在工具结果之前，导致上游认为结果未紧接调用；一个 Bash 也可触发。7.3.19 的[上游修复](https://github.com/router-for-me/CLIProxyAPI/commit/3de5709db14c43e147025bcc27ae61ff4821fc0d)同时处理混合文本、system/developer 提醒与带签名思考块的结果顺序。

Antigravity 现在要求可识别的 CLIProxyAPI 稳定版 ≥ 7.3.19，本项目验证过 7.3.20。启动及 `doctor` 会拦截已知旧版；不靠关闭工具并发或自动重放工具来规避。`claudex-switch update` 只更新管理器，不会自动升级外部代理。

先从[官方 v7.3.20 资产](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v7.3.20)下载对应系统的二进制，并按同页 `checksums.txt` 校验。结束该账号的会话后执行：

```bash
claudex-switch doctor agy --binary /path/to/cli-proxy-api
claudex-switch agy --run --cliproxy claudecode
```

替换只影响该账号，保留模型映射、客户端密钥及上游登录。操作与会话启动共用生命周期锁：有会话时拒绝，验证新进程就绪后才保存路径，保存失败会清理新进程。不会改 Homebrew 的全局二进制。

启动器收到 SIGTERM 或 SIGHUP 时会转发给客户端，并等客户端退出后释放会话。非交互环境的 SIGINT 也会转发；交互终端的 Ctrl-C 由终端直接送达客户端，避免重复发送。这样超时或关闭终端时不会因启动器先退出而提前释放代理会话。

旧会话若仍重复发送已损坏的历史，可用 `/rewind` **只回退对话**到失败工具之前；工具可能已经执行，不应自动重放。新会话也会保留磁盘上的改动。`doctor --live` 只检查最小模型请求；429 会单独提示上游限流或资源不足，不能用反复重登、重启解决。

离线验收：[对照结果及校验和](receipts/cliproxy-tool-history-ab.json)、[macOS arm64 复现脚本](receipts/cliproxy-tool-history-reproduce-macos-arm64.sh)。同样五例中旧版四败、修复版全过；另有相关翻译器包 339 项测试及子测试通过。这不代表所有可能的 400 都已消除。

CLIProxyAPI 7.2.x 的 Codex 授权地址固定回到 `localhost:1455/auth/callback`；部分版本即使接受自定义 callback-port，授权地址仍不跟随。项目因此使用真实的 1455 端口，登录前检查占用，并将多个登录请求串行化。遇到端口冲突时先结束占用该端口的登录进程，再运行 `claudex-switch refresh <alias>`；不要分享包含 `code` 的回调地址。

全局切换会启动或复用该账号的后台代理。进程与切换命令分离，命令退出后继续运行；裸 `claude` 通过写入全局设置的本机地址和客户端密钥连接它。代理停止时会连接失败，不会自动回退到其他账号；重新执行该账号的切换命令即可启动代理并同步端口。`doctor --restart` 只重启对应账号的代理，并可从有效私有配置重建生成文件；它不能替代登录或修复账号额度。裸 `claude` 不持有项目会话租约，手工重启代理后也应重新执行别名切换以同步本机端口；多窗口运行建议使用 `--run`。

`remove` 仅删除别名，保留底层登录；`purge` 经确认后删除该账号及关联别名、凭据与管理文件，并停止经过归属核验的空闲代理，不卸载共享 CLIProxyAPI。通过 `--run` 运行的会话未结束时会拒绝清理。

## 验收记录（2026-09-08）

- 自动化回归：`bun run verify`，164 项通过、0 失败、554 个断言；`bunx --no-install tsc --noEmit`、`git diff --check` 通过。
- 实机：Claude Code 2.1.263、Homebrew CLIProxyAPI 7.2.150；另校验过官方 7.2.154 二进制及校验和。
- 真实浏览器登录完成，真实 ChatGPT 上游分别通过 GPT-6、Terra、Luna 的最小调用；默认主模型恢复为 GPT-6。
- 真实 Claude Explore 子代理读取测试项目的 CLAUDE.md 并返回标记；统计为启动 1、完成 1、失败 0、无权限拒绝，主对话及子代理分别使用 GPT-6 与私有 Terra 别名。
- 原生代理配合本机假上游，直接检查转换后的请求体：主对话 `low` 保持不变，子代理为 Terra `max`；实际经过项目 `--run` 和 `--run` 两个入口，Agent/Skill 工具及项目指令发现保留，全局配置不被隔离运行改写。
- 原生生命周期测试覆盖同账号并发复用、不同账号密钥与端口隔离、权限、会话租约阻止清理、空闲清理不影响另一账号、受控重启。
- 不把 Claude 输出中的估算美元金额当成 ChatGPT 订阅账单；本功能未实现该账号类型的额度查询。保留 MCP 配置发现不等于已经逐个调用用户所有外部 MCP 服务。

本功能仅为第三方兼容桥接；官方 ChatGPT 登录支持不代表官方保证此桥接长期可用。上游模型、OAuth 或请求协议变化可能需要后续维护。参考：[CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)、[OpenAI 登录说明](https://learn.chatgpt.com/docs/auth)。

## 多上游与 `--cliproxy`

`claudex-switch agy --run --cliproxy claudecode` 等带 `--cliproxy` 的启动，在没有显式 `--model` 时不传模型参数，保留 Claude Code 启动时的模型选择（未选则使用其默认值），之后不跟随全局模型改动；可在 Claude Code 中用 `/model` 选择。显式 `--model` 和普通代理别名启动仍沿用原规则。

代理生成的本地客户端密钥通过 `ANTHROPIC_AUTH_TOKEN` 传递，并清空继承的 `ANTHROPIC_API_KEY`，避免 Claude Code 弹出默认拒绝的 API Key 确认框。Antigravity 已登录而 Claude 提示 `Not logged in` 时，先升级并重新运行上述命令，无需在 Claude 中重新 `/login`。此处是 Claude 到本地代理的认证，上游登录仍由 CLIProxyAPI 管理。参见 [Claude Code 网关认证说明](https://code.claude.com/docs/en/llm-gateway-connect#conflicts-with-an-existing-login)。

参考 [magpie](https://github.com/yetone/magpie) 的思路：本机 gateway 做协议翻译，订阅本身充当 provider。本项目沿用每账号一个 CLIProxyAPI 的生命周期（UUID 目录、私有 `.env`、端口、锁、租约、归属校验、隔离 `--run`），只把上游差异收进 `src/providers/cliproxyapi/upstreams.ts`。

```text
$ claudex-switch cx --run --cliproxy claudecode        # 别名 = 额度来源；Claude Code 只是客户端
  First use: Claude Code needs its own ChatGPT login for cx (once).
  ● Running claude --permission-mode auto --model gpt-6.3-astra --settings <私有配置路径>
```

| 上游 | 来源 | 登录 | 运行配置要点 |
|---|---|---|---|
| Codex / ChatGPT | Codex 别名（仅 ChatGPT 登录） | 首次自动 `-codex-login`，必须与别名同一 `chatgpt_account_id`（无则比 email） | 与 v1.20 逐字节相同，含 Terra/max 子代理别名 |
| OpenCode Go | key 型 Go 别名 | 无；每次启动从 Go 别名读 key | `openai-compatibility`（`https://opencode.ai/zen/go/v1`）+ `claude-api-key`（`https://opencode.ai/zen/go`，MiniMax / Qwen / claude-*，附 `x-api-key`），两者都把 Claude Code 的 `X-Claude-Code-Session-Id` 转成 Go 要求的 `x-opencode-session` |
| Antigravity | 关键字 `agy` / `antigravity` | 风险确认后 `-antigravity-login`（回调 51121） | 每次启动从 `/v1/models` 校正映射；保留完整模型后缀，并配置 Claude Code / Agent SDK 系统身份提示兼容 |

### Antigravity 模型与 Claude Code 兼容

v1.25.7 起，每次启动核对代理当前注册的模型 ID，保留仍有效的自定义映射，修正旧映射。例如代理提供 `claude-opus-5-5-high` 时，旧 `claude-opus-5-5` 会迁移为完整 ID；显式 `--model claude-opus-5-5` 也会解析到该版本的已注册变体。目录暂不可用时短暂重试，失败则停止启动，不再保存猜测值或要求重新登录。

v1.25.8 起，新启动的代理会先等待目录稳定。CLIProxyAPI 7.3.20 启动约 2 秒先返回二进制内置的旧目录（只有已停用的 Opus / Sonnet 4.6），约 4 秒后换成远程目录（含 `claude-opus-5-5-high`、`claude-sonnet-5-5-high`）。旧版取第一份目录，于是默认映射停在 Opus 4.6，`claude-opus-5-5` 无对应项。若共享 `settings.json` 用 `/model` 存了该默认值，就报 `400 unknown provider for model claude-opus-5-5`。现在最多等 12 秒，目录变化即继续；已运行的代理不再等待。此外：
- 有新版本时，旧 Claude 版本的档位映射改到同系列最新版；Gemini 等其它系列仍按原设定。
- `/model` 菜单隐藏已被取代的 Claude 版本，因为它们只回复 "no longer available"。
- `modelOverrides` 把 Claude Code 自己的 ID（`claude-opus-5-6`、`claude-opus-5-5`、`claude-sonnet-5-6`、`claude-sonnet-5-5`、`claude-haiku-5-5`、`claude-fable-5-2`、`claude-fable-5-1`、已保存的 `/model` 默认值）映射到代理的真实 ID。

Claude Code ≥2.1.242 的 `/model` 菜单由本次目录生成，显示完整 ID、去除重复的 Fable→Opus 项，并列出 Gemini 等文本模型。图片模型不放入编码会话菜单。更早客户端仍使用四档环境变量映射。目录表示代理注册情况，不保证账号对每个模型都有使用资格；上游权限及额度错误仍保留。

另一个已复现问题是：最小请求成功，完整 Claude Code / Agent SDK 请求却返回 `429 RESOURCE_EXHAUSTED`。本机四项对照中，去掉工具、思考参数、降低输出上限均无效，去掉系统提示后成功。现使用 CLIProxyAPI 原生 `antigravity.sensitive-words`，对系统提示中的 `Claude Agent SDK` / `Claude Code` 插入零宽字符；用户消息及工具结果由原生代理保持原样。该行为可在账号私有 `.env` 的 `CLAUDEX_CLIPROXYAPI_ANTIGRAVITY_SENSITIVE_WORDS` 配置，逗号分隔，设为空则关闭。已有代理需结束旧会话后重新启动，运行中的会话不会被升级过程终止。此兼容不能保证绕过所有未来的上游变更，也不消除首次登录已提示的账号使用风险。

社区参考：[CLIProxyAPI 模型后缀问题](https://github.com/router-for-me/CLIProxyAPI/issues/6366)、[Agent SDK 429 与原生兼容配置](https://github.com/router-for-me/CLIProxyAPI/issues/5695)、[magpie 的系统提示对照调查](https://github.com/yetone/magpie/issues/666)。本项目沿用现有代理生命周期，无需另装一套网关。

真实验收：Claude Code 2.1.306 + CLIProxyAPI 8.0.30，经构建版 CLI 验证默认 Opus、Sonnet、Gemini 流式对话及两轮 Read 工具调用；实际 TUI 菜单去重并显示完整 ID。证据见[验收结果](receipts/agy-claude-code-live.json)。复测使用 `bun scripts/verify-antigravity.ts --auth-dir <现有代理的auth目录> --binary <代理路径> [--claude <客户端路径>]`；脚本只复制登录到临时 HOME，结束后清理，真实调用会消耗少量上游用量，不读取 `.env` 或修改原账号文件。

设计取舍：

- **链接而非别名**：Codex / Go 侧建一个不挂别名的内部 Claude profile `cliproxy-<uuid>`，映射存在 `~/.claudex-switch/cliproxy-links.json`（0600），键是 accountKey / profileId，改别名不影响。它不会成为全局活跃 Claude 账号，`import` 也跳过它。Antigravity 没有对应 provider，所以首次使用直接建一个带别名的 Claude 账号。
- **Codex 不共用登录**：ChatGPT refresh token 轮换，共用会让一方失效，因此为 Claude Code 单独登录一次，并用 registry 里的非机密 `chatgpt_account_id` 核对身份。
- **Go key 单一来源**：key 只认 Go 别名。变化后改写私有 `.env`；启动前如代理空闲且 `runtime.yaml` 与当前生成结果不一致，就停掉它再按新配置启动（`stopStaleManagedCLIProxyAPI`，同样覆盖今后模板变化）；有会话在用时保留旧进程并提示。
- **子代理**：只有 ChatGPT 上游固定 `claudex-terra-max`；其它上游不设 `CLAUDE_CODE_SUBAGENT_MODEL` / `FORCE`，并在私有 settings 中置空，以免沿用全局 ChatGPT 账号留下的值。
- **生命周期**：`purge` 上游别名先删其链接的代理，有会话租约时整体拒绝；`remove` 只删别名。`doctor <上游别名>` 诊断链接的代理。
- **不做**：Codex / OpenCode 作为客户端（`--cliproxy codex|opencode`）留待后续；把 Claude 订阅借给其它工具违反 Anthropic 条款，不做。Go 浏览器订阅登录没有静态 key，暂不支持。

### 验收记录（2026-10-13）

- 自动化：`tests/cliproxy-link.test.ts` 12 项，覆盖首次登录与复用、换错账号零残留、Codex `runtime.yaml` 逐字节 golden、Go 双 wire 与会话头、key 轮换后空闲重启、订阅型 Go 拒绝、Antigravity 风险确认与模型选择、Claude 别名拒绝、`--run` 不切 Codex 且模型存到链接、purge 租约保护、list 标签。全量 304 项通过。
- 实机（OpenCode Go，真实 key 型别名，CLIProxyAPI 7.3.15）：`-p` 短请求依次通过 `kimi-k3`（chat）、`minimax-m3`（Messages）、`glm-5.3` 与 `kimi-k3` 的 Read 工具调用；`doctor --live` 用 `deepseek-v4-flash` 通过。首次请求暴露的两个上游要求（`x-opencode-session`、Messages 路由读 `x-api-key`）已补上并实测。
- 未实测：Codex 与 Antigravity 的真实浏览器 OAuth 需用户本人操作（fake 二进制已覆盖流程；CLIProxyAPI 源码确认 Codex 凭据 `account_id` 取自 id_token 的 `chatgpt_account_id`，Antigravity 凭据 `type: "antigravity"`、默认回调 51121）。
