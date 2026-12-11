# 工作 1 会话生命周期验收

本页是历史验收记录。文中保留当时的模型对照命令、结果和缺口，不参与当前发布判定。

工作 1 仍待整体验收。代码与本机 Codex 证据已合入 `main`。原生主动停止的归因、真实账号中的 Chat 与 Work 写入，以及本报告列出的恢复范围仍待验证。

任务依据为 [工作 1](https://app.notion.com/p/431af2b8b4e081d282cad92dc32ce4dd)、[基础能力收敛](https://app.notion.com/p/431af2b8b4e0819dbf73f205d95e4f5e)和[产品原则](../docs/product-principles.zh.md)。开发 worktree 从本机 `a7890745` 建立。该提交包含工作 0 分支的 `aaea22cd`，以 `git merge-base --is-ancestor` 核对。请求中的提交字段为 `aaea22cdddaf05b3834b7106c1b40ad678c27a40\`，保留原样。合入过程中保留了并行的路由归属、账本读回和独立重连验收变更。

## 转换表

| 当前状态 | 事实或意图 | 因果前提 | 结果 |
| --- | --- | --- | --- |
| 任意、尚未纳入 | 已开始执行或已恢复 | 当前归属内确认执行。不同轮须有原生顺序。同一轮须由当前读回确认 | 进行中 |
| 进行中或已阻塞 | 等待批准、等待输入 | 当前 Codex 状态和该轮执行一致。同一轮再次等待可在中间恢复得到确认后重新写入 | 已阻塞 |
| 任意、尚未纳入 | 明确异常失败 | 原生失败或系统异常可归属到当前轮。App 需要明确失败记录 | 已阻塞 |
| 任意、尚未纳入 | 正常结束 | 当前轮有明确终态，且与此前阶段一致 | 待审阅 |
| 进行中或已阻塞 | 用户主动停止 | 需确认用户发起、原生操作被接受及同轮确已停止 | 目标为待审阅。当前已测 Codex 构建无法在增强层建立完整归因链，实测进入恢复 |
| 历史首次纳入 | 没有可判定终态 | 原生目录确认历史会话及其管理范围 | 可显示待审阅，无完成写入 |
| 待审阅或可核实为空闲的历史会话 | 用户搁置 | 立即读回最新事实。当前无执行或未解决阻塞，表单版本仍有效 | 待处理，原因可选 |
| 进行中、等待批准或等待输入 | 搁置或归档 | 最新事实仍为执行或等待 | 拒绝，保留执行事实 |
| 已阻塞 | 提交批准、提交输入或保存备注 | 提交回执只说明接收操作 | 保留执行事实，等待原生状态确认恢复 |
| 待处理 | 与搁置依据一致的读回、迟到事件或分支关系不明 | 没有可证实的新阶段 | 保留待处理。事实无法核对时使用现有恢复机制 |
| 待处理 | 用户恢复自动管理 | 立即读回。成功时采用当前事实，核对失败时保留原确认 | 按事实归列或保留原状态 |
| 任意 | 迟到、重复、连接已退役或读回冲突 | 缺少可用顺序，或不属于当前绑定 | 无正式阶段写入。需要时进入恢复 |
| 任意 | 归档或取消归档 | 按最新可验证事实检查资格，使用原生归档操作并读回结果 | 变更独立归档维度。恢复后沿用可确认的生命周期，并继续核对当前事实 |

## 事件因果契约

- **Codex。** 目录、轮次和连接代次分别提供会话身份、原生轮次身份及读回资格。`thread/status/changed`、`turn/started` 和 `turn/completed` 等通知安排核对。正式观察以当前连接的 `thread/read` 和 `thread/turns/list` 为准。两次状态读回要一致。跨轮比较沿用原生倒序和游标，需要找到先前确认的轮次。无法在现有页数预算内找到时保留记录并进入恢复。
- **同轮重复阶段。** `Phase.key` 对同轮的相同状态和 flags 可以重复。相邻确认的同值去重。已核实的执行、等待、恢复、再次等待分别是不同的状态确认。原生通知中审批或交互请求可以携带各自的请求标识，提交或处理这些请求无法证明 Agent 已恢复。当前宿主决策使用原生阶段读回。
- **Chat 与 Work。** 工作区和会话 ID 确定安装内记录。当前消息分支给出提交确认的用户消息及可识别的终态消息。后续分支需要包含此前已确认的原生祖先。仅更换分支或重播同一用户消息无法证明较新执行。`Phase.key` 的消息标识保留在现有字段中，旧编码仍可读。旧人工落位缺少事实基线时保留原落位，由用户主动恢复自动管理触发核对。界面提示只唤起 App 读回。
- **时间。** Codex 的 `startedAt` 和 `completedAt` 记录宿主轮次时间。有效 `completedAt` 用于核实终态读回完整性。App 的消息时间用于回复排序、同一消息记录的时序核对和旧适配数据兼容。当前 App 分支的跨轮比较用原生祖先。客户端观察时间用于调度或历史展示选择，`selectedAt` 记录人工操作。正式接管不拿人工时间与原生事件时间比较。
- **并发和恢复。** 宿主使用会话操作串行化、连接和记录版本核对。云端账本使用工作区、会话键和写锁中的版本比较。决策输入与提交记录的生命周期字段必须匹配。新连接重新读回已保存记录。迟到的未分派读回不写入，已分派且结果不明的归档继续用原生回读。恢复重复执行时，同一已确认阶段只写入一次。

## 写入入口

| 来源与触发 | 输入和顺序证据 | 决策与持久边界 | 分类与回归 |
| --- | --- | --- | --- |
| Codex 原生通知、轮询、手动刷新、重连或重开 | 当前连接核对状态与轮次，已有执行用倒序历史比较。目录与通知提供候选 | `observeThread` → `decideHostWrite` → `createTaskStore.write` | 统一。宿主发现和重新打开序列 |
| Codex 原生首发、增强草稿首发 | 原生会话身份及轮次读回。发送与草稿回执只推动重新观察 | 同一宿主观察链，草稿账本另存请求进度 | 统一。原生侧栏首发、草稿提升 |
| Codex TODO 启动已确认 | 检查创建会话的归属，再查实际轮次 | `placeTodoTask` → 同一宿主观察决定与提交 | 统一。TODO 启动、首发与恢复回归 |
| Codex 人工搁置与恢复自动管理 | `readSessionIntent` 验证意图与版本。`inspectLifecycle` 当场读回事实 | `updateCard` → `decideHostWrite` → 宿主账本重算 | 统一。人工优先、立即核对、连接退役与竞争回归 |
| Chat / Work 明细轮询、已加载分支、首发回读和重新打开 | 同工作区原生分支与消息身份，回执和代次有效。轮询和界面提示触发复核 | `recordObservation` → `observeCloudRecord` → 云端写锁内 `decideCloudWrite` | 统一。按 Chat 和 Work 来源覆盖已加载观察、延迟、限流、持久恢复 |
| Chat / Work 人工搁置与恢复自动管理 | 表单版本、工作区、会话、App 单条读回 | 云端 `edit` → `decideCloudWrite` → 云端账本锁内复算 | 统一。陈旧条件拒绝、工作区变更和并发版本对照 |
| Codex 与 Chat / Work 原生归档、取消归档及未确认操作补读 | 操作资格、原生目录和读回回执 | 各自归档日志、原生操作与结果核对。活跃阶段仍走观察链 | 独立维度。两来源归档、回执丢失和重放夹具，Codex 原生验收 |
| 显式宿主迁移、旧待归档分区迁移 | 迁移预览及确认，旧位置和资料有来源，宿主先核对已有记录 | `decideHostWrite` 的迁移分支限制历史字段，宿主仍检查版本 | 迁移限定。已存在记录、普通备注及回退回归 |
| SQLite 快照、兼容原生分区、旧 `state` 与旧字段 | 显式绑定、旧记录读取和相同输入键 | `readCardRecord`、迁移投影与快照。旧执行和意图字段不作为新的宿主证据 | 只读兼容及迁移输入。旧字段与输入版本回归 |
| 备注、优先级、排序、归档进度、显示缓存与回复时间 | 各自记录或操作版本 | 备注走原账本，优先级和偏好走各自端口。通用写入只能保留已确认的生命周期 | 普通记录。允许备注、拒绝附带阶段或位置、跨进程竞争 |
| 直接提交目标列、伪造执行字段、TODO 直接初始化执行、旧标题任务 | 缺少合规动作或现行依据 | 移除 TODO 直写，宿主和云端拒绝未经决策的变更。旧标题任务只读时丢弃 | 旁路已移除或拒绝。公开意图、宿主存储、云端 IPC、旧标题回归 |

## 回归索引

| 验收场景 | 代码与测试 |
| --- | --- |
| 同一轮两次审批、两次输入、相同 flags 重现、重复观察无额外版本 | [宿主序列](../src/extensions/discovery.test.ts)中的 `a current readback can confirm repeated identical waits within one turn` |
| 新旧轮次交错、逆序设备时钟、跨页查找、重开补读和重复恢复 | [宿主序列](../src/extensions/discovery.test.ts)中的 `a reopened host checks the native turn order and keeps repeated recovery idempotent`，以及 `a late host phase cannot undo a manual deferral made on that turn` |
| 旧连接晚回执、人工与扫描竞争、恢复自动管理立即读回、无证据不改状态 | [宿主序列](../src/extensions/discovery.test.ts)中的 `resume automatic checks the current turn even when a scan is waiting, and rejects a retired connection`，[连接请求](../src/extensions/desktop/connection.test.ts)与[同文档重启](verify-preload-reentry.cjs) |
| 正常结束、明确失败、无归因中断 | [宿主终态](../src/extensions/discovery.test.ts)、[云端终态](../src/extensions/cloud-activity.test.ts)及[云端恢复](../src/runtime/board/cloud-observation.test.ts)。确认用户主动停止的生产路径缺少完整归因，单列待验 |
| 云端分支先后、人工时间偏差、陈旧详情、恢复并发、归档读回 | [云端因果序列](../src/runtime/board/cloud-observation.test.ts)、[Chat 与 Work 的同一板流程](../src/runtime/board/authority/cloud-board.test.ts)、[归档写入](../src/extensions/desktop/cloud-mutation.test.ts) |
| 旧记录兼容、隔离备注更新、拒绝直接阶段写入和版本竞争 | [迁移](../src/migration/legacy.test.ts)、[宿主写入](../src/extensions/discovery.test.ts)、[安装内存储](../src/runtime/board/authority/storage.test.ts)与[两个进程竞争](shared-session-records.test.mjs) |

## 隔离客户端证据

使用安装在 Fedora Linux 45 x86_64 的 `26.1201.41126` Desktop 文件，以副本模式运行独立 `HOME`、Xvfb 和只含回环的网络命名空间。模型响应由回环夹具提供。命令审批、Plan 输入、会话轮次、账本、归档及窗口生命周期使用真实客户端路径。复验用 [原生侧栏脚本](live/sidebar/run-native-sidebar.sh)及[阶段断言](live/sidebar/native-sidebar-lifecycle.mjs)，第四个参数 `1` 启用生命周期场景。[命名空间启动方式](sidebar-layout-native-20261208.zh.md#复验命令)

实测候选为 `c975064a`、Enhancer `0.6.85`，执行于 2026 年 12 月 10 日。命令退出 0。记录中每次归列均核对真实客户端、轮次 ID 与账本版本。

| 场景 | 操作与预期 | 实测与原始记录键 |
| --- | --- | --- |
| 人工决定与新事实 | 首轮正常结束后搁置，再经原生路由启动新轮 | `native-lifecycle-deferral` 显示待审阅版本 1 变为待处理版本 2，新轮确认执行后版本 3 进入进行中 |
| 同轮两次等待批准 | 原生审批规则请求两次确认，每次从桌面批准。恢复阶段由原生事实确认 | `native-lifecycle-waits` 的 `approval` 轮 `01a25d60-063a-7c61-ae1b-e0db3aea8e20`，版本 3 至 8 依次为进行中、已阻塞、进行中、已阻塞、进行中、待审阅 |
| 同轮两次等待输入 | 在原生 Plan 模式回答两组问题，每次答复后的恢复单独核对 | `native-lifecycle-waits` 的 `input` 轮 `01a25d60-25d3-74d1-b1a3-57c88ff99b5c`，版本 1 至 6 的状态顺序与审批用例相同 |
| 窗口重载期间终态补读 | 最后一段执行时重载窗口，确认旧账号绑定已消失后释放模型。先用原生接口确认完成，再绑定看板账号和重复刷新 | `native-lifecycle-reload` 记录审批终态版本 8、输入终态版本 6。各次重复刷新版本保持不变 |
| 明确异常 | 回环模型返回 HTTP 500，期望已阻塞 | `native-lifecycle-failure` 确认版本 1 为已阻塞，系统异常原因可见，搁置被禁止 |
| 原生停止 | 点击停止，核对成功回执和后续账本。归因不足时保持原确认 | `native-stop-without-attribution` 确认进入恢复区并保留进行中，未写入待审阅 |
| 记录损坏、普通操作与卸载 | 故意损坏隔离账本一条新版本，恢复后读取备注，核对相邻会话及归档可用 | `native-host-recovery`、`archive-retains-wide-board` 和卸载断言通过 |

本机原始附件位于 `state/acceptance/work-1-lifecycle-20261210/`。`native-evidence.json` 含事件与实际账本版本。`native.log` 的 SHA-256 为 `cefd978fda2e2b03bed386911149a38d7a8277af0557273655e7ef83b8efa958`。本轮证明窗口与增强层重挂载后的读回。Desktop 和 App Server 整体退出时的外部轮次与归档另有[进程重启实测](session-architecture-20261210.zh.md#desktop-完整退出期间的外部变化)。

### 原生等待期间的进程重启

在隔离的 `26.1201.41126` 上运行 `0.7.4` Linux 包。分别触发命令审批和 Plan 输入，确认原生会话已进入对应等待，关闭 Desktop 并确认两个 App Server 进程均退出。新进程的 `thread/turns/list` 找到同一轮次，状态均为 `interrupted`，没有完成时间或错误。`thread/resume` 返回空闲会话，再读原轮次仍为 `interrupted`。该构建未延续停机前的等待请求。

两个场景均保留上次确认的「已阻塞」，看板将会话置于恢复区并拒绝普通打开。通过原生接口开始不同轮次，读到实际完成后恢复为「待审阅」，普通打开成功。审批的账本版本从 4 变为 5，输入从 2 变为 3。日志 `approval-retest.log`、`input-retest.log` 和复验夹具 `suite-waits/` 位于 `/tmp/enhancer-cold-restart.FC0mdh/`。

## 检查与合入

### 自动化检查

| 命令或检查 | 结果 |
| --- | --- |
| `npm run typecheck`、`npm run lint`、`npm --prefix .agents/doc-sync run doc-sync` | 通过 |
| `npm test` | 505 项通过，3 项按平台跳过，零失败 |
| 两个账本进程竞争测试和看板浏览器回归 | 48 项通过，零失败 |
| `node acceptance/verify-host-mount.mjs` | Chrome 的挂载断言通过 |
| `node acceptance/check-candidate.mjs --open` | 索引完整性通过，冻结发布索引仍有 55 条待核对记录 |

### 冻结模型对照

`python3 -B acceptance/verify-typescript.py --model-only` 退出 2，6 项通过、5 项未通过。冻结摘要、输入身份及缺少有效终态时间时的拒绝断言通过。剩余差异涉及把无归因中断归入阻塞、持久标题前缀、允许直接移列和依赖这些前提的重放。四列边为 239／275 条不符。现行产品回归和历史冻结结果分别记录。

主要提交均已快进合入本机 `main`。`09e68a7b` 用原生顺序核对宿主阶段，`e270acd0` 修复真实渲染器无法使用 Node 比较函数，`8a431bf0` 收紧宿主提交，`f982ab96` 收紧安装内云端提交，`2d8ef412` 采用 App 分支顺序，`b649590d` 复核人工意图并发布当次事实，`3fc6e88e` 添加真实阶段和失败验收。`ad804359` 同步常驻契约，`d3a0a4a2` 补齐跨页轮次核对，`c975064a` 核对终态和真实轮次身份。冻结模型的旧直接移列和标题断言按历史基线保留。

## 未完成验收与工作 2

- 隔离 Desktop 的原生停止成功回执由 App Server 记录。同轮终态只有 `interrupted`，增强层拿不到可核对的用户发起信息。该路径保留最后确认状态并进入恢复。确认主动停止后进入待审阅仍欠可证实的原生入口。[原生停止调查](feasibility-20261210.zh.md#f3-会话发现和生命周期事实)
- Chat 与 Work 的观察、搁置、恢复自动管理、备注、优先级及原生归档、恢复、改名和项目调整按代码与夹具验收。使用真实测试账号的安装内写入和重连、等待批准／输入及主动停止归因缺现场证据。隔离环境使用 API key 模型夹具及合成账号，没有登录真实 App 测试工作区。
- Codex 本机保留可复用的轮次、阶段、提交和恢复序列。工作 2 可用这些序列核对 SSH 和 Remote Control 的同一会话及所属账本，验证不同路由对同一前序版本的条件提交和迟到回执。跨路由身份冲突、远端权威一致性，以及相同工作区中已分派写入的跨进程最终核对仍需相应范围证据。运行时服务生命周期、全量发现和恢复机制的调整留给工作 3、4。
