# 工作 1 会话生命周期验收

**截至 2026 年 12 月 11 日，Codex 本机生命周期的实现与自动化回归已收口。候选 `0.7.48` 的代码提交为 `ae35455e`，文档与验收记录仍需随本报告单独提交。真实 Desktop 的本轮中断、失败和完整重启复验尚未在当前执行环境取得新回执，因此工作 1 暂不标记为已完成。**

任务依据为[工作 1](https://app.notion.com/p/431af2b8b4e081d282cad92dc32ce4dd)、[产品原则](../docs/product-principles.zh.md)、[会话生命周期架构验收](session-architecture-20261210.zh.md)和[验收入口](README.md)。本轮 worktree 为 `/home/herman/.codex/worktrees/work-1-lifecycle-closeout/codex-enhance-demo`，分支为 `codex/work-1-lifecycle-closeout`。

## 最新转换与资格规则

| 执行事实 | 生命周期状态 | 允许搁置 | 允许归档 |
| --- | --- | --- | --- |
| 正在执行 | 进行中 | 否 | 否 |
| 等待批准或输入 | 已阻塞 | 否 | 否 |
| 异常失败且确认终止 | 已阻塞 | 是 | 是 |
| 原因未知但确认中断终止 | 已阻塞 | 是 | 是 |
| 正常结束 | 待审阅 | 是 | 是 |
| 确认用户主动停止 | 待审阅 | 是 | 是 |
| 无法可靠核实执行事实 | 恢复区 | 否 | 否 |

终止事实和中断归因分开核对。当前轮次身份、原生顺序和当前读回能够确认终止时，缺少 `completedAt` 或发起者归因仍进入已阻塞。恢复区只处理当前执行事实本身无法可靠核实的情况。搁置保留原始执行事实，重复或迟到的同一终态观察不撤销人工决定，新轮次确认后重新接管。

## 实现与正式写入边界

- `src/extensions/activity.ts` 允许已确认的 `completed`、`failed` 和 `interrupted` 终态在缺少 `completedAt` 时形成阶段。阶段身份仍由轮次 ID、原生顺序和当前两次读回核对。
- `src/extensions/lifecycle.ts` 使用 `Phase.terminal` 判断搁置资格。终态已阻塞可以搁置，等待中的已阻塞不能搁置。生命周期状态在终态执行事实存在时才接受人工搁置决定，执行事实保留在 `record.execution` 中。
- `src/extensions/service.ts` 不再把无归因本身当作事实不确定。`phaseUncertain` 仍会触发恢复。归档资格和搁置资格沿用当前执行阶段及终态标记，界面、公开入口与宿主账本提交共用该边界。
- `src/extensions/session-authority/task-store.ts` 继续拒绝直接写入生命周期字段。正式观察和人工意图仍通过 `decideHostWrite` 后进入宿主账本版本校验、归属校验和读回确认。
- `acceptance/live/sidebar/native-sidebar-lifecycle.mjs` 与 `acceptance/live/sidebar/native-sidebar.mjs` 已更新为检查失败和无归因中断的搁置、归档资格，以及停止后进入已阻塞的预期。

## 自动化检查

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `npm test` | 通过 612 项，跳过 3 项，失败 0 项 | `/tmp/work1-session-lifecycle-test.log` |
| `npm run typecheck` | 通过 | `/tmp/work1-typecheck.log` |
| `npm run lint` | 通过，保留仓库既有复杂度警告 | `/tmp/work1-lint.log` |
| `node --check` 原生验收脚本 | 通过 | `acceptance/live/sidebar/native-sidebar*.mjs` |
| `python3 -B acceptance/verify-typescript.py --model-only` | 未通过，冻结四列模型仍有 239／275 条边不匹配 | `/tmp/work1-model.log` |

新增和保留的关键回归包括：

- `a confirmed interruption without an attributed cause becomes terminally blocked`
- `a terminal failure can be deferred and archived`
- `a terminal unattributed interruption can be deferred and archived`
- `waiting on waitingOnApproval rejects both lifecycle operations`
- `waiting on waitingOnUserInput rejects both lifecycle operations`
- `a late host phase cannot undo a manual deferral made on that turn`
- `a reopened host checks the native turn order and keeps repeated recovery idempotent`

这些回归覆盖原始执行事实保留、重复终态去重、人工搁置优先、新执行阶段接管、等待期间拒绝以及宿主账本正式写入边界。

## 隔离客户端证据

已有的等待、窗口重载和完整进程重启证据仍可供本轮复用。`/tmp/enhancer-cold-restart.FC0mdh/` 记录了 Desktop `26.1201.41126` 在等待批准和等待输入期间退出后，原轮次读为 `interrupted`，增强层保留上次已阻塞记录，并在新轮次完成后恢复管理资格。该证据来自此前 `0.7.4` 候选，证明重启恢复时序，不能作为 `0.7.48` 本轮终态资格的现场回执。

本轮尝试使用 Desktop `26.1201.41126`、独立 `/tmp/test-home`、Xvfb 和当前候选 `dist` 运行 `run-native-sidebar.sh`。执行环境不允许创建真实网络命名空间，且复制的 Desktop 无法提供 `Codex desktop application context`，脚本停在 `native shell`，没有生成可核对的 `native-stop-without-attribution` 或 `native-lifecycle-failure` 回执。该失败已保留在当前终端日志中，不能替代现场证据。

### 原生等待期间的进程重启

此前在隔离的 `26.1201.41126` 上分别触发命令审批和 Plan 输入，确认原生会话进入等待后关闭 Desktop，并确认两个 App Server 进程均退出。新进程的 `thread/turns/list` 找到同一轮次，状态为 `interrupted`，没有完成时间或错误。`thread/resume` 返回空闲会话，再读原轮次仍为 `interrupted`。该构建未延续停机前的等待请求。两个场景保留上次确认的「已阻塞」，看板进入恢复区并拒绝普通打开。通过原生接口开始不同轮次，读到实际完成后恢复为「待审阅」，普通打开成功。审批账本版本从 4 变为 5，输入从 2 变为 3。日志 `approval-retest.log`、`input-retest.log` 和复验夹具 `suite-waits/` 位于 `/tmp/enhancer-cold-restart.FC0mdh/`。

## 验收结论

### 已通过

- 自动化验证了缺少 `completedAt` 且无中断归因时，只要轮次身份、顺序和当前读回可靠，即进入已阻塞。
- 异常失败和原因未知的终止型阻塞均能搁置和归档，且归档请求继续经过原生读回和宿主资格核对。
- 执行中、等待批准和等待输入时，搁置和归档均被拒绝。
- 搁置后重复读取同一终态不撤销人工决定，也不推进无意义版本。新执行轮次可以重新接管，迟到的旧阶段不能覆盖新事实。
- 账本身份、记录版本、连接代次和统一 `decideHostWrite` 持久化边界保持有效。
- 既有等待期间退出、窗口重载和完整进程重启证据仍与当前实现的恢复分支一致。

### 未通过或待补证

- 当前冻结模型对照仍未通过，239／275 条四列边不匹配。冻结模型继续表达旧的直接列操作和旧的终态前提，本轮未修改冻结模型。
- 当前候选尚未取得真实 Desktop 对原生停止、无归因 `interrupted + idle`、搁置后归档以及异常失败归档的隔离回执。
- 能可靠确认用户主动停止并进入待审阅的原生发起者归因仍未在增强层获得现场证据。

### 不在本轮覆盖

- Chat、Work 的真实账号现场写入与归因验收。
- SSH、Remote Control 的跨路由权威归属与条件提交。
- 旧冻结模型退役。

在补齐当前候选的真实 Desktop 中断、失败和完整重启回执，并确认回执与 `0.7.48` 对应后，才能把工作 1 标记为已完成。
