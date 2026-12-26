# 待办

## Now

- [x] 2026-12-26：发布 Wrapped 多端同步 skill 的文档入口。用户可用已安装的 CLI 或直接用 Node 导出，自己传输 `.wrapped` 文件，再在主力电脑合并；说明如何检查缺失设备和重复快照。

- [x] 2026-12-25：v1.50.0 Wrapped 估算 Cursor 编辑器（每次提问只记录最后一次模型调用）和 Antigravity 应用（对话加密，按步数）的 token，取区间中间值并注明；新增「分量」卡；修复长模型名和语言标签超出卡片。算法用本机 1068 次 Claude Code 提问和 557 个 agy 对话检验。

- [x] 2026-12-25：v1.49.0 Wrapped 统计桌面应用：Cursor 编辑器（会话、提问、部分 token）、Claude 桌面版 Cowork 与 Code 的提问、Antigravity 应用（对话加密，只有会话数和日期）。没有 token 时工具卡按会话数比较。本机真实数据与独立解析逐项一致。

- [x] 2026-12-25：v1.48.5 Wrapped 自动语言补上 Windows：读取系统显示语言，不再被 Git Bash 的 `LANG=en_US.UTF-8` 压过；自动选成英文时终端开头提示中文版命令（`--lang` 指定过、`--json`、`--export` 时不显示）。报告页右上角新增「中文 / English」切换，保留当前卡片、隐藏项目名和名片修改。Windows CI 用真实注册表值验证。

- [x] 2026-12-25：v1.48.4 Wrapped 报告「看完了」页：示例 `list` 不再被压成一行，完整显示；这一页不再显示底部灰色小字（翻页提示与数据说明），其他页保留。真实三设备报告在 1512×835、1920×960、1440×700、390×844、1280×600 五种窗口下实测。

- [x] 2026-12-25：v1.48.3 `install.sh` 与 `claudex-switch update` 检查 Bun 版本：低于 1.3.5 时在移除现有安装之前停止，给出升级命令和 Homebrew 替代方式，不自动升级用户的 Bun。

- [x] 2026-12-25：v1.48.2 Wrapped 自动语言改为优先看 macOS 系统语言：终端的 `LANG=en_US.UTF-8` 常只是默认值，不再压过系统的中文 / 日文设置；`LC_ALL`、`LC_MESSAGES` 和 `--lang` 仍优先。同时修复测试隔离：Bun 版本不符时测试现在真正停止（旧版 Bun 会忽略 preload 抛出的错误继续跑，在真实浏览器里打开登录页）。Bun 1.4.5 下全部 859 项测试通过。
- [x] 2026-12-25：本机全局 Bun 已由用户升级到 1.4.5，与 `.bun-version` 一致，全部测试通过。

- [x] 2026-12-24：v1.48.1 移植 2026-11-29 未推送的修复：OpenCode 订阅别名的存档默认模型被官方 Go 目录下架时，`--run` 改为同系列回退、保存并提示（显式 `--model` 仍精确拒绝），叠加在多窗口共享租约的新实现上。已发版。

- [x] 2026-12-23：v1.48.0 年度报告和 `list` 的 30 天走势补上 Antigravity（agy）、Cursor CLI、CodeBuddy / WorkBuddy；年度名片成为报告里的最后一张卡，`--png` 同目录写出完整报告。真实数据核对：三个工具的 token 合计与独立解析逐项一致；新增 7 项测试，全部测试、Node 冒烟和浏览器点击保存均通过。Cursor 旧版 CLI 不记录 token，只注明不估算。

- [x] 2026-12-23：v1.47.1 修复机型 Unknown 和跨设备同项目拆分。已在真实三机报告核验 MacBook Pro 机型和单行 prediction_arbitrage，59 项相关测试通过。

- [x] 2026-12-23：Wrapped 推广入口兼容 npm 首发前，默认二维码，按个人反差推荐，统计区分未发布和未知。本机三设备数据实测合并。
- [x] npm 首发已由用户完成（2026-12-25，`@claudex-switch/wrapped@1.48.1`）；用户已确认全站统计先保留无上传方案，发布后再决定。本浏览器计数可导出。

- [x] 2026-12-23：v1.46.0 Wrapped 以加上估算后的数字为准（用户决定，取代 v1.45.0「估算不进总数」）：只看有记录的用量时，标题会把主力工具说错。估算取范围的几何中间值，按提问逐条落到当天、项目和设备；模型取自同一周 git 提交里的 Claude 签名，没有签名的不参与模型排名。单日最高、会话数、模型数仍只算有记录的。卡片底部注明估算区间和原因，可分享的名片在 token 旁标「含估算」。导出文件新增提交的 Claude 模型一列，旧导出仍可合并。

- [x] 2026-12-23：v1.45.0 Wrapped 自动估算 Claude Code 日志被清理时段的用量：提问历史还在，乘以本人在相邻有记录时段的「每次提问 token 数」。前后都有记录时取两个比例之间；只有最近 30 天日志时，以当前比例为上限，下限按每 3.5 个月翻一倍往回折算（依据只有一份真实历史：10 个月增长 7 倍，样本少，后续可用更多用户数据校准）；范围两端至少差 2 倍：用真实历史隐藏已知时段回测 6 次，4 次落在范围内（一次略高估，一次低估约一半）；相邻记录不足 5 天或 30 次提问时不给数字。估算值单独显示在封面、token 卡和报告末尾，不进总数，也不进可分享的名片。

- [x] 2026-12-23：v1.44.2 活动页示例卡的口头禅随语言切换（继续 / continue / 続けて），英文卡片和文案改用英文引号。用户自己的口头禅保持原话，不翻译。

- [x] 2026-12-23：v1.44.1 Wrapped 列出全部缺失时段，不再只写最长的一段（v1.44.0 漏写了 2–5 月）；多台电脑重叠的时段合并。新增 `--note <文字>`：把自己对数字的说明（例如估算的缺失用量）写在封面和报告末尾，不进入可分享的名片。

- [x] 2026-12-23：v1.44.0 用量账本与缺失时段说明。①Claude Code 默认 30 天后删除会话日志，用量随之丢失（本机 7 月 3 日–11 月 14 日的 5017 次提问已无 token 记录）；现在 `list` 的后台刷新每天把 Claude Code 用量（数字、时间、会话编号、模型、项目名）记进 `~/.claudex-switch/usage-ledger/`，按月压缩，约 25 字节一条；年度报告合并账本与现有日志，同一条只算一次。Codex 与 OpenCode 的数据库保留全部历史，不进账本。②更早的用量从 Claude Code 的 `stats-cache.json` 补回：每个模型的总量准确，按天为估算，只补没有日志的日子。③补不回来的时段写在封面、工具等 token 卡和报告末尾。验证：真实数据在隔离目录记账，61104 条与直接读日志的条数、token 总数完全一致；两台合并报告 1209 亿 → 1281 亿。

- [x] 2026-12-23：v1.43.4 `list` 的 30 天走势漏算 Codex 压缩归档（`.jsonl.zst`）的 token：Codex 几天内就会压缩旧会话，本机近 30 天 884 个会话里 882 个没算到（11.4B → 14.9B）。现在与年度报告读取同样的文件，明文与压缩两份只算一次。

- [x] 2026-12-23：v1.43.3 Wrapped 报告页：按钮分成两行（第一行只有上一张 / 下一张）；顶部进度条可点击，直接跳到对应的卡片，悬停显示该卡标题（不含项目名）；修复点过按钮后再按空格会连翻两张。

- [x] 2026-12-23：v1.43.2 Wrapped 终端输出：中文界面的进度提示改为中文；卡片列表从 1 开始（列出封面），编号与卡片上印的一致；自动打开浏览器后显示「已在浏览器中打开」。

