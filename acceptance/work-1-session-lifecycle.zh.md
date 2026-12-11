# 工作 1 会话生命周期验收

**截至 2026 年 12 月 12 日，Codex 本机生命周期的实现与自动化回归已收口，工作 1 仍为部分完成。候选 `0.7.51` 的代码基线为 `e66ad537`，产品契约提交为 `247677fd`，验收上下文提交为 `d067ff18`。Desktop `26.1201.41126` 已在用户与网络命名空间中完成停止、等待、重启和账本读回实测。异常失败场景暴露出原生 `systemError` 已有失败终态却仍不可搁置和归档，故尚未达到正式完成条件。**

任务依据为[工作 1](https://app.notion.com/p/431af2b8b4e081d282cad92dc32ce4dd)、[产品原则](../docs/product-principles.zh.md)、[会话生命周期架构验收](session-architecture-20261210.zh.md)和[验收入口](README.md)。本轮基于 `/home/herman/Projects/codex-enhance-demo` 的 `main` 工作树，代码基线为 `e66ad537`，Enhancer 版本为 `0.7.51`，Desktop 构建为 `26.1201.41126`。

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

- `src/extensions/activity.ts` 现在允许已确认的 `completed`、`failed` 和 `interrupted` 终态在缺少 `completedAt` 时形成阶段。`completed` 形成待审阅阶段，`failed` 和 `interrupted` 形成已阻塞阶段。
- `src/extensions/lifecycle.ts` 使用 `Phase.terminal` 判断搁置资格。终态已阻塞可以搁置，等待中的已阻塞不能搁置。生命周期状态在终态执行事实存在时才接受人工搁置决定，执行事实保留在 `record.execution` 中。
- `src/extensions/service.ts` 不再把无归因本身当作事实不确定。`phaseUncertain` 仍会触发恢复。归档资格和搁置资格沿用当前执行阶段及终态标记，界面、公开入口与宿主账本提交共用该边界。
- `src/extensions/session-authority/task-store.ts` 继续拒绝直接写入生命周期字段。正式观察和人工意图仍通过 `decideHostWrite` 后进入宿主账本版本校验、归属校验和读回确认。
- `acceptance/live/sidebar/native-sidebar-lifecycle.mjs` 与 `acceptance/live/sidebar/native-sidebar.mjs` 已更新为检查失败和无归因中断的搁置、归档资格，以及停止后进入已阻塞的预期。

## 自动化检查

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `npm test` | 通过 616 项，跳过 3 项，失败 0 项 | `/tmp/work1-completedAt-fix-test.log` |
| `npm run typecheck` | 通过 | `/tmp/work1-completedAt-fix-typecheck.log` |
| `npm run lint` | 通过，保留仓库既有复杂度警告 | `/tmp/work1-completedAt-fix-lint.log` |
| `node --check` 原生验收脚本 | 通过 | `acceptance/live/sidebar/native-sidebar*.mjs` |
| 冻结模型对照 | 不适用。主线已退役独立冻结模型验证体系 | 主线退役提交 `f38c3e73`、`d4914cf4`、`26593506` |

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

本轮通过 `unshare -Urn` 建立用户与网络命名空间，仅启用回环接口，并用临时 Desktop 副本、Xvfb、App Server、CDP 和回环模型运行现有脚本。Electron 在该命名空间内需要临时 `--no-sandbox` 启动参数。该参数只用于验收环境，没有写入产品脚本。正式运行参数为 `bash /tmp/run-native-sidebar-userns.sh 26.1201.41126 0 1 1`，冷启动参数为同一脚本并设置 `COLD_RESTART_LIVE=1`。原始日志保存在 `/tmp/work1-live-0.7.51-userns-lifecycle.log`、`/tmp/work1-live-0.7.51-userns-failure-observed.log`、`/tmp/work1-live-0.7.51-userns-cold-restart-3.log`，运行时日志在 `/tmp/test-home/runtime/logs/runtime.jsonl` 和 `/tmp/test-home/runtime/logs/desktop.log`。

### 当前候选的原生停止与等待

`native-stop-without-attribution` 读回 `previousState: "in_progress"`、`state: "blocked"`、`deferred: "deferred"`、`archived: "archived"`。同一场景实际经过原生 Stop、`thread/interrupt` 成功、侧栏状态读回、账本搁置和归档，说明缺少发起者归因时仍能确认终止并正常管理。

审批等待场景的同一轮次读回为 `in_progress` 版本 3、`blocked` 版本 4、`in_progress` 版本 5、`blocked` 版本 6、`in_progress` 版本 7、`review` 版本 8，重载后仍为 `review` 版本 8。输入等待场景读回为 `in_progress` 版本 1、`blocked` 版本 2、`in_progress` 版本 3、`blocked` 版本 4、`in_progress` 版本 5、`review` 版本 6，重载后仍为 `review` 版本 6。两个等待阶段的 `blocked` 卡片均拒绝搁置和归档，版本单调递增且每次读回保持同一 `turnId`。这些读回来自 `native-lifecycle-phase`、`native-lifecycle-waits` 和 `native-lifecycle-reload` 标记。

### 异常失败的可复现边界

回环模型返回 HTTP 500 后，原生读回为 `state: "blocked"`、原因「执行遇到系统异常，需要处理后继续。」、`turnStatus: "failed"`、有效 `turnCompletedAt`，但 `canDefer: false`、`canArchive: false`。原始标记为 `native-lifecycle-failure-unconfirmed`，会话 ID 为 `01a2664c-6e6f-7963-9edf-ad5f949cdefd`，轮次 ID 为 `01a2664c-6f6b-7683-b7ef-4b08b637b196`。此时原生没有活动轮次，补发 `turn/interrupt` 返回 `no active turn to interrupt`，`thread/resume` 也没有把 `systemError` 转为可管理终态。该反例说明“失败轮次已经结束”与“宿主确认可搁置”之间仍缺少一条可执行的确认路径，故异常失败条件现场未通过。

### 原生等待期间的进程重启

当前候选的完整冷启动复验如下。

`native-cold-restart.mjs` 在同一 Desktop 构建和候选运行时下完成了完整退出与重启。读回标记包括 `cold-restart-old-processes-stopped`、`cold-restart-peer-changes`、`cold-restart-new-app-server`、`cold-restart-first-snapshot` 和 `cold-restart-recovered`。重启后的首次快照显示旧搁置会话仍保留 `lastState: "deferred"`，外部归档会话不再出现在活动列表。离线期间生成的新轮次接管为 `review` 版本 3，未变化的搁置保持版本 2，归档会话可通过归档读回和恢复继续管理。该场景证明完整退出 Desktop 与 App Server 后能核对中断事实、恢复管理资格，并保留人工决定。

本轮仍保留此前 `0.7.49` 首屏停在个性化引导的历史失败日志 `/tmp/work1-live-yemWTg`，它不再代表当前候选。当前候选的现场运行已经进入真实原生 shell 和生命周期分支。隔离环境仍有 DBus、FUSE 和登录观察告警，未影响本轮本机 fixture、App Server、原生 CDP 和看板读回。

## 验收结论

### 已通过

- 自动化验证了缺少 `completedAt` 且无中断归因时，只要轮次身份、顺序和当前读回可靠，即进入已阻塞。
- 自动化夹具验证异常失败和原因未知的终止型阻塞均能搁置和归档。当前候选的真实 Desktop 反例显示 `systemError + failed` 尚未达到这条资格边界。
- 执行中、等待批准和等待输入时，搁置和归档均被拒绝。
- 搁置后重复读取同一终态不撤销人工决定，也不推进无意义版本。新执行轮次可以重新接管，迟到的旧阶段不能覆盖新事实。
- 账本身份、记录版本、连接代次和统一 `decideHostWrite` 持久化边界保持有效。
- 既有等待期间退出、窗口重载和完整进程重启证据仍与当前实现的恢复分支一致。

### 未通过或待补证

- 冻结模型验证体系已由最新 `main` 退役。本报告保留旧候选的 239／275 条边不匹配作为历史记录，不再把它作为当前发布门槛。
- 当前候选的真实 Desktop 已取得原生停止、无归因 `interrupted + idle`、等待拒绝和完整冷启动回执。异常失败场景读到 `turnStatus: failed` 与有效 `turnCompletedAt`，但 `canDefer=false`、`canArchive=false`，这是影响工作 1 的实现或协议确认缺陷。
- 原生 Stop 的现场回执确认了无归因中断进入已阻塞。带有可靠用户发起者归因并进入待审阅的现场样本仍未覆盖。

### 不在本轮覆盖

- Chat、Work 的真实账号现场写入与归因验收。
- SSH、Remote Control 的跨路由权威归属与条件提交。
- 旧冻结模型退役已由并行主线提交处理，本轮不重复建设参考模型。

## 本轮最终验收矩阵

| 验收条件 | 实际观察 | 源码、测试和原始证据 | 状态 | 是否影响工作 1 |
| --- | --- | --- | --- | --- |
| 原生点击停止后确认轮次终止。缺少发起者归因时进入已阻塞 | 当前候选真实 Desktop 读到 `in_progress` 后经原生 Stop 和成功 `thread/interrupt` 进入 `blocked`，随后搁置并归档成功 | `acceptance/live/sidebar/native-sidebar.mjs`、`/tmp/work1-live-0.7.51-userns-lifecycle.log` 的 `native-stop-without-attribution`；`src/extensions/activity.ts:61-69`、`src/extensions/discovery.test.ts:1236-1284` | 通过 | 否 |
| 终止型阻塞可搁置、归档 | 无归因中断的真实 Desktop 场景已读到 `deferred` 和 `archived`。异常失败的自动化夹具通过，但真实 `systemError + failed` 仍不可搁置和归档 | `native-stop-without-attribution` 同上；`src/extensions/discovery.test.ts:1286-1338`、`acceptance/live/sidebar/native-sidebar-lifecycle.mjs:265-300`；`native-lifecycle-failure-unconfirmed` | 部分通过 | 是 |
| 模型请求异常失败且确认终止后可搁置、归档 | 回环模型 HTTP 500 后读到 `blocked`、`turnStatus: failed`、有效 `turnCompletedAt`，但 `canDefer=false`、`canArchive=false`。`turn/interrupt` 返回 `no active turn to interrupt`，`thread/resume` 后仍未获得管理资格 | `/tmp/work1-live-0.7.51-userns-failure-observed.log` 的 `native-lifecycle-failure-unconfirmed`；`src/extensions/service.ts:324-336, 496-500` | 未通过 | 是 |
| 等待批准或等待输入期间搁置和归档被拒绝 | 当前候选真实 Desktop 的审批和输入等待读回均为 `blocked`，两项资格均为 `false`，继续执行后恢复为 `review` | `/tmp/work1-live-0.7.51-userns-lifecycle.log` 的 `native-lifecycle-waits`、`native-lifecycle-reload`；`src/extensions/discovery.test.ts:1341-1373` | 通过 | 否 |
| 等待期间完整退出 Desktop 和 App Server，重启后核对中断事实并恢复管理资格 | 当前候选完整退出和重启后读到旧搁置 `lastState: deferred`，离线新轮次接管为 `review` 版本 3，未变化搁置保持版本 2，外部归档不重新出现在活动列表 | `/tmp/work1-live-0.7.51-userns-cold-restart-3.log` 的 `cold-restart-old-processes-stopped`、`cold-restart-new-app-server`、`cold-restart-first-snapshot`、`cold-restart-recovered`；`acceptance/live/sidebar/native-cold-restart.mjs` | 通过 | 否 |
| 终止型阻塞搁置后重复观察和重启不撤销人工决定，新轮次可接管 | 当前候选停止场景搁置后归档，审批和输入场景在同一轮次保持版本和 `turnId` 单调，新轮次重新进入 `in_progress`。冷启动场景保留旧搁置并由新轮次接管 | `/tmp/work1-live-0.7.51-userns-lifecycle.log`、`/tmp/work1-live-0.7.51-userns-cold-restart-3.log`；`src/extensions/discovery.test.ts:1236-1284、1401-1457、1687-1736` | 通过 | 否 |
| 正常结束进入待审阅 | 当前候选审批和输入等待完成后均读回 `review`。缺少 `completedAt` 的原生样本仍未取得，但代码和服务回归已覆盖 | `/tmp/work1-live-0.7.51-userns-lifecycle.log` 的 `native-lifecycle-reload`；`src/extensions/activity.ts:77-97`、`src/extensions/activity.test.ts:55-68`、`src/extensions/discovery.test.ts:1341-1388` | 通过，原生无时间戳未覆盖 | 否 |

## 产品契约一致性核查

- 待处理的持久状态和用户意图已有可靠实现。`src/extensions/placement.ts:3-13` 定义 `deferred`，`src/extensions/session-intent.ts:3-18` 只接受 `defer`、`resume-automatic` 和 `save-note`，`src/extensions/lifecycle.ts:41-107` 仅在终止事实存在时产生人工搁置。`discovery.test.ts:1290-1338`、`1401-1457` 和 `1687-1736` 覆盖终态搁置、迟到事件和新轮次接管。中英文产品原则已补充待处理是第四种生命周期状态，并且只能由有效用户搁置意图产生。
- 打开、阅读和关闭不直接写生命周期。`src/runtime/board/task-sidebar.ts:73-85` 将 `open` 与 `/api/state` 分开，`src/ui/controller.ts:215-237` 只发送导航请求，`src/extensions/service.ts:3401-3404` 的 `/api/archive-read` 只读归档内容。代码边界和服务回归均已覆盖版本、执行事实和人工决定保持不变。中英文产品原则已补充该不变量。
- 主动恢复自动管理会立即核对最新执行事实。`src/extensions/service.ts:2249-2265` 在 `resume-automatic` 前调用 `inspectLifecycle`，该函数先读线程、轮次顺序并再次读线程，随后才构造写入。`src/extensions/discovery.test.ts:1537-1591` 覆盖扫描等待、连接代次失效、无新事实保持待处理和新轮次重新接管。中英文产品原则已补回该语义。

## `completedAt` 终态核查与修正

`src/extensions/desktop/connection.ts:76-82` 将 `Turn.completedAt` 定义为可选的 `number | null`。这表示原生读回模型允许终态缺少时间戳，当前执行器没有取得一条可独立核对的真实 `completed` 无时间戳回执。此前的直接反例为：

```ts
runtimePhase(
    { type: "idle" },
    { id: "completed-without-time", status: "completed", startedAt: 1001, items: [] },
) === null;
```

该反例在修复前的 `dist` 上输出 `null`。`dea5464d` 移除了 `runtimePhase` 对 `completedAt` 的硬拒绝。现在缺少、零值、`NaN` 和无穷大的 `completedAt` 都仍形成 `terminal=true` 的 `review` 阶段，阶段时间在不可用时保留为 `null`。新增服务回归还确认该会话可以搁置并归档。

当前实现、产品原则和验收报告已在 `completedAt` 规则上对齐。真实 Desktop 仍未取得无时间戳的 `completed` 现场样本，原生协议层的实际回读仍待现场补证。

## 验收结论

当前状态为**部分完成**。代码和自动化回归已覆盖终止型阻塞、正常完成、等待拒绝、人工搁置、重复观察、新轮次接管以及打开阅读关闭的生命周期保持。当前代码提交 `e66ad537`、Enhancer `0.7.51`、Desktop `26.1201.41126` 的自动检查为 `npm test` 616 通过、3 跳过、0 失败，`npm run typecheck` 和 `npm run build` 通过，`npm run lint` 退出码 0 并保留仓库既有 259 条复杂度警告，侧栏脚本 `node --check` 通过。

当前候选的原生停止、等待拒绝和完整进程重启已经取得回执。剩余阻塞是异常失败的终止确认路径。当前原生 `systemError` 对已失败且有 `completedAt` 的轮次仍不给予搁置和归档资格，且没有可用的原生终止确认请求。需要先明确协议或实现如何把这类失败读回提升为可管理终态，再补一条真实 Desktop 的搁置与归档回执，工作 1 才能标记为已完成。
