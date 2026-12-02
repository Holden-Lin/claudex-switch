需要用户：无

原因是 `refresh agy` 只刷新了 Claude Code 代理登录，`agy --run` 却读取另一个原生登录目录。已按 ROOT 确认的方案修复刷新入口；用户在 Mini 上刚完成的原生登录无需重做，本分支等待 ROOT 评审、合并和发版。

## 合同逐项结果

1. **已找出两个登录入口。** 原刷新入口进入 `refreshLocalCLIProxyAPI`，由 `runManagedCLIProxyAPILogin` 写入私有代理 `auth/`；原生启动指定 `--gemini_dir ~/.claude-profiles/<profile>/agy-native --app_data_dir antigravity-cli`，并设置 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`。原生凭据文件为该目录下的 `antigravity-cli/antigravity-oauth-token`，不会读取代理 `auth/`，也不会沿用 macOS Keychain 登录。本次只检查了文件元数据，没有读取 token 或 Keychain 内容。实机原生凭据 mtime 为 `2026-12-02T08:29:49.897Z`，与用户手动登录时间一致；默认 `~/.gemini/antigravity-cli` 没有该凭据文件，解释了直接运行 `agy` 仍未登录。
2. **已修复默认刷新入口。** `refresh agy` 打开与 `agy --run` 相同的原生 profile；首次登录在此完成并退出后，下次运行读取同一份登录。共享函数统一目录、文件存储设置和继承环境的清理。代理重登使用 `refresh agy --cliproxy claudecode`，保留原代理身份校验。默认刷新不要求代理身份指纹，也不修改代理凭据。证据：`Antigravity refresh establishes the same native login used by the next run, preserving the proxy credential`，分别通过源码入口和构建入口，含继承网关环境清理及下一次运行已登录的终端输出。
3. **已补旧代码失败的回归。** 在私有临时目录展开基线 `23ad972`，仅复制新增测试及其导入的共享常量文件；未替换基线生产入口。上述两个源码/构建用例均失败，原因为旧刷新仍要求代理身份指纹，未建立原生登录。日志见 `evidence/red-base.log`。`evidence/red.log` 另记录了实现前的首次失败。
4. **已核模型原样传递。** `--model gemini-4-neon-xhigh` 已正常，无需修改模型解析。`Antigravity consumes repeated --run flags, preserves native arguments and normalizes model effort without consulting the proxy catalog` 明确覆盖空格分隔的完整后缀及其他既有写法。实机使用改后的启动函数调用真实 `agy --help`，启动行保留完整后缀，见 `evidence/real-help.log`；该检查发生在 ROOT 明确禁止后续真实登录之前，未触发登录。

## 验证与限制

- 聚焦测试：`bun run test tests/native-subscription-run.test.ts tests/refresh.test.ts`，**25 pass / 0 fail**，见 `evidence/focused.log`。
- 完整套件：**569 pass / 1 fail**，570 tests / 50 files，见 `evidence/suite.log`、`evidence/suite.xml`。唯一失败是 `home isolation > incident probe (import stores, then set HOME) writes only the probe home`，Bun 1.4.5 在替身 HOME 写入 `Library/Caches/bun`；同一断言在基线复现，见 `evidence/base-regression.log`。`suite: 1 failed ⊆ base 23ad972`。最后追加的模型写法通过最终聚焦测试；完整套件覆盖的是同一生产代码。
- `bun run build`、`bun run docs:check`、`git diff --check` 通过。已从源码重新生成受版本管理的 `dist/claudex-switch.js`，没有手改产物。Bun 1.4.5 的打包辅助代码及工作树依赖路径注释使生成文件 diff 较大；没有改依赖清单或锁文件。
- 退出失败、取消或退出后没有非空原生凭据文件时不会报成功，并打印重试命令。测试：`Antigravity refresh does not claim a login when agy exits %i without saving one`、`Antigravity cancelled native refresh leaves both saved logins intact`。后者证明的是 switcher 不清理已有登录；原生 CLI 自身如何处理轮换由 agy 决定。
- 显式代理路由测试：`Antigravity explicit proxy refresh retains the proxy identity check and never opens native agy`，覆盖缺少指纹时拒绝的路径；真实代理 OAuth 成功流程本次**未测**。无效刷新参数有生产 CLI 入口测试。
- 原生刷新成功检查只看 agy 正常退出及凭据文件非空，不读取或验证 token 内容；已有文件但凭据失效且 agy 错误返回成功的情况**未测**。
- **未在真实输入上跑 refresh 登录流程**：ROOT 明确要求保护当前已可用登录。只读实机证据为真实二进制 `--help` 和凭据元数据（`evidence/real-metadata.log`）；未登录、登出、清理原生 profile，也未删除账号。完整 OAuth 与模型推理的用户界面未重新验证。
- 初次沙箱运行的两项旧代理测试因 loopback 监听被拒失败，放行本地测试监听后通过，见 `evidence/proxy-routing.log`；不计为代码缺陷。

## ROOT 决定、需求记录建议与交接

合同引述的用户原话（与实施决定分开）：

> 我用claudex-switch refresh agy更新的
>
> 如果不行那就是claudex-switch有问题
>
> 然后同步看claudex-switch的问题

ROOT 本轮确认：默认刷新走原生 profile，代理重登使用 `refresh agy --cliproxy claudecode`；不触发 Mini 上的真实登录。建议集成者把这一决定及上述原话的合同来源记入共享需求记录。共享 TODO、req_changelog 和 memory 本 worker 未改。

复用经验：前端按 native/proxy 分流时，刷新必须按同一分流规则路由，并用生产命令验证“刷新后下一次运行”而非只断言凭据写入。已用共享启动配置和回归测试固化，无需新增独立技能。

分支 `fix/agy-refresh-login-1202`，基线 `23ad972`。本 worker 不合并、不推送、不发版；该行为修复需要 ROOT 按项目流程发布新版本。工作树供 ROOT 评审和落地主动保留，未添加锁。未创建需保留的工作树内 ignored 数据；证据均在本目录并随提交交接。私有基线临时目录路径记录在 `evidence/base-path.txt`，不是 Git worktree，可由临时目录清理机制回收。