- [x] 2026-12-21：v1.41.0 Wrapped 分享与多设备。①报告末尾「制作我的年度名片」：9 个模板（算力富豪、Agent 指挥家、超级个体、硬核工程师、成长型、放手派、AI 搭子、多机指挥官、新星），按数据推荐 2–3 个，数据撑不起的模板不出现，低用量用户得到「新星」卡且只展示非零数字；可选 3–5 个数字和顺序、昵称、自定义称号（标为「自定义」，与统计区分）、3 种主题、1:1 / 4:5 / 9:16、中英日。②公开数据只由白名单字段组成（`src/lib/wrapped/share/share.ts`），卡片、PNG、文案、二维码链接、公开页全部从它绘制，项目名和口头禅默认不进入任何公开输出；同一份 `kit.js` 在报告页、公开页和 Node 里运行。③「在手机上分享」：卡片数据编码在链接 `#` 之后（约 200 字符），扫码后在 GitHub Pages 公开页本地重建，可换主题和尺寸、保存（手机可长按）、系统分享、复制文案；链接无效时回到首页。④公开页 `https://holden-lin.github.io/claudex-switch/wrapped/`：电脑端一键复制命令，手机端给出发给自己 Agent 的指令（中英日）、把命令发给自己、看示例；无第三方脚本、有 CSP。⑤`--png [dir]`：借用本机 Chrome / Edge（或 rsvg-convert）无头渲染推荐名片，另写 share.txt 和 summary.json；没有浏览器时存 SVG；`--all` 导出全部故事卡并自动隐藏项目名。⑥多设备：`--export` / `--import` 在事件层合并后重算，同一会话取占比最大的设备、同一提交 / 提问 / 回合跨设备只算一次，同名但根提交不同的项目不合并，异地时区的提交按本机时区重新归日；`--host` 经已有 SSH 在远端运行同一版本（BatchMode、校验主机密钥、不安装任何东西），`--multi` 从 Tailscale 和 ssh config 勾选；新增「开发集群」故事卡和「多机指挥官」名片，卡片只写设备类型不写主机名。⑦`--serve`：Tailscale Serve 前台模式只在 tailnet 内、需密钥路径且请求者是本机账号、只读、限时，不开 Funnel，结束后配置恢复原样。顺带修复：故事卡「隐藏项目名」原来盖不住年度项目卡的标题。验证见 req_changelog。

- [x] 2026-12-21：v1.40.1 Wrapped 适配不同的本地环境。①读取 Codex 压缩归档的 `.jsonl.zst` 会话记录（本机有 1774 个，原来全部漏读）：数据库读不到时这部分的 token 原来会漏算，「AI 连干几步」「同时开几个 AI」等发现也偏少（本机修复后 Codex 回合数 3965→4936，步数中位数 14→17）；同一会话的明文与压缩两份只算一次。②Node 22.5–22.12 用 `--experimental-sqlite` 读取数据库，原来在没有 sqlite3 时会漏掉 Codex / OpenCode 的数据库。③没装 git 时明确提示，原来代码量直接显示为 0 且没有说明。④同一问题只提示一次，提示中写明补救办法（安装 sqlite3、换 Node 22.13 / 22.15 以上、安装 git）。CI 新增 `wrapped-portability`：Linux、macOS、Windows 各用 Node 20 和 24，在虚构的使用记录上运行打包后的 CLI 并核对数字。本机用真实数据测了 Node 18 / 20 / 22.12 / 22.15 / 24，以及没有 sqlite3、没有 git、两者都没有的情况。仍有局限：Node 18 / 20（均已停止维护）且没有 sqlite3 时，Codex 和 OpenCode 仍会少算，但报告会写明。

- [x] 2026-12-21：v1.40.0 年度报告改为 Claudex Switch Wrapped，npm 包改名为 `@claudex-switch/wrapped`（命令 `npx @claudex-switch/wrapped`，所有命令和链接集中在 `src/lib/wrapped/brand.ts`）。每张卡底部固定显示「Claudex Switch · 2026 Wrapped」和命令；封面以品牌作标题；年度称号卡与汇总卡合并为可单独分享的年度名片。报告末页按报告自身数据推荐主项目（多工具 / 单工具重度 / 一般），不读任何配置或凭据；提供示例 `list` 效果、复制命令、复制分享文案（含三项核心数据，不含项目名、路径和提示词原文）。图片存为 `Claudex-Switch-Wrapped-2026-NN.png`。终端开头显示品牌，结尾显示三项核心数据；只有 npx 运行时才推荐主项目。README 首屏加入 Wrapped 入口和三张示例数据预览图。npm 发布拆成独立 job，用 Trusted Publishing（OIDC），`NPM_TOKEN` 作为备用。多账号推荐未做：现有数据无法在不读账号文件的前提下可靠识别多账号。验证：全量测试、文档检查、构建通过；真实数据中文、英文、隐藏项目名各导出 12 张 PNG 并逐张检查；`npm pack` 产物共 4 个文件，在只有 Node、没有 Bun 的环境下用空 HOME 和真实 HOME 各跑通一次，真实 HOME 的结果与 Bun 版一致。

- [x] 2026-12-20：v1.38.0 年度总结改为 Wrapped 式故事卡：每张卡讲一个发现，标题即结论（爆发月、主力工具与模型、主线项目、每次提问 AI 自主步数、同时运行的会话数、你和 AI 的作息、缓存占比、年度口头禅、极端瞬间、年度称号、分享总结卡）。每张都是 1080×1350 的 SVG，可在浏览器单张或全部存成 PNG，可一键隐藏项目名；中英两套文案，默认跟随系统语言，`--lang` 可指定。数据不足的卡自动略过。顺带修复：Codex 等 WAL 数据库在写入方退出后（无 -shm）只读打开失败，导致 Codex 用量被悄悄少算一半以上；现在失败时以 immutable 方式重读，仍读不到就在报告里提示。验证：全量测试、类型 / 文档检查、构建通过；真实数据生成 13 张卡，中英文截图检查，无头 Chrome 实测 SVG→PNG 导出成功。

- [x] 2026-12-20：v1.37.0 新增年度总结 `claudex-switch wrapped`，未安装也能 `npx claudex-wrapped`（独立 npm 包，单文件零依赖，Node 18+）。只用新用户本机已有的数据：git 全年代码量、Codex 线程数据库（全部历史）、OpenCode 数据库、Claude Code 会话日志（默认 30 天）与提问历史；报告注明每项覆盖的日期。代码量口径同时用于 `list` 走势：只算本地与远程分支（不算 attic 等备份引用、stash），rebase / cherry-pick 副本按“标题+逐文件行数”去重，单文件一次超 2000 行、单次提交超 1 万行不计。本机实测 19 秒，Node 下 `npm pack` 后经 npx 运行结果一致；全量 780 项测试、类型 / 文档检查与构建通过。

- [ ] 2026-12-21：首发 `@claudex-switch/wrapped` 到 npm 并接上自动发布（包名改用已注册的 `@claudex-switch` 组织；旧的 `claudex-wrapped` 不再发布）。步骤：① 本机 `npm login`（需本人，含 2FA），在 `packages/claudex-wrapped` 里 `npm publish --access public` 发首版；② 在 npmjs.com 该包 Settings → Trusted publishing 添加 GitHub Actions：仓库 `Holden-Lin/claudex-switch`、工作流 `release.yml`（有报道称从未成功发布过的配置 48 小时后失效，未经 npm 官方确认；稳妥起见，配置后紧接着打下一个 tag）。之后每次打 tag，release 工作流的 `npm` job 用 OIDC 自动发布；未配置时该 job 失败，但不影响 GitHub release 与 Homebrew。完成信号：另一台机器上 `npx @claudex-switch/wrapped --no-open` 输出年度摘要，且下一个 tag 的 `npm` job 成功。

