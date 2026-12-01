# 12 月 2 日维护规则验收回执

七批维护文档最终在本地 `main` 的 `b94e304190ff4cd58b2dbe8fa9e2eb0c0f99d0b6` 收口。各批提交的文件并集为 52 个路径，包含 Markdown、双语配对记录和文档预算清单。七批之间还有其他任务的提交。[独立读者走查与已知缺口](maintenance-review-20261202.zh.md)

## 七次快进合入

| 日志前缀 | 合入前的本地 `main` | 受验提交 | 该批内容 |
| --- | --- | --- | --- |
| `01` | `74b1401c` | `ab0b0e87` | 输入确认、手动落位和标题读回 |
| `02` | `ab0b0e87` | `6282bb04` | 归档和历史数据迁移的记录归属 |
| `03` | `5ab70de3` | `3c924571` | 安装恢复和平台验证范围 |
| `04` | `3c924571` | `952a6c10` | 先前架构审查回执和干净构建对照 |
| `05` | `088bb0dd` | `f13de4a7` | 公开客户端到桌面窗口的请求归属 |
| `06` | `f13de4a7` | `1f237555` | 界面回执有效期和原生焦点 |
| `07` | `c7c8ccdd` | `b94e3041` | 清单验证边界和最终导航走查 |

每批的 `NN-doc-sync.log` 记录暂存树通过六项检查，`NN-commit.log` 记录对应提交，`NN-merge.log` 显示该行的起止提交和 `Fast-forward`。逐批执行的 `land.sh` 先核对暂存路径并运行 `git diff --cached --check`，随后在临时克隆执行 `npm --prefix "$tmp/.agents/doc-sync" run doc-sync`。脚本用 `agent-git commit` 提交，核对提交树和父提交后，在主工作树执行 `git merge --ff-only "$sha"`。复查任一批次的祖先关系可运行 `git merge-base --is-ancestor <受验提交> main`。

## 原始证据

原始文件位于该次独立工作树的 `state/acceptance/maintenance-review/`。归档副本包含全部 26 个原文件，逐个条目与原件字节一致，ZIP 的 CRC 检查通过。本机可打开[机器回执](</home/herman/Documents/Codex/2026-12-02/maintenance-review/b94e3041/verification.json> "sha256=3feee979fb536895b0c5c1dd00637feab5230ef4e1bb69790f8f3599d5a784cc")和[原始日志包](</home/herman/Documents/Codex/2026-12-02/maintenance-review/b94e3041/historical-logs.zip> "sha256=a6ef5cff241738835410209f82006ed2b60a720b022eaef21b35c82fb3795ee7")。独立克隆可从上表、Git 对象和文内命令核对提交；日志包保存在仓库外。

| 历史检查 | 原始结果和覆盖范围 |
| --- | --- |
| `npm --prefix .agents/doc-sync run doc-sync` | `close-preflight.log` 为合入前检查。`final-doc-sync.log` 为最终提交检查，57 份文档的链接、27 份预算文档、1 份 Agent Note 和 15 对译文均通过，冻结资料计数为 0。 |
| `.agents/doc-sync/node_modules/.bin/tsx --test --test-name-pattern='a successful rename reply keeps the title pending until native readback confirms it' src/extensions/title-sync.test.ts` | `title-readback.tap` 记录 1 项通过。该次运行在第七笔文档提交之前，确认宿主答复成功后仍须读回新标题。 |
| 只读插件回读 | `verification.json` 的 `pluginReadback` 记录完整读取[先前架构回执索引](architecture-receipt-20261202.zh.md)，并保存该文件的 SHA-256，可用 `git show b94e3041:acceptance/architecture-receipt-20261202.zh.md \| sha256sum` 核对。 |

原回执没有在 `b94e3041` 运行全量产品回归、类型检查、lint 或正式发布门槛的记录。`previousCleanBuildCheck` 的 80 项自动检查通过、14 条需求待验、4 组安装待验及退出码 `2` 均来自较早的 `efa31fed`。[该提交的实物与正式门槛](architecture-receipt-20261202.zh.md)

## 最终提交的独立补验

后续在 `b94e3041` 的临时克隆中从空 `dist` 构建，复用本机已安装的依赖。类型检查、doc-sync 和具名标题回归通过。lint 通过，报告 71 条警告、1 条提示。`npm test` 共 218 项，215 项通过、3 项按平台跳过。冻结模型 11 项、浏览器与公共操作 26 项、排序 1 项、原生挂载夹具、候选映射检查和发布门槛自身的 23 项单测均通过。[补验命令、结果和日志校验值](</home/herman/Documents/Codex/2026-12-02/maintenance-review/b94e3041/supplement/verification.json>)

基于该次构建保存了 [Linux 和 macOS 两份归档](</home/herman/Documents/Codex/2026-12-02/maintenance-review/b94e3041/supplement/archives>)。两包校验和通过。正式门槛退出 `2`，80 项自动检查通过，31 条需求中 17 条通过、14 条待验，4 组安装均待现场凭证。该提交尚未满足发布条件。[精确提交的门槛回执](</home/herman/Documents/Codex/2026-12-02/maintenance-review/b94e3041/supplement/release-gate.json>)
