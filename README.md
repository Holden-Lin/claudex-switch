# claudex-switch

[![Release](https://img.shields.io/github/v/release/Holden-Lin/claudex-switch?style=flat-square)](https://github.com/Holden-Lin/claudex-switch/releases/latest)
[![License: MIT + Commons Clause](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-blue?style=flat-square)](./LICENSE)
![Platforms: macOS | Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey?style=flat-square)
[![Built with Bun](https://img.shields.io/badge/built%20with-Bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)

> **告别多账号管理的繁琐与撕裂。**  
> 一款专为 Claude Code、Codex 和 OpenCode Go 打造的本地 CLI 多账号管理工具与实时额度看板。

**语言 / Languages:** [中文](./README.md) | [English](./README.en.md)

---

## 🎉 2026 AI 编程年度报告（Wrapped）

这一年，你和 AI 一起写了多少代码？看看你的 token 消耗、编程习惯、年度项目和 AI 使用方式的变化，一张卡讲一个发现，每张都能存成图片分享。

无需安装 Claudex Switch，直接运行：

```bash
npx @claudex-switch/wrapped
```

本地生成 · 无需注册 · 不上传编程历史

在手机上？打开 [活动页](https://holden-lin.github.io/claudex-switch/wrapped/)，可以把一段指令发给能操作你电脑的 AI Agent，让它直接生成名片图片发给你。

<p>
  <img src="docs/images/wrapped/wrapped-zh-cover.jpg" width="31%" alt="年度报告封面：代码行数、token、活跃天数">
  <img src="docs/images/wrapped/wrapped-zh-autonomy.jpg" width="31%" alt="个人发现：你说一句话，AI 自己连干 12 步">
  <img src="docs/images/wrapped/wrapped-zh-persona.jpg" width="31%" alt="年度名片：年度称号与关键数据">
</p>
<sub>图中为示例数据，不是真实用户的报告。详细说明见 <a href="#5-年度总结wrapped">年度总结</a>。</sub>

**年度报告只是 Claudex Switch 的一个功能。** 它的主业是在一个终端里切换账号、查看额度、管理你的 AI 编程工具 👇

---

## 💡 它解决什么痛点？

在日常使用 Claude Code、Codex 或 OpenCode 进行 AI 编程时，经常需要在多个账号（个人号、公司号、小号、中转 API）之间周旋。原生 CLI 的单账号设计带来了四大核心痛点：

### 1. 凭据切换繁琐，多终端互踩
- **痛点**：换号需要反复网页授权、手动替换配置文件或导出环境变量；如果一个终端在跑长任务，另一个终端切换账号就会覆盖全局凭据导致任务鉴权失败。
- ⚡ **解法**：统一别名管理。`claudex-switch <alias>` 秒切全局默认账号；`claudex-switch <alias> --run` 以独立会话启动，凭证沙箱隔离，多终端真正并行不串号。

### 2. 历史记录丢失，会话上下文无法接续
- **痛点**：在不同账号之间切换，或者在官方服务与中转站之间来回切换时，原有的历史会话往往无法在 `/resume` 中显示，前序项目的代码上下文直接丢失。
- ⚡ **解法**：智能元数据同步。自动维护会话可见性元数据（如 Codex 的 rollout 文件与 SQLite 状态），跨账号、跨 Provider 切换后旧会话依然在 `/resume` 中完整可见，随调随用。

### 3. 额度如同盲盒，写到一半突然限流
- **痛点**：各账号额度分散在不同平台，不知道哪个号还剩多少、5 小时窗口 / 每周限额何时重置，中转站更要频繁登录控制台查余额，写着写着突然撞上 Rate Limit 停工。
- ⚡ **解法**：`claudex-switch list` 并行拉取全账号实时额度看板（5h 窗口百分比、每周本地精确重置时间点如 `Wed16`、中转站 Key 余额与总钱包余额），并展示近 30 天 token 与代码提交趋势。

### 4. 额度无法互通，跨工具配置繁杂
- **痛点**：ChatGPT / Codex / OpenCode Go 上有充足额度，却无法在习惯的 Claude Code 中使用；各平台的 Base URL、模型映射和环境变量散落在各个 JSON/TOML 文件中，修改极其痛苦。
- ⚡ **解法**：原生支持 `--cliproxy claudecode` 跨额度借用；内置 `webconfig` 本地可视化网页，一站式批量查看、修改所有账号配置，支持一键粘贴导入 `export` 环境变量。

---

## ⚡ 极速安装

### 推荐：一键安装脚本
```bash
curl -fsSL https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/install.sh | bash
```

<details>
<summary>其他安装方式（Homebrew / Bun）</summary>

**Homebrew:**
```bash
brew install --formula https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/Formula/claudex-switch.rb
```

**Bun 全局安装（需要 Bun 1.3.5+）:**
```bash
bun install -g git+https://github.com/Holden-Lin/claudex-switch.git
```
</details>

---

## 🚀 3 步快速上手

### 1. 添加或导入账号
运行交互式命令，按提示添加 OAuth 订阅账号或 API Key：
```bash
claudex-switch add work      # 添加工作账号
claudex-switch add personal  # 添加个人账号
claudex-switch work          # 设为默认账号（只有这一步改变全局默认）
```
> 💡 **已有账号一键迁移**：如果你之前使用过 `claude-switch` 或 `codex-auth`，直接执行 `claudex-switch import` 即可自动导入现有全部 profile。

### Vercel Token Pass

运行 `claudex-switch add vercel`，选择 **Claude API Key → Vercel Token Pass**，填写 AI Gateway Key 和套餐模型 ID（例如 `zai/glm-5.3`），再运行 `claudex-switch vercel --run`。网页新增 Claude API 账号也可选择此预设。

预设直接连接 Vercel，开启 `/model` 模型发现，并将主模型、各档模型和子代理映射到所选模型。请保持 `/fast` 关闭，并选用套餐覆盖的模型。切换 `/model` 只改变主模型，其余模型槽仍使用创建时的映射，可在网页配置中修改。

建议使用 Token Pass 专用 Key：额度用完即停止；普通 Gateway Key 会转扣 Gateway 余额。请求后在 Vercel 控制台确认 provider 为 Token Pass。详见 [官方文档](https://vercel.com/docs/ai-gateway/token-pass/coding-agents#claude-code)。添加账号不会改变全局默认，只有 `claudex-switch vercel` 会切换默认账号。

### 2. 查看所有账号与实时额度看板
```bash
claudex-switch list
# 快捷别名：claudex-switch ls
```
按 Claude、Antigravity、WorkBuddy 国内版 / 国际版、Cursor、Codex、OpenCode 分区，只显示已有账号的分区。旧 ChatGPT 代理账号不在列表、选择器和 `current` 中显示，也不再提供新增入口；已有别名仍可运行，`list --json` 保留完整清单。

展示账号状态、5h / 每周额度剩余百分比（如 `5h 89% · wk 61% Wed16`）及中转站余额。
Claude 用量 API 返回 Fable 专属周窗口时，追加 `fable 58% Sun16`（该窗口剩余百分比及本地时区重置时间）；未返回时不显示，也不按每周额度的 50% 推算。此接口不提供可用 reset 次数。

### 3. 启动或切换账号
- **方式 A（推荐）：独立会话运行（凭证隔离，不影响全局默认账号）**
  ```bash
  claudex-switch work --run
  ```
- **方式 B：切换全局默认账号**（含 WorkBuddy、agy 等本机代理账号）
  ```bash
  claudex-switch personal
  ```

---

## 🔎 运行模式细节与注意事项

以下是 `--run`、代理账号与设置行为的补充说明，快速上手只需要上面 3 步。

`claudex-switch add <alias>` 支持 WorkBuddy（国际版 / 国内版）、Antigravity 和 Cursor。保存后的 AGY 别名运行 `claudex-switch <alias> --run`，会直接打开该账号的独立原生 `agy` profile。首次使用时在 `agy` 的 Google OAuth 界面选对账号，之后沿用该目录的登录、设置和会话。用 `/usage` 看订阅额度，用 `/model` 保存原生默认模型，或用 `--model gemini-4-neon xhigh` 指定本次模型。原生 profile 的目录与文件凭据选项已在 agy 1.5.17 验证，属于未公开接口。

Cursor 的 `--run` 启动原生 `cursor-agent`（未找到时使用 `cursor agent`），使用该别名独立保存的订阅登录。首次打开浏览器登录；已有浏览器凭据直接复用。两个别名可同时运行，不改变 Cursor 默认登录；原先选择「沿用原应用登录」的别名，首次原生启动需浏览器登录一次。`claudex-switch refresh <alias>` 更新同一份订阅凭据。显式 `--cliproxy claudecode`（或 `cc`）启动 Claude Code 并使用同一订阅，旧组合创建的别名也可用。直接输入别名或 `use <alias>` 会将账号设为全局默认，之后裸 `claude` 使用该账号。Claude Code 的 `--run` 会话保留自己的模型和路由。`<alias> --help` / `-h` 只显示帮助。

```bash
claudex-switch add cursor-a  # 类型选择 Cursor Subscription
claudex-switch cursor-a --run
claudex-switch cursor-b --run  # 另一个已添加的 Cursor 账号
```

WorkBuddy 的 `--run` 启动官方 CodeBuddy Code（`codebuddy`，用 `npm install -g @tencent-ai/codebuddy-code` 安装），使用该别名独立保存的订阅登录，国际版 / 国内版自动对应。多个别名可同时运行，不改变 CodeBuddy 自己的登录；设置和会话按别名分开保存。还没有别名时，直接运行 `claudex-switch workbuddy --run` 会先引导登录（此步需要 CLIProxyAPI）。

```bash
claudex-switch workbuddy --run                                    # 原生 CodeBuddy
claudex-switch workbuddy --run --model deepseek-v4.1-flash high   # 指定本次模型和推理强度
claudex-switch workbuddy cc                                       # 同一订阅，改用 Claude Code
```

`claudex-switch agy cc` 是 `agy --run --cliproxy claudecode` 的快捷写法，也支持其他代理 / Codex / Go 别名。别名后无法识别的参数会报错，不会切换账号。Claude `--run` 的 `/model` 只保存到该账号的私有用户设置，不会改全局默认模型；技能、hooks 和 CLAUDE.md 仍可正常使用。

启动开关只支持 `--run`；旧的单杠写法会报错并提示改用 `--run`。重复的 `--run` 会被忽略，不会传给下游 CLI。

每次 `--run` 都重新读取当前共享用户设置，所以之后安装的 hooks 和权限规则会在下次启动生效。会话内的 `/model` 等用户设置写入会在重启时丢弃；用 `model` / `webconfig` 保存的账号配置保留。

OpenCode 订阅账号支持同一个别名同时开多个窗口。例如，在三个终端分别运行 `claudex-switch go-a --run`，每个窗口保留自己的目录和会话。令牌刷新由该账号的本机进程统一处理，推理仍直连 Console 提供的地址；窗口运行时可以查额度，重新登录和删除账号会列出占用的 PID。最后一个窗口退出后，本机进程会自动退出并恢复原始 Console 地址。

OpenCode 会话的上下文上限是 40 万 token（v1.36.0 起）：更大的模型按 40 万算，用到约 36 万时自动压缩；更小的模型不变。

**升级到 v1.35.0 前，请先退出旧版正在运行的 OpenCode 订阅窗口。** 旧窗口持有的独占锁不会被强行移除；新窗口会提示占用的 PID。详见[多窗口与恢复说明](./docs/opencode-multi-session.md)。

---

## 🛠️ 常用进阶用法

### 1. 启动时指定模型与思考力度（Effort）
支持直观简写，启动即生效，并自动保存为该账号的偏好：
```bash
# Claude 示例：裸数字直接映射 Opus（5.6 → claude-opus-5-6）
claudex-switch work --run --model 5.6 max

# Codex 示例：支持 astra / sol / luna / terra（astra → gpt-6.3-astra，sol → gpt-6.2-sol，terra → gpt-6.1-terra）
claudex-switch cx --run --model sol xhigh
```

### 2. 本地可视化网页配置（Web Config）
不喜欢手动敲命令编辑配置？一键启动本地私有网页后台：
```bash
claudex-switch webconfig
```
- 批量查看与修改所有账号的 Base URL、API Key、默认模型与模型映射。
- 支持直接粘贴整段 `export ANTHROPIC_*` 环境变量文本，自动解析填入。

### 3. 借用 Codex / Go 额度跑 Claude Code（Cliproxy）
手头有充足的 Codex / ChatGPT / OpenCode Go 额度，想在 Claude Code 里跑？无需手写代理配置：
```bash
# 用 Codex (ChatGPT) 账号额度跑 Claude Code
claudex-switch cx --run --cliproxy claudecode

# 用 OpenCode Go 账号额度跑 Claude Code
claudex-switch go-work --run --cliproxy claudecode

# 用 Antigravity（agy / Gemini）订阅
claudex-switch agy --run --cliproxy claudecode

# 用 WorkBuddy 或 Cursor 订阅（workbuddy 首次会让你选国际版 / 国内版）
claudex-switch workbuddy --run --cliproxy claudecode
claudex-switch workbuddy-ai --run --cliproxy claudecode  # 直接用国际版
claudex-switch cursor --run --cliproxy claudecode
```

Antigravity 首次确认代理使用风险后打开浏览器登录。WorkBuddy 首次选择浏览器登录或沿用桌面应用登录，Cursor 经代理只用浏览器登录，之后直接启动；在 Claude Code 的 `/model` 菜单选择该订阅可用的模型。WorkBuddy 未选模型时默认用免费（x0.00）模型，不消耗积分。无需安装 magpie。浏览器登录保存独立凭据；WorkBuddy 沿用桌面应用登录时，每次使用核对桌面登录仍是添加时的账号，不一致即拒绝。详见[订阅接入说明](./docs/local-cliproxyapi.md#antigravity--workbuddy--cursor-订阅)。

### 4. 刷新已过期登录
当 OAuth 本地登录态过期时，无需重新添加账号，一键刷新：
```bash
claudex-switch refresh <alias>
```

Antigravity 的 `refresh agy` 打开与 `agy --run` 相同的原生账号目录。按提示完成登录后退出 agy，下次启动沿用该登录。Claude Code 代理使用独立凭据，需要刷新代理时运行 `claudex-switch refresh agy --cliproxy claudecode`。已登录的原生账号无需退出或清除登录。

### 5. 年度总结（Wrapped）
一条命令生成你的 AI 编程年度报告：像 Spotify Wrapped 一样一张卡讲一个发现。比如「10 月，你的代码产量突然翻了 4 倍」「你说一句话，AI 自己连干 14 步」「你今年说得最多的是「继续」」，最后给出年度称号。每张卡 1080×1350，可单独存成图片发到朋友圈、小红书或 X，也能一键隐藏项目名，并一键复制分享文案。没装 claudex-switch 也能直接用 `npx @claudex-switch/wrapped`（需要 Node 18+）。
```bash
claudex-switch wrapped              # 或：npx @claudex-switch/wrapped
claudex-switch wrapped --scan ~/code  # 把某个目录下所有 git 仓库都算进来
claudex-switch wrapped --lang en      # 英文卡片（默认跟随系统语言；ja 为日文名片）
```

npm 首发前也可直接从 GitHub 运行（需要 Node.js 18+）：

```bash
curl -fL https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/dist/claudex-switch.js -o claudex-switch.js
node ./claudex-switch.js wrapped
```

分享名片默认带生成入口二维码，可用 `--no-qr` 关闭。推荐顺序优先考虑并发相对平时的反差、增长等个人特征。

**年度名片**：和故事卡在同一份报告里，是翻到最后的那一张，可直接保存。点「换模板、改数字」，从「算力富豪」「Agent 指挥家」「超级个体」「硬核工程师」等模板里挑一张（系统按你的数据推荐 2–3 个），选 3–5 个数字、填昵称、换主题（品牌 / 极简 / 庆典）和尺寸（1:1、4:5、9:16），再保存图片或复制文案。点「在手机上分享」会出一个二维码：手机扫码打开 [活动页](https://holden-lin.github.io/claudex-switch/wrapped/) 就能看到同一张卡，保存或用系统分享发出去。卡片数据只在链接的 `#` 之后，不经过服务器存储；项目名、口头禅默认不进入图片、文案和二维码。

**直接出图（给 Agent 或远程终端用）**：
```bash
npx @claudex-switch/wrapped --png              # 推荐的 2–3 张名片 PNG + 完整报告 HTML + share.txt + summary.json
npx @claudex-switch/wrapped --png ./out --all  # 指定目录，并导出全部故事卡（项目名自动隐藏）
npx @claudex-switch/wrapped --png --template engineer --theme mono --ratio 9:16 --nick yourname
```
借用本机已装的 Chrome / Edge 在后台渲染（不会下载浏览器）；都没有时存成 SVG。同目录的报告 HTML 含项目名，只给自己看，分享请发图片。

**多台电脑合并**：在另一台电脑上导出，拷回来合并。导出文件只有数字、时间和项目名，没有对话、代码、路径和账号；同一份历史在多台机器上出现（同步过的 `~/.claude`、迁移过的 `~/.codex`、同一个仓库的多个克隆）只算一次。
```bash
npx @claudex-switch/wrapped --export macbook.wrapped     # 在 MacBook 上
npx @claudex-switch/wrapped --import macbook.wrapped     # 在主力电脑上合并
npx @claudex-switch/wrapped --host dev-server            # 或经已有的免密 SSH 直接读取（不在远端安装任何东西）
npx @claudex-switch/wrapped --multi                      # 从 Tailscale 和 ~/.ssh/config 里勾选设备
npx @claudex-switch/wrapped --serve                      # 通过 Tailscale 在手机上看私人报告（仅 tailnet 内、限时、不开 Funnel）
```

只读本机已有的数据，不上传任何内容，也不需要提前配置：
- **代码**：git 历史里你本人（仓库 `user.email`）提交的源码行数。只算本地和远程分支（备份引用、stash 不算），rebase / cherry-pick 的副本只算一次；生成目录、单文件一次超过 2000 行、单次提交超过 1 万行的不计。默认统计 AI 工具用过或 Claude Code 打开过的仓库。
- **Token**：Claude Code、Codex、OpenCode、Antigravity（agy）、Cursor、CodeBuddy / WorkBuddy 各自本地记录的用量、会话数、提问数和常用模型，包括各别名私有目录里的会话。桌面应用也算在内：Claude 桌面版的 Code 与 Cowork、Codex 桌面版、Cursor 编辑器、Antigravity 应用。Cursor 编辑器每次提问只记录最后一次模型调用，之前几轮按轮数和上下文大小估算；Antigravity 应用的对话是加密的，token 按每个对话的步数估算，提问数不计；两者都取区间中间值，报告会注明区间。Cursor 旧版 CLI 不记录 token，没有计入；`list` 底部的 30 天走势用同样的来源。Codex 与 OpenCode 保留全部历史；Claude Code 默认只保留 30 天会话日志：装了 claudex-switch 的电脑，运行 `list` 时会在后台每天把用量（只有数字、时间、会话编号、模型和项目名）记进 `~/.claudex-switch/usage-ledger/`，日志被清理后仍能统计；更早的用量尽量从 Claude Code 自己的统计文件补回，补不回来的时段会在报告里注明，并按你自己前后时段「每次提问的平均用量」估算：取范围的中间值计入总数、工具、模型、项目和设备占比，卡片底部注明估算区间和原因。
- **工作方式**：每次提问后 AI 自己做了多少步、跑了多久，最多同时开着几个会话，你和 AI 各在几点干活，以及你最常说的短语。短语只取 12 个字以内、出现 3 次以上的，长段提示词不会出现在报告里。

---

## 📖 常用命令速查

| 命令 | 别名 | 功能说明 |
|---|---|---|
| `claudex-switch` | - | 打开交互式账号选择菜单 |
| `claudex-switch list` | `ls` | 查看所有账号、当前状态、5h/周额度与 30 天用量走势 |
| `claudex-switch <alias> --run` | - | **【推荐】** 用该账号独立启动会话（凭证隔离、不影响全局） |
| `claudex-switch <alias>` | `use` | 切换全局生效的默认账号（含本机 CLIProxyAPI 账号）；Codex 默认账号的 `--run` 正在运行时会拒绝并列出这些会话，加 `--force` 强制切换（这些会话随之换号） |
| `claudex-switch add <alias>` | - | 添加新账号（支持 OAuth 登录 / API Key / 中转站）；只保存，不改变当前默认账号，也不影响正在运行的会话 |
| `claudex-switch import` | - | 从 `claude-switch` / `codex-auth` 一键导入旧账号 |
| `claudex-switch refresh <alias> [--cliproxy claudecode]` | - | 重新登录；Claude / Codex 登录在独立临时空间完成，取消或登错账号不改动任何东西；AGY 默认刷新原生登录，带 `--cliproxy claudecode` 刷新代理登录 |
| `claudex-switch webconfig` | - | 打开本地可视化配置网页，批量管理账号与模型 |
| `claudex-switch model <alias> <model>` | - | 修改指定账号的默认模型 |
| `claudex-switch rename <old> <new>` | - | 重命名账号别名 |
| `claudex-switch remove <alias>` | `rm` | 仅删除别名映射（保留底层登录凭证） |
| `claudex-switch purge <alias>` | - | 彻底删除底层账号及其所有关联别名 |
| `claudex-switch update` | - | 检查并升级到最新版本 |
| `claudex-switch sync-check --hold codex@0.177.4` | - | 让 `sync-check --apply` 把某个 CLI（claude / codex / opencode）停在指定版本、不再升级；恢复用 `claudex-switch sync-check --unhold codex` |
| `claudex-switch wrapped` | - | 年度总结：今年的代码量与 AI token 用量（未安装可用 `npx @claudex-switch/wrapped`） |

Codex 和 OpenCode 会话的 autoreview 默认关闭；需要时用 `claudex-switch <alias> --run --autoreview on` 为本次会话开启。

---

## 📚 进阶文档与深入了解

如需了解底层隔离边界、高级配置或自动化集成：
- [使用场景详细指南](./docs/use-cases.md)
- [常见问题与技术细节 (FAQ)](./docs/faq.md)
- [本地 CLIProxyAPI 与跨额度机制说明](./docs/local-cliproxyapi.md)
- [JSON 脚本输出参考](./docs/list-json.md)
- [功能解说视频：中文（60 秒）](./docs/media/claudex-switch-explainer-zh-60s.mp4) · [English (60s)](./docs/media/claudex-switch-explainer-en-60s.mp4)

---

## 📄 License

本项目采用 Source-Available 许可：MIT License 附加 Commons Clause v1.0。个人及公司内部使用、普通外包或自由职业项目均可免费使用；未经书面许可不得将本项目核心功能直接包装收费转售。详见 [LICENSE](./LICENSE) 与 [商业许可说明](./COMMERCIAL-LICENSING.md)。