- [ ] 2026-12-21：用真实的第二台电脑验收多设备合并。MacBook 在 Tailscale 上在线，但 22 端口不通（没开远程登录，按约定不去开），其余 SSH 服务器上都没有 AI 编程记录，所以本次只用复制的历史和虚构数据验证了合并。步骤：在 MacBook 上 `npx @claudex-switch/wrapped --export macbook.wrapped`（npm 首发前用仓库里的 `node packages/claudex-wrapped/cli.js`），AirDrop 到 Mac mini，再 `--import macbook.wrapped`。完成信号：报告出现「开发集群」卡，两台的 token、活跃天数与各自单独运行一致，重复会话 / 提交被排除，并回答「漏算了多少、哪台承担最多、同时管理多少会话」。
- [ ] 2026-12-21：在真 iPhone 上验收扫码流程（目前只做了 WebKit 模拟）：报告里「在手机上分享」扫码 → 公开页显示同一张卡 → 长按存图、分享图片、复制文案各一次。完成信号：三项在 iOS Safari 实机都成功；若 iOS 拦截了分享文件，记录现象再调整。
- [ ] 2026-12-21：Wrapped 推广复盘：发布后第 3、7、14 天各运行一次 `scripts/promo-metrics.sh`，与基线（仓库外 `~/.local/share/claudex-switch/promo-baseline/2026-12-21.json`：20 star、14 天 40 次访问 / 25 独立访客、806 次 clone、Release 下载 1351、npm 0）对比。完成信号：三次结果都已记录，并判断是否值得继续投入。

- [x] 2026-12-20：v1.36.2 修模型名带 `[1m]` 的第三方 API 账号从不提前压缩（实测涨到 61 万 token 无一次压缩）：默认压缩窗口 500K，并清除继承的百分比；账号自定义 env 优先，Claude 模型不变。

- [x] 2026-12-10：v1.34.0 WorkBuddy 别名的 `--run` 启动官方 CodeBuddy Code；修复 Codex、Antigravity 代理登录页开在普通窗口。714 项测试、类型／文档检查与构建通过；`scripts/verify-private-browser.ts` 用真实 claude 2.1.341 / codex 0.174.0 / opencode 2.0.32 核对均请求无痕窗口，Codex 经本地假授权服务走完登录并保存；真实 codebuddy 2.182.0 在隔离 HOME 用假 token 核对区域正确、不写共享登录文件。

- [ ] 2026-12-10：升级 v1.34.0 后用真实账号各验一次。完成信号：`claudex-switch buddy --run --model deepseek-v4.1-flash -p "Reply OK"` 返回 OK；`claudex-switch refresh <Codex 别名>` 打开无痕窗口并刷新成功。

- [ ] 截止 2027-01-15：Claude Code 停用内置 auto mode 检查，经代理跑非 Claude 模型的 `cc` 会话（现用 `CLAUDE_CODE_AUTO_MODE_SERVER=0`）届时会逐条询问或拒绝执行；CLIProxyAPI 已明确不做服务端检查（其 issue 8940）。完成信号：`cc` 有截止后仍可用的默认权限模式，或本地桥能返回 `safeguard_results`，并用真实 Claude Code 验证一次工具调用。

- [x] 2026-12-08：v1.33.2 修严重 bug「每 add 一个 Claude 账号就有一个旧账号过期」：`add` 在全局槽有凭据且不导入时执行 `claude auth logout`，而 Claude CLI 2.1.x 的 logout 会在服务端吊销该授权；全局槽是当前默认别名凭据的副本，于是该别名被吊销（与浏览器 / 隐私模式无关）。改为 `releaseGlobalOAuthSession()`：先把全局槽里可能已轮换的新 token 存回所属别名，再只在本地清空；已属于某别名的会话不再提示导入（两个别名共用一份授权会互相轮换失效）；`refresh` 登录前同样本地清空，失败时恢复原别名。596 测试、类型 / 文档检查、构建通过；新用例在旧代码上 2 个失败。

- [x] 2026-12-08：v1.33.1 修严重 bug：在某别名的 `--run` 会话里（`!` 或 Bash 工具）执行 `claudex-switch add` / `refresh`，子进程 `claude auth logout|login|status` 继承会话的 `CLAUDE_SECURESTORAGE_CONFIG_DIR` / `CLAUDE_CONFIG_DIR`，于是先登出、再把新账号写进**该别名的私有凭据槽**（覆盖它），`add` 读全局槽读不到又报 “Login failed”。现统一经 `globalClaudeAuthEnv()` 指向全局存储；API-key 别名 `--run` 也不再继承父会话私有槽。`add` 只以全局槽里真有凭据为准决定导入 / 登出（全局 settings.json 注入的 token 会让 `auth status` 恒报已登录）。新增静态守卫：任何 `f("claude", [...])` 调用必须显式传 env。另修本机 Bun 1.4 转译缓存写入探针 HOME 致 home-isolation 测试误红。595 测试、类型 / 文档检查、构建通过；修复前用例精确复现 “Login failed or was cancelled.”。

- [ ] 2026-12-08：升级到 v1.33.2 后恢复 hmanka（21:09 已 refresh 成功，21:16 `add team` 的 `claude auth logout` 又把它在服务端吊销，接口返回 “OAuth access token has been revoked”）：在普通终端 `claudex-switch refresh hmanka` 用 Manka 账号登录。完成信号：`claudex-switch list` 中 hmanka 恢复额度显示，且之后再 `add` 新账号不会让任何已有别名失效。

- [x] 2026-11-25：v1.30.0 将 AGY 别名的 `--run` 改为独立原生 profile，首次由官方 `agy` 完成 Google 登录。536 项测试、类型／文档检查与构建通过，构建版在隔离 HOME 用真实 agy 1.5.17 打开独立 OAuth 登录界面。

- [x] 2026-11-15：v1.28.8 修 Codex 0.169 按 ChatGPT 账号隐藏 `/resume` 会话：受管账号所建会话在切换、`-run` 前后改为共享；rollout 首行修改保持字节长度（旧版改短会让 Codex 恢复后跳过追加记录，自动补回）；覆盖 `.jsonl.zst`。498 测、真实数据副本 + 真实 Codex 0.169 app-server 前后对比通过。

- [x] 2026-10-31：v1.26.11 修复 OpenCode Console 将 `opencode-go.models: {}` 改为“继承官方目录”后，`openlam42 --run` 误报没有 Go model。模型配置按 overlay 解释，仍排除显式禁用、未知目录及 Zen 路由。416 项测试、类型 / 文档检查、构建和真实 OpenCode 2.0.32 订阅验收通过；构建版已用真实 `openlam42` 进入显示 DeepSeek V4.1 Flash / OpenCode Go 的 TUI。

- [x] 2026-10-30：v1.26.10 接入已实测的 agy 模型组额度与 WorkBuddy 套餐 / 积分；查不到的套餐和额度隐藏占位文字，保留有效登录与配置提示。416 项测试、类型 / 文档检查、构建通过；隔离 HOME 的构建版命令从真实接口拉数、写缓存并渲染，源登录文件哈希未变。

- [x] 2026-10-30：v1.26.9 精简 list：agy / WorkBuddy 状态去掉重复 CLIProxyAPI；OpenCode 隐藏代理状态与模型，保留套餐及额度。代理渲染回归覆盖实际 list 输出。

