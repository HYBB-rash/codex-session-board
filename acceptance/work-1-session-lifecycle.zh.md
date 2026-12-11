# 工作 1 会话生命周期验收

**截至 2026 年 12 月 11 日，Codex 本机生命周期的实现与自动化回归已收口，但工作 1 仍为部分完成。候选 `0.7.49` 的代码提交为 `ae35455e` 和 `15509858`，主线收口提交为 `e04edf40`。本轮重新尝试真实 Desktop 仍未进入生命周期操作，且发现 `completed` 缺少 `completedAt` 时的实现与产品契约不一致。**

任务依据为[工作 1](https://app.notion.com/p/431af2b8b4e081d282cad92dc32ce4dd)、[产品原则](../docs/product-principles.zh.md)、[会话生命周期架构验收](session-architecture-20261210.zh.md)和[验收入口](README.md)。本轮基于 `/home/herman/Projects/codex-enhance-demo` 的 `main` 工作树，实际基线为 `e04edf4010a3d65122481d901fb4e4705b0ccb96`。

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

- `src/extensions/activity.ts` 当前允许缺少 `completedAt` 的 `failed` 和 `interrupted` 终态形成阶段，但仍拒绝缺少有效 `completedAt` 的 `completed`。该限制与本报告下文的契约核查冲突，暂不能视为已收口。
- `src/extensions/lifecycle.ts` 使用 `Phase.terminal` 判断搁置资格。终态已阻塞可以搁置，等待中的已阻塞不能搁置。生命周期状态在终态执行事实存在时才接受人工搁置决定，执行事实保留在 `record.execution` 中。
- `src/extensions/service.ts` 不再把无归因本身当作事实不确定。`phaseUncertain` 仍会触发恢复。归档资格和搁置资格沿用当前执行阶段及终态标记，界面、公开入口与宿主账本提交共用该边界。
- `src/extensions/session-authority/task-store.ts` 继续拒绝直接写入生命周期字段。正式观察和人工意图仍通过 `decideHostWrite` 后进入宿主账本版本校验、归属校验和读回确认。
- `acceptance/live/sidebar/native-sidebar-lifecycle.mjs` 与 `acceptance/live/sidebar/native-sidebar.mjs` 已更新为检查失败和无归因中断的搁置、归档资格，以及停止后进入已阻塞的预期。

## 自动化检查

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `npm test` | 通过 615 项，跳过 3 项，失败 0 项 | `/tmp/work1-final-test.log` |
| `npm run typecheck` | 通过 | `/tmp/work1-typecheck-final.log` |
| `npm run lint` | 通过，保留仓库既有复杂度警告 | `/tmp/work1-lint-final.log` |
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

已有的等待、窗口重载和完整进程重启证据仍可供本轮复用。`/tmp/enhancer-cold-restart.FC0mdh/` 记录了 Desktop `26.1201.41126` 在等待批准和等待输入期间退出后，原轮次读为 `interrupted`，增强层保留上次已阻塞记录，并在新轮次完成后恢复管理资格。该证据来自此前 `0.7.4` 候选，证明重启恢复时序，不能作为 `0.7.49` 本轮终态资格的现场回执。

本轮先按原脚本检查网络隔离，`unshare -n true` 返回 `Operation not permitted`，因此无法创建脚本要求的仅回环网络命名空间。随后在临时隔离目录 `/tmp/work1-live-yemWTg` 中去掉仅用于环境门禁的 loopback 断言，保留真实 Desktop 副本、App Server、Xvfb、原生 CDP 和回环模型。副本启动回执确认 `action: unchanged`、Codex `26.1201.41126`、Enhancer `0.7.49`，并写入 `logs/runtime.jsonl`。Desktop 首屏停在个性化引导，`native-sidebar.mjs` 的 `shell` 等待超时。运行日志中的失败窗口为 `{"url":"/index.html","text":"嗨！…选择您的工作类型…"}`，运行时日志随后重复记录 `Codex desktop application context is unavailable`，最终没有生成 `native-stop-without-attribution`、`native-lifecycle-failure` 或其他生命周期回执。原始证据为 `/tmp/work1-live-yemWTg/run-verified.log`、`/tmp/work1-live-yemWTg/home/runtime/logs/runtime.jsonl` 和 `/tmp/work1-live-yemWTg/home/runtime/logs/desktop.log`。

该失败已区分为两个独立环境条件。当前执行器不能创建真实网络命名空间。复制的 Desktop 虽然加载了 Enhancer 并监听看板端口，但没有可用的官方 AppScope，App Server 还记录了 `Sign in to ChatGPT to start a durable thread`。完成现场验收需要一台能创建仅回环网络命名空间的 Linux 来宾，使用同一 Desktop 构建和候选运行时，并提供可启动本机 App Server 的已初始化隔离 Desktop 资料。登录或初始化完成后，`native-composer-cdp.mjs` 的 `seedIdentity` 才能在原生 shell 取得 AppScope。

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

- 冻结模型验证体系已由最新 `main` 退役。本报告保留旧候选的 239／275 条边不匹配作为历史记录，不再把它作为当前发布门槛。
- 当前候选尚未取得真实 Desktop 对原生停止、无归因 `interrupted + idle`、搁置后归档以及异常失败归档的隔离回执。
- 能可靠确认用户主动停止并进入待审阅的原生发起者归因仍未在增强层获得现场证据。

### 不在本轮覆盖

- Chat、Work 的真实账号现场写入与归因验收。
- SSH、Remote Control 的跨路由权威归属与条件提交。
- 旧冻结模型退役已由并行主线提交处理，本轮不重复建设参考模型。

## 本轮最终验收矩阵

| 验收条件 | 实际观察 | 源码、测试和原始证据 | 状态 | 是否影响工作 1 |
| --- | --- | --- | --- | --- |
| 原生点击停止后确认轮次终止。缺少发起者归因时进入已阻塞 | 自动化夹具确认 `idle + interrupted` 且 `error` 无 `codexErrorInfo` 时进入 `blocked`，并允许后续人工操作。真实 Desktop 未进入原生停止操作 | `src/extensions/activity.ts:61-69`、`src/extensions/discovery.test.ts:1236-1284`。原生补证未生成 | 部分通过 | 是 |
| 终止型阻塞可搁置、归档 | `failed` 和无归因 `interrupted` 均在夹具中读到 `canDefer=true`、`canArchive=true`，搁置后归档写入成功。真实 Desktop 未执行 | `src/extensions/discovery.test.ts:1286-1338`、`acceptance/live/sidebar/native-sidebar-lifecycle.mjs:265-300` | 自动化通过，现场未覆盖 | 是 |
| 模型请求异常失败且确认终止后可搁置、归档 | 回环模型失败夹具已实现完整操作顺序。当前现场停在 native shell，未发出模型请求 | `acceptance/live/sidebar/native-sidebar-lifecycle.mjs:265-300`。`run-verified.log` | 自动化通过，现场未覆盖 | 是 |
| 等待批准或等待输入期间搁置和归档被拒绝 | 两种 `activeFlags` 均读到 `blocked`，且两项资格为 `false`，写入被拒绝 | `src/extensions/discovery.test.ts:1341-1373`、`native-sidebar-lifecycle.mjs:183-227` | 自动化通过，现场未覆盖 | 是 |
| 等待期间完整退出 Desktop 和 App Server，重启后核对中断事实并恢复管理资格 | 历史 `0.7.4` 证据记载等待批准和输入时退出后读为 `interrupted`，新轮次完成后恢复。该目录 `/tmp/enhancer-cold-restart.FC0mdh/` 当前为空，无法重新读取原始账本。`0.7.49` 未取得新回执 | `acceptance/session-architecture-20261210.zh.md:257-267`、`native-cold-restart.mjs`。本轮无新日志 | 历史通过，当前候选未覆盖 | 是 |
| 终止型阻塞搁置后重复观察和重启不撤销人工决定，新轮次可接管 | 自动化确认重复终态不推进版本，旧阶段不覆盖人工搁置，新轮次进入 `in_progress` | `src/extensions/discovery.test.ts:1236-1284、1401-1457、1687-1736` | 自动化通过，现场未覆盖 | 是 |
| 正常结束进入待审阅 | 有 `completedAt` 的 `completed` 进入 `review`。缺失时间戳时当前代码返回 `null`，见下节 | `src/extensions/activity.ts:77-98`、`src/extensions/activity.test.ts:55-64` | 未通过契约核查 | 是 |

## 产品契约一致性核查

- 待处理的持久状态和用户意图已有可靠实现。`src/extensions/placement.ts:3-13` 定义 `deferred`，`src/extensions/session-intent.ts:3-18` 只接受 `defer`、`resume-automatic` 和 `save-note`，`src/extensions/lifecycle.ts:41-107` 仅在终止事实存在时产生人工搁置。`discovery.test.ts:1290-1338`、`1401-1457` 和 `1687-1736` 覆盖终态搁置、迟到事件和新轮次接管。产品原则表格没有明确把待处理称为第四种生命周期状态，也没有明确写出它必须来自有效用户搁置意图。建议在单一生命周期状态章节补充这两句。
- 打开、阅读和关闭不直接写生命周期。`src/runtime/board/task-sidebar.ts:73-85` 将 `open` 与 `/api/state` 分开，`src/ui/controller.ts:215-237` 只发送导航请求，`src/extensions/service.ts:3401-3404` 的 `/api/archive-read` 只读归档内容。现有代码边界可靠，但没有一条专门的回归把打开、阅读、关闭前后的 `version`、`execution` 和 `decision` 做等值断言。产品原则应补充该不变量，并新增一条服务回归。
- 主动恢复自动管理会立即核对最新执行事实。`src/extensions/service.ts:2249-2265` 在 `resume-automatic` 前调用 `inspectLifecycle`，该函数先读线程、轮次顺序并再次读线程，随后才构造写入。`src/extensions/discovery.test.ts:1537-1591` 覆盖扫描等待、连接代次失效、无新事实保持待处理和新轮次重新接管。该语义虽未在精简后的产品原则中明写，但代码和回归已完整表达，建议补回原则文本。

## `completedAt` 终态限制核查

`src/extensions/desktop/connection.ts:76-82` 将 `Turn.completedAt` 定义为可选的 `number | null`。这表示原生读回模型允许终态缺少时间戳，当前执行器没有取得一条可独立核对的真实 `completed` 无时间戳回执。直接反例为：

```ts
runtimePhase(
    { type: "idle" },
    { id: "completed-without-time", status: "completed", startedAt: 1001, items: [] },
) === null;
```

该反例在当前 `dist` 上实际输出 `null`。限制来自 `src/extensions/activity.ts:80`，回归 `src/extensions/activity.test.ts:55-64` 还把缺少、零值、`NaN` 和无穷大的 `completedAt` 都断言为无阶段。它保护了旧的“完成必须有时间”假设，却没有被当前产品原则支持，也与本报告第 23 行关于 `completed`、`failed` 和 `interrupted` 均可缺少 `completedAt` 的描述冲突。

依据当前产品语义，轮次身份、原生顺序和读回能够确认 `completed` 时，应形成 `terminal=true` 的 `review` 阶段。缺少时间时可使用 `startedAt` 作为阶段时间，或保留 `at=null`，但不应进入恢复区。正常结束应进入待审阅，原因未知且已确认终止的 `interrupted` 应进入已阻塞。建议移除 `runtimePhase` 对 `completedAt` 的硬拒绝，并把回归改为缺少时间仍返回 `review`，再补一条服务级搁置和归档资格回归。当前实现、产品原则和验收报告在这一点上不一致，因此不能按已完成判定。

## 验收结论

当前状态为**部分完成**。代码和自动化回归已覆盖终止型阻塞、等待拒绝、人工搁置、重复观察和新轮次接管。当前主线 `e04edf4010a3d65122481d901fb4e4705b0ccb96`、Enhancer `0.7.49`、Desktop `26.1201.41126` 的自动检查为 `npm test` 615 通过、3 跳过、0 失败，`npm run typecheck` 通过，`npm run lint` 退出码 0 并保留仓库既有 258 条复杂度警告，侧栏脚本 `node --check` 通过。

现场证据仍缺少原生停止、原生失败归档和 `0.7.49` 完整进程重启三组回执。另有 `completedAt` 限制与产品契约冲突，以及产品原则对待处理、打开阅读关闭不变和恢复前即时核对的文字缺口。以上问题均影响工作 1 的正式完成条件。补齐可用 AppScope 的隔离 Desktop、重新取得同一候选的原生回执，并修正或正式豁免 `completedAt` 限制后，才能标记为已完成。
