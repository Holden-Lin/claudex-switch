# 年度报告推广验收

截至 2026-12-23，npm 尚未首发是用户有意安排。活动页提供 GitHub 下载后运行的入口，发布 npm 后原命令继续可用。二维码指向活动页，名片页脚显示项目地址。

推荐优先考虑峰值并发相对平时的反差，同时将设备、项目数和增长倍数按对数计分，避免大数字长期占满推荐。仍由本人选卡，不自动对外发送。

公开统计用 scripts/promo-metrics.sh 采集 GitHub 访问、引用来源、Release 下载和 npm 下载。npm 返回 404 时标记 not_published，网络失败时标记 unavailable，均使用 null 下载量。下载不等同于安装或生成成功。

活动页本浏览器记录 landingView、cardView、directCopy、commandCopy、agentCopy、makeMine、productClick，只记录计数并支持导出。计数保存在 localStorage，不上传，无法据此推算全站转化率。若要衡量全站点击及成功生成、安装，仍需另行确定收集方式和告知内容。

本次真实数据包含 MacBook Air 导出、Mac mini 同版导出和 MacBook Pro 现采数据。Air 来源为 Mac mini 的 ~/.local/share/claudex-switch/wrapped-2026/macbook-air.wrapped。Air 为下午保存的快照，不包含之后新增的 Air 记录。Claude Code 缺失用量按 v1.46.0 规则估算并计入总量。

本次验收包括 56 项 Wrapped／分享／版本测试、TypeScript 检查、文档检查，以及 Node 独立包生成 HTML、PNG、多设备去重和 SSH 管道入口。Chrome 渲染临时配置已在 macOS 使用 mock keychain，避免访问系统钥匙串。完整全项目回归中途停止，因此不宣称全项目测试通过。

用户确认「先保留无上传方案，发布后再决定」，全站统计不属于本轮待完成项。