本次版本 v1.26.7：修 WorkBuddy 常报 `429 … 14018 Credits exhausted` / `6004`。不带 `--model` 时 Claude Code 用自身的 `claude-opus-5-5` 等 ID，旧映射把主档位指向目录第一项 Auto（`default-model`，按路由扣积分、窗口 176K），haiku 档指向 `glm-5.3-flash`（x0.08）；免费计划积分用完即 14018，而 x0.00 模型照常可用。现在目录标出免费模型时，四档默认映射到窗口最大的免费模型（WorkBuddy AI 为 `deepseek-v4.1-flash`），旧的自动付费档位迁移一次，此后手动改的付费档位保留。本地桥把 6004 写明的重置时间转成 `Retry-After`，CLIProxyAPI 只冷却到重置时刻；14018 报错改为列出仍可用的免费模型。旧版桥在代理空闲时下次启动自动重启。406 项测试、类型 / 文档检查、构建通过；真实 Claude Code 2.1.312 + CLIProxyAPI 7.3.15 + 真实 WorkBuddy 插件（合成上游）端到端核对：四档均为免费模型、6004 冷却 120 秒且上游只请求一次、14018 列出免费模型。

本次版本 v1.26.6：原生 Claude OAuth 与未显式配置 Opus 映射的 API 账号，`opus` 默认指向 `claude-opus-5-5`；已保存的 API / 本地代理映射保留。403 项测试、类型 / 文档检查和构建通过；复制 satoshi 必要配置至临时 HOME，真实 Claude Code 2.1.312 非交互 `--model opus -p` 的初始化及响应模型皆为 `claude-opus-5-5`，答 `OPUS55_OK`，源账号文件哈希未变。

本次版本 v1.26.5：Codex `terra` 指向 `gpt-6.1-terra`；新建 ChatGPT 本地代理的 Opus / Sonnet 和子代理映射也更新，已有保存的主模型映射保留。400 项测试、类型与文档检查、构建通过；隔离账号经构建版 `model cx terra` → `list --no-usage` 显示新模型。

本次版本 v1.26.4：修 WorkBuddy 报 `11101 Non-stream chat request is currently not supported`。WorkBuddy 只接受流式请求，本地桥把 Claude Code 的非流式请求改为流式再合并成完整回复（含思考、工具调用、用量）；旧版桥空闲时下次启动自动重启。400 项测试通过；真实 WorkBuddy AI 账号经新桥的非流式文本与工具调用均返回完整 JSON；真实 Claude Code 2.1.309 + CLIProxyAPI 订阅端到端脚本新增非流式与旧桥重启核对并通过。

本次版本 v1.26.3：WorkBuddy 的 auto mode 分类器默认用 `deepseek-v4.1-flash`，只写入该账号 `--run` 私有设置，账号 env 可覆盖。真实 Claude Code 2.1.309（含非 bare）核对分类请求全部走该模型。

本次版本 v1.26.2：订阅模型按目录窗口压缩。Claude Code 把未知模型 ID 当 200K，WorkBuddy 的 1M deepseek 在 40% 设置下约 72K 即压缩；现写入 `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 与逐模型 `modelSettings.autoCompactWindow`，deepseek 约 392K 压缩。真实 Claude Code 2.1.309 逐模型核对有效窗口，订阅端到端脚本通过。

本次版本 v1.26.1：裸 `workbuddy` 首次使用先选国际版（workbuddy.ai）或国内版（workbuddy.cn），修复国际版账号被带到国内版登录页的问题；`workbuddy-ai` 仍直达国际版。396 项测试、类型检查通过；两版登录接口实测均返回 HTTPS 登录页，选择国际版后实际进入 WorkBuddy AI 登录流程。

本次版本 v1.26.0：支持 `workbuddy`、`workbuddy-ai`、`cursor --run --cliproxy claudecode`，复用独立订阅插件，无需安装 magpie。首次选择浏览器或原应用登录，模型菜单取账号目录，凭据及代理生命周期按账号隔离。本地转换代理默认采用官方客户端分类器兼容设置；截图 429 是独立的 agy 配额耗尽。395 项测试、1,835 断言、类型 / 文档检查及构建通过；真实 Claude Code + CLIProxyAPI + WorkBuddy 插件在合成上游完成两轮 Read，Node 与 Bun 编译版的流式回复、断线取消及代理启停皆通过。真实订阅登录仍待账号验证。

本次版本 v1.25.8：修 agy 仍报 `unknown provider for model claude-opus-5-5`。CLIProxyAPI 新启动时先给内置旧目录，数秒后才换远程目录；现等目录稳定，停用的 Claude 4.6 改到最新版，并映射 Claude Code 自身及已保存的模型 ID。升级后结束旧 agy 会话再运行 `claudex-switch agy --run --cliproxy claudecode`。

本次版本 v1.25.7：补齐 Antigravity 的模型目录同步、旧映射迁移、去重菜单与 Claude Code / Agent SDK 系统提示兼容。真实客户端与两轮工具调用已通过，发布后重开 `claudex-switch agy --run --cliproxy claudecode` 即可；若旧会话仍占用代理，先退出旧会话。

本次版本 v1.25.1：修 `claudex-switch agy --run --cliproxy claudecode` 报 `Unknown command: "agy"`（v1.25.0 的分发只在别名已存在时转运行路径，而 `agy` 首次使用要靠解析器自建别名）。发版后请用该命令实测一次 Antigravity 首用流程。

## Next

- [ ] (12-25) **核对 OpenCode 桌面版、WorkBuddy 桌面版的真实记录能被 Wrapped 读到** — 完成信号：在装有这两个 App 的电脑上各开一个会话，npx @claudex-switch/wrapped --json 的 sessions.byTool 里 opencode 与 codebuddy 都增加
- [ ] (12-22) **每日同步自动发版推不上 tag** — 完成信号：sync-daily.sh 打的 tag 能过 pre-push 钩子，有测试；下次用到：下一次模型别名自动升级
  `scripts/sync-daily.sh:64` 用 `git tag -a`，本仓 pre-push 钩子拒绝带注释的 tag；12-22 手工发 v1.43.0 时实际被拒一次。模型别名自动发版会推不上 tag，按 tag 安装也会失败。改成不带注释的 tag，并加一条测试。
- [ ] (12-21) **Vercel Token Pass：用真实 Key 验证 Claude Code 套餐计费** — 完成信号：claudex-switch add vercel 选择 Vercel Token Pass 后，vercel --run 完成一次请求；Vercel 控制台 provider 显示 Token Pass，其他账号仍可独立运行。
- [ ] (12-09) **activity trend 测试与日期相关，main 上随日期变红** — 完成信号：tests 里 activity trend 用固定时钟，跨日期稳定通过
- [x] (12-07) **v1.33.0 Cursor 原生 CLI 按别名切换账号** — 完成信号：两个别名原生启动使用各自凭据；首次登录和刷新经过身份校验；真实 Cursor 读取测试文件成功；完整验证通过 ✅ 12-07 591 项测试、2968 个断言、类型和文档检查及构建通过；31 项针对性检查通过；真实 Cursor 2026.12.04-3564be9 读取测试文件返回 CXS_NATIVE_FILE_OK，未启动代理；证据 docs/receipts/cursor-native-live.json。
- [ ] (11-26) **测试 RelayRouter GLM selection persists… 在 v1.30.0 起就红** — 完成信号：bun test 全绿
- [ ] v1.30.0：分别运行 `claudex-switch agylam42 --run` 和 `claudex-switch agy --run`，在各自 OAuth 页面完成一次登录，重开核对邮箱及 `/usage`。
- [ ] (11-25) **修 main 上已红的 RelayRouter GLM 选择持久化测试** — 完成信号：bun test 全绿
  测试 `run alias session > RelayRouter GLM selection persists with its window and cheap side-query model` 在 v1.29.3 前的 main 上就失败；ROOT 11-25 合入 993960a 后全量 bun test 发现，旧 main 复现，非 CX-AGYRUNACCT 引入。
- [ ] v1.28.8：升级后运行一次 `claudex-switch satoshix`（应提示共享 8 个、修复 3 个会话），再 `codex resume` 确认 holdenx 的“优化流动性奖励看板排序”出现；真实 TUI 未在本次验证。
- [ ] v1.26.4：结束现有 workbuddy 会话后重新运行，确认不再出现 11101 报错。
- [ ] v1.26.2：结束现有 workbuddy 会话后重新运行 `claudex-switch workbuddy --run --cliproxy claudecode`，确认启动时无 “doesn't recognize the model” 警告，deepseek-v4.1-flash 长会话不再在约 70K 压缩。
- [ ] v1.26.1：在本人终端运行 `claudex-switch workbuddy --run --cliproxy claudecode`，区域选国际版，完成浏览器登录，核对 `/model` 并做一次短对话及 Read 调用。
- [ ] v1.26.0：在本人终端运行 `claudex-switch cursor --run --cliproxy claudecode`，完成真实订阅登录，核对 `/model` 并做一次短对话及 Read 调用；本机 Cursor 未登录、未检测到 WorkBuddy，当前证据为真实客户端配合合成上游。浏览器登录保存独立账号，原应用登录引用会跟随账号切换。

- [ ] 用户升级 v1.25.0 后跑 `claudex-switch list`，核对 `wk` 后的重置时间与各家官网/`/status` 显示一致（本次仅以测试数据验证，真实 HOME 被仓库保护拦截）。
- [ ] 用户升级 v1.24.0 后开新终端，确认 `.zshrc` 里的 `list --cached` 第一次没有走势（缓存尚未生成），第二次起出现走势且启动无明显变慢。
- [x] ~~用户自行在 `~/.claude/settings.json` 加 `"cleanupPeriodDays": 3650`~~（2026-12-20 撤销：统计只用新用户默认就有的数据，不靠改配置补齐；`list` 走势只看 30 天，不受影响）

- [ ] 用户升级 v1.22.0 后，在默认 Codex 账号之外运行一次 `claudex-switch <另一个codex别名> -run`，在 Codex 里 `/status` 核对身份，退出后 `claudex-switch list` 确认默认账号未变、裸 `codex` 仍是原账号（本次仅在隔离 HOME 用真实 `codex login status` 验证）。
- [ ] 用户首次运行 `claudex-switch holdenx --run --cliproxy claudecode`（或 satoshix）完成浏览器登录，确认同账号核对通过、Claude Code 能对话（本次只用 fake 二进制验证；真实 OAuth 需本人操作）。
- [ ] 用户决定是否接 Antigravity：运行 `claudex-switch agy --run --cliproxy claudecode`，确认风险提示后登录，核对 `list`/`.env` 里选出的真实模型 ID 和一次短对话（本次未做真实登录）。
- [ ] 用户升级 v1.25.1 后重试 `claudex-switch agy --run --cliproxy claudecode`（v1.25.0 该命令报 `Unknown command: "agy"`，分发缺陷已修）：确认风险提示后登录，核对 `list`/`.env` 里选出的真实模型 ID 和一次短对话。升级前可用 `claudex-switch use agy --run --cliproxy claudecode`（`use` 分支不查别名表，已在已装 1.25.0 上实测可达风险提示）。
- [ ] 反向客户端：`--cliproxy codex|opencode`（让 Codex / OpenCode 经 CLIProxyAPI 用 Antigravity、OpenCode Go 等上游；Codex 需走代理的 Responses 接口）。Claude 订阅借给其它工具违反 Anthropic 条款，不做。
- [ ] 用户在 Warp 里新开 tab，确认不再卡在 "starting zsh..."（本机只在 zsh 子进程里测到启动 0.3 秒，Warp 本身未测）。
- [ ] 修复版装好后，在用户日常目录重试 `claudex-switch openlam42 -run`，确认不再出现 "configured default agent is unavailable in this location"（本机复现：私有 server 启动约 2 秒内 `/api/agent` 可 200 返空表）。

- [ ] 用户升级 v1.18.4 后运行 `claudex-switch opensatoshi -run`，确认选择器列出全部 Go 模型、切换其他模型短请求成功（真实 HOME 有防护，本次未改动该别名）。
- [ ] 用户在 v1.18.2 重试失败的第二账号 `add`，选择 Subscription 并授权它的 Go workspace，再 `-run` 发短请求、查 `/sessions`；真实订阅模型响应和计费仍待用户实测。已只读核对生产 Console 双 provider 结构与 `openlam42` 额度，并以真实 OpenCode 2.0.22 + 对应结构 fixture 验 Go 端点、OAuth 绑定、旧默认值转换和 A/B 隔离；不自行刷新已有账号。
- [ ] 拿到第二账号 key 后，在隔离 HOME 用真实 key 走一次新 `add` 导入/验证流程，再 `-run` 发短请求并查 `/sessions` A/B 隔离；本机 `openlam42` 已导入真钥并验额度，但真 key `-run` 短测仍缺。
- [ ] 在真实 HOME 上跑一次 `claudex-switch webconfig`，确认自己的账号列表和密钥显示无误（本次仅在隔离测试 HOME 中验证）。
- [ ] 用户返回后，在日常项目中运行 `claudex-switch chatgpt --run` 试用交互体验；无需为了测试主动重新登录。
- [ ] 全局 active 的 Claude 账号目前仍是 `chatgpt`（本机 CLIProxyAPI），所以裸 `claude` 会走 gpt 路由。若想让裸 `claude` 回到别的账号，由用户自行 `claudex-switch <alias>`。

## Done

- [x] 2026-10-22：修 agy 选/存 Opus 5.5 后仍报 `400 unknown provider for model claude-opus-5-5`（v1.25.8）。根因实测：CLIProxyAPI 7.3.20 启动约 2 秒先给内置旧目录（无 Opus 5.5），约 4 秒后才换远程目录，旧同步取第一份，默认停在已停用的 Opus 4.6，共享 `settings.json` 存的 `claude-opus-5-5` 无映射。现新代理等目录变化（≤12 秒），停用 Claude 版本迁至同系列最新、菜单隐藏，`modelOverrides` 覆盖 Claude Code 自身及已保存 ID。368 项测试、1,658 断言、类型 / 文档检查、构建通过；真实 Claude Code 2.1.308 + 本机 agy 代理：旧配置重现 400，新配置答 `AGY_E2E_OK`，Read 工具两轮通过。

- [x] 2026-10-21：修复 agy 选 Opus 后 `unknown provider` 及完整 SDK 请求 429（v1.25.7）。不猜模型 ID，保留完整后缀，每次启动修正失效映射；菜单由注册目录生成；采用原生系统提示兼容配置，升级不终止活跃会话。Claude Code 2.1.306 + CLIProxyAPI 8.0.30：默认 Opus、Sonnet、Gemini、连续两轮 Read、实际 `/model` 选择与 `AGY_UI_OK` 皆通过。复测脚本与脱敏证据见 `scripts/verify-antigravity.ts`、`docs/receipts/agy-claude-code-live.json`；原账号文件未改。

- [x] 2026-10-21：启动器中断时转发退出信号，并等待客户端退出后释放代理会话（v1.25.6），避免超时或终端关闭留下后台请求。360 项测试、1,607 断言、类型 / 文档检查、构建通过；构建版 CLI 隔离 HOME 实测向启动器发送 OS SIGTERM，客户端收到信号并退出、无孤儿进程、代理会话已释放。未终止的客户端仍持有会话，期间代理替换被拒绝。

- [x] 2026-10-21：Antigravity 工具历史兼容性与代理升级保护（v1.25.5）。旧 CLIProxyAPI 7.3.15 的转换会让混合文本、system/developer 提醒及签名思考块破坏工具结果顺序；相同上游回归旧版四败、新版 7.3.20 全过，相关包 339 项测试 / 子测试通过。新增 ≥7.3.19 版本守卫、`doctor --binary` 按账号替换（生命周期锁、会话保护、就绪后保存、保存失败清理），以及 HTTP 错误分流。项目 357 项测试、类型 / 文档检查与构建通过；构建版 CLI 在隔离 HOME 验证旧版拒绝、升级保留数据、429 提示及无模型强制的 Bearer 启动，均通过。离线证据见 `docs/receipts/cliproxy-tool-history-ab.json`。

- [x] 2026-10-21：修复 `agy --run --cliproxy claudecode` 模型强制及交互未登录问题（v1.25.4）。`--cliproxy` 无显式模型时不传 `--model`、不在私有配置固定主模型，仍可 `/model` 自选；本地代理统一用 Bearer token，避免 API Key 确认默认拒绝后无凭据。337 项测试、1,554 断言、类型 / 文档检查与构建通过；真实 Claude Code 2.1.305 交互复现旧错，改后无需登录、会话内选 Opus 5.5 并收到 `AGY_AUTH_OK`。

- [x] 2026-10-21：autoreview 改为默认关闭（v1.25.3），Codex / OpenCode 统一仅以 `--autoreview on` 为本次会话开启；默认显示 `Autoreview: off (default)`，不改父环境或 Codex 权限审批模式。334 项测试、1,528 断言、类型 / 文档检查、构建通过；隔离 HOME + 构建版 CLI + 假 Codex 验证 alias / use 两入口的默认、on、off 共 6 例，子进程环境与显示一致。

- [x] 2026-10-21：修复 `claudex-switch update` 将 Bun 安装误判为 npm/nvm（v1.25.2）。当 `~/.local/bin/claudex-switch` 链接到 Bun 且 `~/.local` 也是 npm prefix 时，原检测只认 bin 目录，漏认链接最终目标；现比对 Bun 全局入口的真实目标。回归覆盖外部链接、Node 解析后的包内路径，以及 Bun 共存时真正的 npm 安装仍被拒绝；334 项测试、类型 / 文档检查、构建通过，本机真实路径已正确识别为 Bun。

- [x] 2026-10-19：修 `claudex-switch agy --run --cliproxy claudecode` 报 `Unknown command: "agy"`，随 v1.25.1 发布。根因：dispatcher 仅在别名已存在时转 run 路径，而 `agy` 首次使用要靠 cliproxy 解析器自建别名，故永远走不到解析器（单测直调解析器，未覆盖 CLI 入口）。修法：带 `--cliproxy` 的 run 调用即使别名不存在亦转 run 路径，判定权归解析器；`agy` 漏 `--cliproxy` 时提示正确命令。新增 4 项 CLI 级用例；`bun run verify` 331 项 0 失败；v1.25.1 已发布，CI 绿；已装 1.25.1 实测 `agy --run --cliproxy claudecode` 达风险提示、`nope --run --cliproxy claudecode` 报 `Alias "nope" not found.`。
- [ ] 本机跑测试前先清掉 shell 里的 `OPENCODE_DB` / `OPENCODE_CONFIG_CONTENT` / `XDG_*`（OpenCode V2 受管会话残留）：不清会读真实 HOME 的 `opencode.db`，add.test.ts 与 13 项 OpenCode 用例假失败（CI 干净环境不复现）。

- [x] 2026-10-17：`list` 每周额度后加本地重置时间 `Wed16`（v1.25.0）。取已有 `weeklyResetsAt`，按最近整点取整、小时补零；无重置时间不显示。新增单测（周几/取整/补零/空值）与 list 集成断言（Claude usage API → 渲染），LA 时区复跑通过；`bun run verify` 327 项全过。

- [x] 2026-10-17：`list` 新增近 30 天 token / 源码行走势（v1.24.0）。token 取本机 Claude Code（含各 profile，按消息 id 去重）、Codex（累计值取增量）、OpenCode（原生库 + V2 私有库按消息）日志，含缓存；代码行取这些会话 cwd 对应仓库中本仓库 `user.email` 的提交，git pathspec 只 diff 源码（单仓库 9–11 秒降到 0.2–0.6 秒），排除产出目录，跨仓库按 hash 去重。后台每 10 分钟最多算一次，真实数据约 3.2 秒；临时 HOME 下构建版 `list --cached` 0.31 秒出走势。326 项测试、文档检查、构建通过。

- [x] 2026-10-16：修复受管 OpenCode 会话看不到 GLM-5.3-Flash-Free / LL Alpha Free 的问题，随 v1.23.3 发布。原因：私有会话强制禁用目录刷新，只用 OpenCode 二进制内置目录（DeepSeek Free 在内置目录中，故此前可见）；两者与 DeepSeek 同属 `opencode` provider，非 Go / Zen 前缀或价格过滤所致。修复：key 与 Console 两条路径在模型发现前共用目录准备（公共目录、5 秒超时、5 分钟缓存，按内容 SHA-256 固定快照并经 `OPENCODE_MODELS_PATH` 贯穿发现 / 路由检查 / 最终 TUI；失败保留上次有效、首次离线回退内置；不硬编码模型 ID，Go 解析、显式禁用、零价检查与压缩保护不变）。320 项测试、1,469 断言、34 个测试文件、类型 / 文档检查、构建、发布守卫通过；真实 OpenCode 2.0.30 + 临时 HOME 前后对照：原版构建缺失 GLM / LL Alpha，修复版 `/models` 可见并实际选择 GLM-5.3-Flash-Free 后退出；真实 Console 假账号完整验收通过（付费过滤、A/B 隔离、token 续期）。

- [x] 2026-10-16：修复 OpenCode V2 别名看不到免费模型，随 v1.23.2 发布。免费资格按全部输入 / 输出 / 缓存价格档位为零判断，Go 凭据与原生免费路由分离；保留显式禁用规则，并为可切换的小窗口免费模型设置会话压缩余量。315 项测试、1,433 断言、类型 / 文档检查、构建、发布守卫通过；真实 OpenCode 2.0.30 + 临时 HOME + 假 Go key：构建版 CLI → TUI `/models` 搜索并选择 DeepSeek V4.1 Flash Free → 实际对话显示 `TUI_FREE_OK`；独立无交互免费调用返回 `FREE_MODEL_OK`。真实 OpenCode + 假 Console 完整验收通过，含免费可见、付费过滤、A/B 账号隔离及 token 续期。

- [x] 2026-10-16：修复 v1.23.0 的“小窗口模型写满报错、不再压缩”代价，随 v1.23.1 发布。受管 V2 会话在起始模型有效窗口（`limit.input || limit.context`，与 OpenCode 触发公式一致；元数据缺失按 OpenCode 200K 回退）< 500,000 token 时保持自动压缩开启，写入会话级 `compaction.buffer`（约窗口 10%、不低于 OpenCode 自身 16,000 token 下限），压缩在约 90% 窗口处触发；用户自带更小但仍 ≥ OpenCode 最小余量的 buffer 维持不变；不改用户全局 `opencode.jsonc`，≥ 500,000 保留用户设置。311 项测试、1,414 断言、类型检查、文档检查、构建、发布守卫通过；3 项新/改测试在 v1.23.0 源码上失败、修复后全过。隔离 HOME + 真实 OpenCode 2.0.29 冒烟（shipped 代码生成受管内容 + 全局 `reserved=500000`）：`/api/config` 文档序为文件 `{buffer:500000}` → 内容 `{auto:true,buffer:20000}`，有效 `buffer=20000`、`auto=true`，200k 模型触发点 180000（90%）。触发点与合并公式取证：v2.0.29 bundle 字节偏移 120846611（常量）/120850886（compact）/120861715（`im()`）/120585507（`reserved`→`buffer` 归一化）/120863136（按文档序应用）。

- [x] 2026-10-16：查清并修复免费模型“无限自动压缩”，随 OpenCode V2 无交互 `run` 一起发布 v1.23.0。根因：2026-10-15 window 11 的会话 `ses_ebfdf4ea0ffevgBrO4d1Rsn4pK` 使用 `opencode/deepseek-v4.1-flash-free`（窗口 200,000），用户全局 `compaction.reserved=500000`，OpenCode 自动压缩触发点 `窗口 − reserved` ≤ 0，首条消息 27ms 后即触发压缩（session DB 记录 status=failed / reason=auto / compaction.interrupted；OpenCode 2.0.21 代码 SessionCompaction.compact 的 `im()` 触发点）。修复：受管 V2 会话在起始模型（选中模型 + 默认 agent 模型）窗口 < 500,000 token 时把 `compaction.auto=false` 写进本次 `OPENCODE_CONFIG_CONTENT`，不改用户全局配置；≥ 500,000 保留用户设置；写满窗口改为报错、不再压缩。311 项测试、1,402 断言、类型检查、文档检查、构建通过；隔离 HOME + 真实 OpenCode 2.0.21 冒烟：minimax-m2.7（204,800）与无元数据的 omen-alpha（200,000 回退）捕获到 `compaction.auto=false` 与提示行，kimi-k3（1,048,576）配置内容不含 compaction、保留用户设置；真实私有 server 合并结果为文件 `{buffer:500000}` + 内容 `{auto:false}`。
- [x] 2026-10-15：OpenCode V2 别名支持无交互一次性 `opencode run`（`claudex-switch <alias> -run run [--format json] "<提示词>"`）：`run` 与 `--standalone --auto` 置于子命令位置（根解析器拒绝子命令前的根 flag），只放行消息与 `--format` / `--thinking` / `--title` / `--file` / `--print-logs`，仍拒绝目录、resume/session（`-c` / `-s` / `--session` / `--fork`）、`--model` / `-m`、`--agent`、`--server` 与未知参数；308 项测试、1,385 断言、类型检查、文档检查、构建通过。隔离 HOME 下验证：固定版 OpenCode v2.0.6 的 `run` 参数集与 `run --standalone --auto` 布局均可解析（假 provider 仅失败在模型路由），真实 2.0.21 上构建版 CLI 的 `serve` 凭据同步与最终 `run --standalone --auto` 启动参数、私有库 / 配置环境经 shim 捕获核对，全局库哨兵未动。
- [x] 2026-10-13：`<alias> -run` 保留默认账号（Codex 私有 `CODEX_HOME`、OpenCode 不改 active 标记），版本升至 `1.22.0`。305 项测试、类型检查、文档检查、构建通过；新增用例覆盖非默认账号隔离启动（全局 auth/config/active 不变、仅 auth 私有、sessions/config 链接、首次生成条目回收到 `~/.codex`）、默认账号直连 `~/.codex` 并回写 token、私有 home 的 token 回写、中转 provider 私有 config、purge 只删链接不删共享会话。隔离 HOME 下打包 CLI + 真实 codex 0.162.1 `login status` 在私有 `CODEX_HOME` 中识别登录，全局文件哈希不变。
- [x] 2026-10-13：新增 `--cliproxy claudecode`（参考 magpie），本机 CLIProxyAPI 支持 Codex / OpenCode Go / Antigravity 三种上游，版本升至 `1.21.0`。304 项测试、类型检查、文档检查、构建通过；新增 12 项覆盖首次登录与复用、换错账号零残留、Codex 配置逐字节不变、Go 双 wire、key 轮换空闲重启、purge 租约保护等。真实 `openlam42`（Go key）经代理用 `claude -p` 实测 kimi-k3（chat）、minimax-m3（Messages）、glm-5.3 / kimi-k3 工具调用、`doctor --live` 均通过；首次实测暴露的 `x-opencode-session` 与 Messages 路由 `x-api-key` 要求已修。Codex / Antigravity 真实浏览器登录未测。
- [x] 2026-10-13：修复 zsh 启动偶发 10–33 秒（`.zshrc` 里的 `claudex-switch list` 被个别额度接口 4–10 秒超时拖住）。改为缓存 + 后台刷新，版本升至 `1.20.0`。292 项测试、类型检查、文档检查、构建通过；真实 HOME 上 `--cached` 0.15 秒出全量额度、缓存 0600 且无密钥；带尺寸 PTY 下手动 `list` 先出缓存帧、8 次原地重绘、1.8 秒结束；临时 zshrc 副本启动 0.30 秒（原 1.3–33 秒）。
- [x] 2026-10-11：修复 OpenCode V2 启动校验对 agent 清单的就绪竞态（agent 校验改轮询、超时仍 fail-closed），随 v1.19.1 发布；285 项测试、类型检查、构建通过，真实 2.0.22 探针复现空表；默认与定版 installer 双验证通过。详见 req_changelog 2026-10-11 条。
- [x] 2026-10-06：`--autoreview` 扩至 OpenCode 别名，仅设/清本次启动的 `CODEX_COMPLETION_REVIEW_DISABLED`，Claude 仍拒绝。283 项测试、`bun run verify` 通过；真实 HOME 上用 `opensatoshi`（OpenCode 2.0.21 TUI）配假 reviewer 实测：`on` 时走完 CONTINUE→改文件→STOP，`off` 时显示 `Autoreview: off (this session)` 且不审。
- [x] 2026-10-05：评审 PR #8（仅改 CI 契约脚本里非 Go 模型的报错断言，适配 v1.18.3 提前校验；两个 CI job 通过），经用户授权合并（`daa0e40`）；该提交 main CI 的 release guard 失败属未升版中间态。V2 选择器只显示历史模型：受管 provider 只暴露 overlay 列出的模型；真实 OpenCode 2.0.21 隔离实测 44 个目录 ID（含虚构 ID）均能通过启动检查，遂启动时并入在线 Go 目录（不写入历史）。282 项测试、1,180 断言、类型检查通过；真实 2.0.21 假 key 启动检查 43 个模型入选择器、耗时约 1.2 秒。PR #9 rebase 后两 CI job 通过，合并 `907c598` 并发布 v1.18.4：release workflow 成功、6 项资产、latest 为 v1.18.4、release guard 通过。
- [x] 2026-10-05：合并远端 v1.17.0–v1.18.2 并解决 TODO 冲突；修复 key 型 Go 别名把显示名 `GLM-5.3-Flash` 当模型 ID 发给上游被拒的问题：`model`、`-run --model` 与已存默认值均按官方 Go 目录（与订阅路径共用抽取的 catalog 模块）解析，未知模型拒绝并列出可选；V2 历史去大小写重复。281 项测试、1,177 断言、类型 / 文档 / 构建通过；隔离 HOME 下打包 CLI 对真实目录验证显示名、含空格名转换及未知模型拒绝。
- [x] 2026-10-04：修正 v1.18.0 把 Console OAuth integration `opencode` 误当 Go model provider 的错误，Go 使用 `opencode-go` 与原生 Go 端点，排除同名 Zen 模型；旧默认值显示和启动均转 Go，无需重新登录。277 项测试、1,163 断言、类型 / 文档 / 构建 / 发布守卫通过；原生 2.0.22 双 provider fixture 14 项验收通过，包括正常 Node 脚本入口无 SQLite 警告。PTY 检查发现 Bun 入口乱码，已恢复 Node；无 sqlite3 的 Node SQLite 回退也验证无实验性警告，其他警告仍保留。`openlam42` 真额度与截图相符，用户确认只看剩余，无须改显示；只读诊断未刷新或写入真实凭据。
- [x] 2026-10-04：完成 OpenCode 浏览器订阅入口；273 项测试、1,144 断言、类型检查、文档检查、构建与发布守卫皆过；真实 OpenCode 2.0.22 在隔离 HOME 的 13 项模拟 Console 验收全过。覆盖 A/B 登录与额度、原生 token 轮换、绑定恢复、错误账号 / 无订阅 / 取消拒绝、刷新保留历史、打包 CLI list 和 -run；运行中 purge 保留账号，正常退出 / 启动失败均释放锁。版本升至 `1.18.0`，未读写真实账号。
- [x] 2026-10-04：OpenCode Go `add`/`refresh` 支持显式导入本机 OpenCode V2 库中 `opencode-go` 凭据，并在保存前以 usage 端点验证（401/403 重试、离线告警仍存）；用户 `openlam42` 已用原生真钥修好并验证额度。262 项测试、文档检查、构建通过；隔离 HOME PTY 实测无效 key 被拒且不落盘；版本升至 `1.17.0`。
- [x] 2026-10-02：完成 v1.16.0 发布前验证并发布：CI 离线合同（固定 OpenCode 2.0.6）与本机 macOS 合同（真实 OpenCode 2.0.21、假 key，覆盖私有 API 连接、启动配置、A/B 库隔离、`/connect` 恢复、refresh 同步、fail-closed 及无 key 日志）皆过；254 项测试 1,044 断言、类型检查、文档检查、构建通过。真实 key 短测因暂无 key 未做。四平台安装包及 Homebrew 配方经 tag workflow 发布。发布后校验：macOS arm64 下载校验和相符、含两份许可、`--version` 得 `1.16.0`、隔离 HOME 离线 JSON 得空清单；本地 Formula 与发布资产一致，release guard 通过。本次验证下载该安装包 1 次，曝光统计应排除。
- [x] 2026-10-02：按隔离验收包核对并合并 [PR #6](https://github.com/Holden-Lin/claudex-switch/pull/6)：候选补丁 SHA-256 相符、应用后 git tree 与 head `433359c` 逐字节一致，本机 254 项测试 1,044 断言、类型检查、文档检查、142 模块构建与 CLI help 通过，CI run #120 双 job 成功；合并提交 `688c3e2`，main 已同步，版本升至 `1.16.0`（暂不发布）。
- [x] 2026-10-01：v1.15.0 已发布并设为 latest，四平台安装包和 Homebrew 配方齐备，release workflow 与 main CI 通过；macOS arm64 下载校验和、许可文件、版本及隔离 HOME 离线 JSON 验证通过。本次验证下载该安装包 1 次，曝光统计应排除。
- [x] 2026-10-01：审核并合并 [PR #5](https://github.com/Holden-Lin/claudex-switch/pull/5)，本地 main 已同步；审核验证为 232 项测试、895 断言、类型检查及打包许可文件核对通过。
- [x] 2026-09-30：完成 v1.14.0 发布前验证：230 项测试、855 断言、类型检查、文档检查、构建及隔离 HOME 下打包 CLI 的离线 JSON 输出通过；通过 tag workflow 发布四个平台安装包及 Homebrew 配方。
- [x] 2026-09-30：Codex `sol` 默认指向 `gpt-6.1-sol`；版本升至 `1.13.2`。221 项测试、类型检查、构建及隔离 HOME 下打包 CLI 的模型保存、启动和下次默认读取验证通过。
- [x] 2026-09-29：Codex `-run` 默认使用 `--approve-for-me`（workspace-write sandbox + Auto-review），不再默认 Full Access；`--autoreview` hook 仍独立；版本升至 `1.13.1`。221 项测试、786 断言、类型检查、构建与 CLI 帮助验证通过。
- [x] 2026-09-25：Codex `-run` 增 `--autoreview on/off`，仅控制本次子进程；版本升至 `1.13.0`。221 项测试、类型检查、构建、发布守卫及临时 HOME / 假 Codex / Stop hook 联测通过。
- [x] 2026-09-23：本机 CLIProxyAPI 的 haiku 默认映射升为 `gpt-6-luna`，旧账号自动沿用；CLIProxyAPI 升至 7.3.15，真实 `doctor --live` 通过；版本升至 `1.12.4`。
- [x] 2026-09-23：新增 Opus 5.5 / GPT-6 Sol、Luna 模型别名（`sol`/`luna` 改指 GPT-6，新增 `astra`，裸 `fable` 指 Fable 5.1）；版本升至 `1.12.3`，213 项测试 0 失败。
- [x] 2026-09-15：更新检查增加 GitHub Releases API 备用查询，兼容 release URL 尾斜杠；版本升至 `1.12.2`；210 项测试 0 失败。
- [x] 2026-09-15：OpenCode `-run` 默认以 `--auto` 启动；版本升至 `1.12.1`，209 项测试 0 失败。
- [x] 2026-09-14：OpenCode Go 的 `list` 改显服务端 5 小时 / 周 / 月剩余额度，删去私有凭据/共享历史提示；真实端点无鉴权返回 401，209 项测试 0 失败。
- [x] 2026-09-14：OpenCode Go 改为私有凭据、全局共享会话历史；不同别名均可在 `/resume` 继续同一会话。真实 CLI 以 `OPENCODE_AUTH_CONTENT` 注入假凭据识别为 Go，49 项针对性测试 0 失败。
- [x] 2026-09-14：新增 OpenCode Go 订阅账号：可私有导入现有凭据或在原生 TUI `/connect` 登录，`-run` 以每账号独立 XDG 数据目录启动 TUI；205 项测试 0 失败，真实本机 `opencode` 1.18.30 隔离数据目录验证通过。
- [x] 2026-09-10：`webconfig` 分区标题加 `+` 新增账号（Claude / Codex API Key），抽 `src/accounts/create.ts` 供 CLI add 与网页共用。199 项测试 0 失败，浏览器实测两条创建路径 + 校验失败路径。余下三种需浏览器授权的类型（Claude OAuth / Codex ChatGPT / 本机 CLIProxyAPI）待做。
- [x] 2026-09-10：`webconfig` 账号行加铅笔改别名 + 删除（purge 语义，二次确认列出代价）；抽 `src/accounts/purge.ts` 供 CLI 与网页共用，别名校验收敛为一处。190 项测试 0 失败，浏览器实测改/删/取消/拒绝四条路径。
- [x] 2026-09-10：新增 `claudex-switch webconfig` 本机网页，批量查看/修改账号配置；Claude 账号支持自定义 env 与子代理/Fable 模型字段。181 项测试 0 失败，浏览器实测两类账号保存均落盘。
- [x] 2026-09-10：修复 API Key 账号 `-run` 被全局 `~/.claude/settings.json` 路由劫持；改为注入 0600 私有 `--settings` 文件。真实 deepseek 会话验证通过，165 项测试 0 失败。
- [x] 2026-09-08：本机 CLIProxyAPI 已合入；最终回归 164 项通过、0 失败，类型检查、构建、打包命令和发布版本检查通过。
- [x] 2026-09-08：完成真实 ChatGPT 登录、GPT-6/Terra/Luna 调用、Explore 只读子任务；原生请求体确认主模型 effort 与 Terra/max 子代理互不干扰。详见 [验收说明](local-cliproxyapi.md)。
