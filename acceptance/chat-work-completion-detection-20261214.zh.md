# Chat / Work 回复完成后为何仍显示「执行状态未确认」

2026 年 12 月 14 日，上海时间（UTC+8）。第 1 至 7 节及附录保留原调查事实，代码行号和复现预期对应 `87f5c676`。调查阶段没有改动生产代码或日用数据。后续实现与验收见[第 8 节](#implementation)。

## 1. 结论

**用户看到了最终回复，Enhancer 最后确认的却仍是本轮开始。** 在本机最近的 Chat 和 Work 上都复现了这个差异。各自的当前分支、账本 `inputKey` 和 `execution.turnId` 指向同一条用户消息。两张卡实际都在「进行中」，显示「执行状态未确认」，不能归档。两者共享阶段解析器，这次丢失证据的位置不同。

| 现场样本 | 最早能重现的断点 | 定性 |
| --- | --- | --- |
| Chat C | 当前分支已解析出 `review / terminal=true`，但最终消息 `update_time=null`，因此 `phase.at=replyAt=null`。[已加载阶段校验](../src/extensions/cloud-activity.ts#L25)在比较回复时间之前就拒绝了它。后台又没有合格详情。 | 有消息解析能力。缺少将同轮执行结束与结束时间分开核实的能力，且后台补读受限。即使送达终态提示，这份分支仍过不了校验。 |
| Work W | 原生分支能通过同轮终态校验。详情查询仍是上一轮，随后消失。[详情关联](../src/extensions/desktop/cloud-client-data.ts#L111)拒绝旧数据后，[后台观察](../src/extensions/desktop/cloud-client-data.ts#L229)连新分支都没有检查。 | 旧详情拒用正确。以详情已产生阶段作为核对新分支的前置条件，造成后台观察缺口。 |
| 另一个 Work W2 | 取样时能从缓存解析同键、同轮、同时间的终态，账本已有 `review`，但 `cloudPhaseInvalidated=true`。 | 独立的资格失效路径。现场不能确定是哪次冲突置位。两个主样本该标志均为假。 |

这是**执行证据接入和核对的实现缺口**。现有 [产品原则](../docs/product-principles.zh.md#3-单一生命周期状态)允许在轮次、顺序和终止读回均已确认时缺少结束时间。卡片忠实反映了当前缺证，改文案无法补回证据。没有证据表明两条主样本发生了错绑、账本覆盖或已确认阶段被 UI 丢弃，也无法倒推出某个通知一定漏发。

**建议先做一条有界的同轮补读路径。** 在本次访问已核实执行开始时记住会话、输入和原生请求的对应关系。活动退出或完成回执变化时，定向读回该分支，允许绕过旧详情这个入口条件，保留全部身份、顺序和冲突校验。有时间的 W 可走现有终态校验。无时间的 C 还必须取得独立、同请求且同轮的结束证明。绑定或等待语义未验证前继续保留未确认，不回填猜测时间。详见[修复与验收](#repair)。

## 2. 真实客户端证据

### 取样方法和边界

- 对照源码 `87f5c676`（0.9.80）。实际运行 Linux `chatgpt-26.1209.21633-1.x86_64` 和 Enhancer `0.9.80-local.20261214050416291566103`。`app.asar`、`webview.asar` 的 SHA-256 与[登记指纹](../src/installer/official-rpm.ts#L17)相符。隔离导出构建与日用发行目录中的 `world.browser.js`、`preload.js`、阶段、目录、观察、看板、宿主、记录和生命周期模块逐字节相同。调查期间主线前进到 `2d940baf`，这些路径无差异。
- 通过[启动回执及连接检查](../src/installer/official/attach.ts#L116)核对既有进程、回环端口和唯一官方页面。**取样时前台是 Codex**，没有导航去打开云端会话。采用当前登录窗口保有的两条最近的已加载会话和可见卡片。C 是本机与现象吻合的最近 Chat，用户未给原会话 ID，不能断言就是用户描述的那一条。
- 13:26:01 目录 `readStatus → readPage(sourceHistory=false) → readStatus` 版本均为 13602，170 条本地记录，无冲突，已加载列表映射到 C 和 W。用 `SHA-256(JSON.stringify([accountId,userId]))` 核对工作区、目录、卡片和 `cloud-records.json` 的归属，再逐条核对规范 ID 与来源。下文 ID 是原值 SHA-256 前 12 位，用于报告内关联。未保存正文、标题、账号或原始事件载荷。
- 分开读取原生状态、查询缓存、安装内目录摘要、账本文件和卡片 DOM。用导出构建的 `readClientData`、`loadedBranchSignals`、`cloudActivity`、`readLoadedCloudActivity` 就地计算，另以只读账本结果在内存运行 `createCloudBoard.snapshot`，禁止保存及额外桌面调用。回放用窗口现存查询集合，不替代实际被动订阅的跨代所有权检查。未调用日用看板刷新、历史同步、云端详情请求或原生写操作。下表中的 `BoardSession` 是回放结果，DOM 与账本为现场实读。

### 两条主样本

| 证据 | Chat C | Work W |
| --- | --- | --- |
| Session / 来源 | `41a55df340b4` / `null` | `c035fba0e6f8` / `tpp` |
| 当前输入 ID / `create_time` | `b1b7c15dbce4` / 13:20:15.324 | `13a6ad9e6c31` / 13:07:15.702 |
| 选中节点 = 最终消息 ID | `820a49a48312` | `2755c72b9503` |
| `working_turn_id` = `turn_exchange_id`，本轮输入与输出相符 | `be1cae6a0d28` | `c8ebb371b874` |
| 最终消息创建 / 更新时间 | 13:20:35.818822 / `null` | 13:11:37.135458 / 13:11:55.533788 |
| `metadata.is_complete` / `finish_details.type` | `true` / `stop` | 均未提供 |
| 本机目录 `sourceUpdatedAt` / `asyncStatus` | 13:21:08.959 / `null` | 13:11:54.438 / `null` |
| 详情顶层 `update_time` / 详情末轮输入 | 03:44:28.294829 / `3c46a0c04577` | 03:53:53.774929 / `f901a40deddc` |
| 原生分支 `cloudActivity(…, false)` | `review`，终止，`at` 和 `replyAt` 都为空 | `review`，终止，`at=replyAt=1797225115.533788` 秒 |
| `readLoadedCloudActivity` / 后台 `row.activity` | `null` / 属性缺失 | 通过 / 属性缺失 |
| 账本 `version / inputVersion`，`cloudObservedAt` | 23 / 17，13:20:16.002 | 11 / 5，13:07:16.110 |
| 账本 `execution` | 当前输入，`in_progress`，`terminal=false`，`at=1797225615.324` | 当前输入，`in_progress`，`terminal=false`，`at=1797224835.702` |

两条都是项目会话。正式映射 `jS(id)=id`，`fl=true`，`F1=idle`，`H=false`，`xG=false`，`iU=null`。选中叶节点均为可见 `assistant`，`channel=final`、`recipient=all`、`status=finished_successfully`、`end_turn=true`、非空文本，无反馈标记。`metadata.turn_id` 在用户与助手消息间不同。两条旧详情的输入和终态消息均在最新分支的祖先中。W 的消息创建时间比更新时间早约 18.4 秒，目录时间也早约 1.10 秒，三者不可互换。

13:26 两个详情键都唯一，查询为 `success / idle / isInvalidated=false`，会话 ID、项目、来源、归档和运行标志相符，未提供 `workspace_id`。但详情分别比目录早约 **34,600.664 秒**和 **33,480.663 秒**。两条均在 `matchingDetail` 的时间比较处退出，回放时对这两条的后台 `check` 调用次数均为 0。13:30:40 和 13:35:00 的内存投影都得到 `state=in_progress`、`cloudManaged=true`、无 `cloudExecution`、无 `cloudArchiveTurn`、`canArchive=false`，与两张现场卡片一致。13:35 W 的查询已不在缓存，原生分支仍通过。将 W 的已加载结果单独交给纯函数 `observeCloudRecord` 和该条账本副本，可得到 `review`。这定位了当前补读路径的丢失点，无法证明当时前台的调用次序。

### 多轮对照与失效样本

沿选中分支按可见输入切段，逐段把末节点作为 `current_node`，用 `running=false` 回放。C 的 17 段中，最近三段均有可见成功回复、无 `update_time`，均产出无时间 `review` 并被已加载校验拒绝。再前一段的末条助手消息被标为隐藏，未产出阶段。其余 13 段有时间并通过。W 的 6 段均通过。此处测量的是**当前树对历史轮次的可解析性**，无法还原每轮当时的事件或上屏时刻。W 更早的两段输入和输出 `turn_exchange_id` 不相等，不能将该字段硬当成统一轮次键。

W2 `79155cfbe706` 在 13:26 有一条可用查询，详情与目录相差约 0.995 毫秒。输入 `3ca9becaee6e`，终态消息 `0f5f1edf9cc2`，`review`、`terminal=true`、`at=replyAt=1797190278.163638`。按这三个键分量重建的阶段与 v2 记录一致，记录已失效，卡片仍未确认且归档禁用。13:30 复查该查询已消失。未追溯到置位时刻的分支，不能把临时缺页认作已证实的诱因。

## 3. 官方事件与 Enhancer 能看到的内容

### 本次实际记录

对照本次启动的 `~/.local/state/codex/logs/2026/12/14/` 桌面日志，只提取会话命中、时间和技术字段。

| 上海时间 | 可核实的事件 | 证据边界 |
| --- | --- | --- |
| 13:05:00.157 | `chatgpt_conversation_updates_subscription_mounted` | 官方更新订阅已挂载，不保证每个会话每轮都收到同类事件。 |
| 13:05:21.450 → 13:05:22.709 | W2 `chatgpt_conversation_refetch_started` → `…_completed`，`reason=missed_messages`，应用当前节点，277 个节点，`idle → idle` | 说明官方有漏报补读。不能由此确定 W2 的失效原因。 |
| 13:11:56.648 → 13:11:58.031 | W 同一对事件，`reason=explicit_update`，`currentNodeApplied=true`，`snapshotMappingSize=348`，`mappingSize=459`，`asyncStatus=null`，`idle → idle` | 与后续原生树的 459 个节点相符。官方重读完成不保证查询缓存同步，也不单独证明执行成功。 |
| C 的末轮 | 日志未找到与该 Session 对应的上述重读记录。回复结束后才开始调查。 | 无法断言 C 没收到消息流结束或推送，也没有当时的 DOM 提示、订阅回调及凭据签发逐条日志。 |
| 13:29:12.071 → 13:30:12.072 | 只在当前访问短时旁听查询、两条分支和 Enhancer 被动通知，未观测到相关变化，结束即解绑。 | 已完成后的静默样本。没有控制真实发送、切页、关窗或重连。 |

### 官方构建里有哪些信号

核对上述 RPM 的 `webview.asar` 内 `webview/assets/async/448563.8b5cc75d62.js`，可用下列模块及事件字符串定位。以下是**静态处理逻辑**和读取到的当前值，未抓取原始网络帧。内部导出名只对该构建负责。

| 信号 | 语义、身份与限制 |
| --- | --- |
| `Kktf` / `fwnP` 的 `F1`、`H`、`xG`、`LT` | `F1` 有 `streaming`、`active-async-turn`、`active-tpp-turn`、`idle`、`error`。`H` 考虑当前流是否已标记完成，`xG` 还覆盖后台实时活动。`LT` 可提供在途流请求 ID。开始执行需再核选中用户输入及乐观状态。单个 `false` 或 `idle` 不能证明成功。 |
| `add-turn-message`、`replace-turn-message`、`upsert-turn-message`、`stream-message-start/done`、`async-task-update-message` | `KW2R` 尝试合并消息或触发官方重读。消息可能带 ID、父节点、工作轮次等信息，单个消息结束、工具结束、推理小结都不能证明整轮结束。 |
| `conversation-history-update`、`set-conversation-async-status`、`async-task-completed` | 会话级更新、异步活动或任务结果，最后一种可不带可解析的消息。可用于唤醒，不能据此选择用户轮次或认定成功。 |
| `conversation-turn-complete` | 有 `conversation_id`，`current_message_id` 可缺。官方有一条快速路径要求该 ID 命中选中节点，来源、异步及其他状态符合条件，助手成功并 `end_turn` 后才通知在途请求的 `onSavedReply`。该路径要求原生来源为空，不能直接套到 `tpp`。另有转原生重读的路径。 |
| `main_stream_complete`、`message_stream_complete`、请求结束记录 | 主流与消息流分开处理。`completeMessageStream` 还可由保存确认触发。`p0Ph.MS` 是已完成消息流请求 ID，`Kktf.i4`（`PFzG.Z6`）含结果，`Kktf.rG`（`p0Ph.QJ`）含最后请求状态。官方的 `notifyCompletion` 还会检查 Work 网站批准请求。消息流完成和仍需批准可以并存。 |

C、W 都读到 `rG.status=completed`、`i4.result=completed`，且 `rG.streamRequestId=i4.requestId=MS`。两条均无 `terminalMessageId`，当前 `LT=null`。`fY.promptMessageId` 命中当前输入，但 `fY.requestId` 与 `MS` 不同。`MS` 与当前输入 ID 不同。两棵树的消息或元数据直接字段中也未找到这个值。**事后只有两组各自一致的标识，缺少流与本轮输入的直接连接。** 因而建议在运行时建立并验证对应关系。只读核对本机 `codex.db` 表结构，`local_thread_catalog` 和 `active_chat_turns` 也没有可补足此关系的末轮终态消息键。未发现可直接替代同轮读回的统一持久事件。

### Enhancer 已接入的通知与发布

1. [主界面与浮窗](../src/runtime/preload.ts#L258)在各自可观察的页面使用同一 [DOM 观察器](../src/extensions/desktop/cloud-turn-watch.ts#L46)。新增用户气泡、`data-talvt-turn-state=in_progress` 可产生带 `data-turn-key` UUID 的非终止提示。跟踪中的轮次出现 `cancelled` 或 `complete` 加 `data-final-response` 可给终止提示。运行后只见 `complete`、一次追加就完成则分别尝试检查。首屏已有完成历史不触发这条补读。页面销毁、渲染跳步、路由变化会缩短窗口。`cancelled` 不能区分用户停止和执行失败。
2. [被动订阅](../src/extensions/desktop/cloud-passive.ts#L24)接收详情、普通列表、归档、项目、项目会话、置顶六类查询的新增、移除和更新，过滤 `observerResultsUpdated`。[分支订阅](../src/extensions/desktop/cloud-loaded-activity.ts#L165)通过 `mD/jS` 枚举，读取 `H/Od/iU/fl/xG`。没有直接订阅 `Jv` 内容或 `rG/i4/MS`。若只改原消息的状态或时间，其他依赖不变，就没有独立的唤醒保证。通知至少延后 40 ms，连续触发间隔约 1 秒，合并后不携带轮次。两种来源共用这些入口。没有发现云端流程直接消费上述原始推送的代码。[Codex 的 `turn/started` 和 `turn/completed`](../src/runtime/board/observation.ts)进入宿主核对，不能移作云端证据。
3. [阶段跟踪](../src/runtime/board/cloud-observation.ts#L94)通过 `followSubmission` 去重，`read` 或 `readSubmitted` 核对，按会话串行应用。`inspectLoadedCompletion` 可另查，未知的新完成还要求输入确实是新的。读取和检查各限 2 个并发名额。只有通过 `isLoadedCloudActivity`、当前访问和 `accept` 后，才记 `loadedAt` 并发布。这里的 `loadedAt` 取 `phase.at`，不能直接换成观察时钟。即使 `accept` 返回真，`recordObservation` 也可能因 `next` 为空而未写新记录。发布通知本身不能证明投影已匹配。
4. [窗口定时器](../src/runtime/preload.ts#L168)每 4 秒唤醒。普通提交的未满足提示按至少 8 秒重试，跟踪条目有效期 120 秒，新的有效提示可重建。已满足的普通运行提示不会自行变成终止提示。终态等待只在指定路径短暂订阅，最长 1,250 ms。[目录补偿](../src/runtime/board/authority/cloud-board.ts#L143)稳定时约 30 秒后才满足再次核对条件，通常落在第 32 秒。事件和 `online` 可提前触发。已有目录读取会合并，不能保证每个中间状态都被看到。W 从输入到消息更新时间约 280 秒，超过一次跟踪寿命，未证明它因此丢报。

## 4. 从客户端读回到卡片的判断链

### 身份、数据来源与分支选择

- [窗口入口](../src/runtime/board/authority/ports/window.ts)发出 `client-directory(batch=true)`。[桌面实现](../src/extensions/desktop/cloud.ts#L186)在同一账号和文档内先读[本机目录](../src/extensions/desktop/cloud-client-catalog.ts#L181)，再关联查询，依次执行后台核对和当前页面覆盖。按 `chatgpt:<accountId>:<userId>`、`sourceKind=chatgpt`、`threadId`、来源和项目核实身份，版本变动复读，冲突单独隔离。`conversationOrigin=null` 为 Chat，`tpp` 为 Work。窗口模式不决定来源。显式[历史同步](../src/extensions/desktop/cloud-history.ts#L121)只取目录与项目，按摘要解析，不补消息树。
- [查询与目录匹配](../src/extensions/desktop/cloud-client-data.ts#L79)要求有效且唯一的两段键 `['chatgpt-conversation', id]`，查询成功、空闲、未失效。再核会话、工作区（如提供）、非临时、归档、来源、项目、忙闲以及详情顶层时间与目录时间差 **小于 0.0011 秒**。失败时通常没有 `activity` 属性。匹配时用 [`cloudConversation(raw,true)`](../src/extensions/cloud-directory.ts#L76) 解析。`async_status=3` 按运行处理，7 对两者、5/6 对 Chat 拦截为忙且无阶段。Work 不沿用 Chat 的 5/6 判断。目录忙只能提示活动，仍需核对具体轮次。
- [后台分支](../src/extensions/desktop/cloud-loaded-activity.ts#L145)只在已有缓存阶段时介入。未加载树可保留缓存结果，已加载却对不上或终态遇 `xG=true` 则否决。同键要同时间，同轮只允许运行向终止，跨轮要时间不倒退且包含旧输入及旧终态消息祖先。`reconcileLoadedBranch(undefined, loaded)` 仍返回 `undefined`，故仅删除 `observeBackground` 的 `continue` 也无效。
- [当前页](../src/extensions/desktop/world.ts#L828)按路由、正式 ID、可见页面和草稿映射读 `Jv` 消息树、`Od` 选中节点、`H` 运行标志及 `iU` 乐观输入。带提示时验证方向和 UUID，目标页须在等待前后仍相同。页面草稿与正式分支须匹配节点、阶段键和时间。`observeVisible` 可在没有匹配详情时提供阶段，但目录仍忙或已有更新阶段时拒绝较旧终态。页面不可核实时可能显式写入 `activity=null`。离开页面后不再有这条覆盖路径。
- [首发](../src/extensions/desktop/cloud-loaded-activity.ts#L94)走 `submitted-activity`，核对 `local-chatgpt:` 到正式 ID 的映射，优先正式树，限制为首个可见输入。普通续聊走 `loaded-activity` 或目录读回。首发后目录出现会结束草稿占位。只有历史摘要时默认待审阅，不能由此推导已执行。

### 消息、轮次与阶段

[消息解析](../src/extensions/cloud-activity.ts#L94)从 `current_node` 沿 `mapping[id].parent` 逆行，拒绝缺节点、环和超过 5,000 节点的路径。最近可见 `user.message.id` 才是 `turnId`，其 `create_time` 是 `promptAt`。更早消息 ID 构成 `ancestors`。只在该输入之后查终态。较新的未完成可见助手输出会挡住旧终态，推理小结另行处理。

[成功候选](../src/extensions/cloud-activity.ts#L176)要求有 ID、可见助手、非反馈、非中断、`finished_successfully`、`end_turn===true`、接收者为空或 `all`、频道为空或 `final`、`is_complete!==false`、非空字符串部分。无需 `finish_details.type=stop`。`interrupted/server_error` 可产生终止型 `blocked`，其他中断不归因。运行标志优先，生成 `in_progress`，不会用先前回复结束当前轮。云端传给 [`runtimeState`](../src/extensions/activity.ts#L64) 的活动状态没有 Codex 的 `waitingOnUserInput` 或 `waitingOnApproval` 标志，不能可靠地区分结构化等待。自然语言问句也不证明仍在等待执行。

[时间与阶段](../src/extensions/cloud-activity.ts#L218)取值不同。`replyAt` 是整条选中路径最近合格回复的 `update_time`，可来自上一轮。`phase.at` 运行时取输入创建时间，成功时只取本轮终态消息的更新时间，服务器错误才可回退到该错误消息的创建时间。终止时间早于输入会被拒绝。阶段键形如 `[输入ID,状态,["message",终态消息ID]]`，运行时第三项为空数组。`isLoadedCloudActivity` 要求活动及阶段均命中提示轮次、终止方向一致、时间有效。非终止只接收 `in_progress`，终止型 `review` 要求 `at===replyAt`，终止型 `blocked` 允许没有先前回复或先前回复不晚于终止。

### 安装内账本、投影和操作

| 环节 | 核对与输出 | 会失去什么 |
| --- | --- | --- |
| [宿主合并及批量观察](../src/runtime/board/authority/cloud-host.ts#L207) | 安装内摘要与当前行按 ID、来源、归档和时间合并。摘要无法代替阶段。为可用行签发[本次访问的凭据](../src/runtime/board/authority/cloud-record-evidence.ts#L112)，过滤冲突、未核实和未决写入。 | 换代、后发读回、其他文档或过期凭据可挡住提交。单条提交还核对版本，凭据不跨窗口授权。 |
| [记录合并](../src/extensions/records.ts#L405)与[生命周期](../src/extensions/lifecycle.ts#L392) | 锁内重读并检查来源、祖先、同轮倒退、阶段键和人工选择时间。`inputVersion` 统计观察到的输入变更，可能与树的总轮数不同。阶段变化推进 `version`。缺少顺序证据不能撤销人工决定。 | [失效条件](../src/extensions/cloud-directory.ts#L28)是 `!row.activity?.phase && (row.running===true || row.activity!==undefined)`。只对已有终态置位，显式 `activity=null` 也可能触发。空闲摘要缺属性本身不置位。同一终态重放不会清除失效，新阶段键才可能解除。 |
| [窗口接纳](../src/runtime/board/authority/cloud-board.ts#L681)与[定向观察](../src/runtime/board/authority/cloud-board.ts#L890) | 批量结果与账本再核对，必要时带凭据重读单条。对照访问代次、当前行、较新结果、未决操作和输入顺序。成功后更新本窗口行并发布。 | 重试期间单条可暂时不可用。后续目录仅有摘要时管理记录仍在，当前行的阶段可以消失。`recentReplyAt` 只能保留排序信息。 |
| [`currentExecution` 与 `projectCard`](../src/runtime/board/authority/cloud-board.ts#L241) | `cloudManaged=true`。管理列由 `cloudChoice` 或生命周期决定。要求未失效、行中有 `phase`、账本有 `record.execution`、`phase.terminal !== cloudConversationRunning(row)`，`key/at/turnId` 三项全等，才投影 `cloudExecution=phase.state`。 | [运行判断](../src/extensions/desktop/cloud-mutation.ts#L53)是 `running===true` 或当前阶段明确非终止。缺少运行标志不能证明终止。C、W 均命中 `!phase`。W2 先命中失效标志。此处不另查 `replyAt`。 |
| [界面合并](../src/ui/session.ts#L34)、[卡片](../src/ui/card.tsx#L47)与[归档复验](../src/runtime/board/authority/cloud-board.ts#L1152) | 同账号快照合并，`cloudManaged && !cloudExecution` 显示该文案。归档另需原生可写、未忙、当前有效终态、轮次 UUID 及有效结束时间，动作前再核对访问、版本和[同轮读回](../src/extensions/desktop/cloud-mutation.ts#L156)。 | 自动管理列、手动移卡、历史终态或有回复时间均不能单独授权归档。断线隐藏、身份冲突和未决写入走各自的离线或恢复路径。 |

## 5. 隔离实测与反例

在 `git archive 87f5c676` 的临时目录使用 Node.js 24.23.0 构建。仅替换账号、目录、消息、时钟和窗口输入。分支、观察、凭据、临时文件账本和投影采用生产函数。以下为不同实验，未将测试夹具计作真实客户端事件。

| 场景 | 已验证的行为 |
| --- | --- |
| Chat / Work 正常完成 | 对两个来源分别从同轮运行进入可见、有时间的最终回复，均可 `in_progress → review`，满足其余条件时 `canArchive=true`。切成无更新时间的同一消息，已加载校验返回 `null`。旧详情加后台有时间分支不恢复，切回可见即恢复。 |
| 连续输入、正在生成 | 新输入的 `replyAt` 可仍为上一轮的 21，`phase.at` 为新输入的 30。运行标志为真维持 `in_progress`，仅有新输入且空闲不产生终态。第二轮运行和完成分别是 v3、v4，`inputVersion` 同为 2，第三轮有序完成才推进至 3。错轮提示被拒绝。 |
| 消息、失败与等待 | 分别改变 `end_turn`、频道、接收者、状态、隐藏位、`is_complete`、文本或使用倒序时间都不能得到合格正常终态。服务器错误可终止并阻塞，未归因停止无可用阶段。给合成详情附加 `waitingOnUserInput` 并令 `end_turn=false`，运行时仍是 `in_progress`，空闲无阶段。这里只证明现有解析不消费该字段，未取得真实 Chat / Work 等待样本。 |
| 丢提示与迟到数据 | 对 `createCloudObservation` 使用可控时钟。接受普通运行提示后换成已完成读源，在累计 8、40、85、121 秒调用 `runSubmissions`，总计只读一次，只发布运行。另一次送达终态提示，首读无时间，7,999 ms 没有重试，8,000 ms 读回有时间阶段并第二次发布，重复提示不重复发布。首次无效后到 120 秒才重试则已过期。该实验单测跟踪器，另有独立目录补偿。 |
| 定时核对与重开 | 既有测试验证无事件时第 32 秒重查目录。重建宿主和窗口、复用临时安装目录，只有摘要时保留 `review` 列但无当前执行、不可归档。有匹配新详情时恢复，未改变版本。只有旧查询或没有消息树时，延长等待不产生证据。 |
| 两个观察者与迟到写入 | 共用同一临时权威和记录 v4。窗口 A 有阶段，B 仅有摘要。A 显示 `review`，B 无 `cloudExecution`，B 不会清掉 A 的终态。另用 `createCloudRecordEvidence` 验证后发读回可使旧凭据失效，跨文档提交失败，较新凭据成功，较早启动的读不能越过已接纳的新目录签发凭据。没有从主样本证明发生过此竞争。 |
| 相同阶段键却失配 | 关闭已加载分支、提供时间匹配的精确详情。该路径不经 `isLoadedCloudActivity`，`at=null` 也能落 `review`，此时无归档资格。同一消息后来补 `at=21`，[`cloudPlacement`](../src/extensions/lifecycle.ts#L434) 视为同键不写，账本 `execution.at` 仍为空，投影因时间不同消失。另将已保存的 40 变为 40.0001 秒也复现。此处没有使用目录的容差。**此缺陷只在隔离回放中定位。现场 C、W 的记录仍为运行阶段。** |
| 冲突后的失效 | 已确认终态后给同一输入加入乐观标记，或给两种来源加入 `async_status=7`，临时账本均可置位。清掉信号并重放原终态仍不授权。含旧输入及终态祖先的新轮次可接管。该实验解释 W2 的可能机制，不能反推其历史。 |

**回归结果**　以下第一组 229 项和浏览器筛选的 5 项全部通过，无跳过。构建有 Vite 配置加载兼容性警告。未运行跨平台发布门槛。已有[分支测试](../src/extensions/desktop/cloud-loaded-activity.test.ts)、[观察器测试](../src/runtime/board/cloud-observation.test.ts)、[窗口测试](../src/runtime/board/authority/cloud-client-board.test.ts)、[账本测试](../src/runtime/board/authority/cloud-ledger.test.ts)和 [DOM 夹具](board-interaction.test.mjs#L1337)覆盖部分防护。它们通过与本报告中的缺口可以同时成立。

```sh
npm run build
node --test dist/extensions/cloud-*.test.js dist/extensions/desktop/cloud-*.test.js \
  dist/runtime/board/*cloud*.test.js dist/runtime/board/authority/cloud-*.test.js \
  dist/installer/official/cloud-board.test.js acceptance/session-directory.test.mjs
node --test --test-name-pattern='cloud turn|cloud placement|cloud archive|archived cloud|hidden desktop board' \
  acceptance/board-interaction.test.mjs
```

<a id="repair"></a>

## 6. 推荐的最小修复与放行条件

**保留现有判断标准，补齐当前访问内「已确认运行 → 同轮结束」的读回。** 先验证并交付有时间的路径，缺时间的路径必须另过下列证据门槛。两者缺一，不能宣布已解决本次 Chat 问题。

1. **只跟踪本窗口已核实的目标。** 在 [world.ts](../src/extensions/desktop/world.ts#L802)、[cloud-loaded-activity.ts](../src/extensions/desktop/cloud-loaded-activity.ts#L165) 和 [cloud-passive.ts](../src/extensions/desktop/cloud-passive.ts#L62) 复用当前访问、已加载列表及既有订阅。核实目录身份、来源、项目、正式映射、选中分支和已受理输入，在同一访问内记下会话、输入 ID、在途流 ID 和必要的分支标识。只保留小摘要。`H` 或 `xG` 退出、原生完成记录变化、已有 DOM 提示或低频补偿时，合并后定向核对。长轮不能仅靠一次 120 秒提示存活。限并发、限重试，淘汰、换输入、换代、断线、卸载时撤销。避免全局订阅每个 `Jv` 流式增量。
2. **先修 W 的可达性。** 在 [cloud-client-data.ts](../src/extensions/desktop/cloud-client-data.ts#L229) 和 [cloud-observation.ts](../src/runtime/board/cloud-observation.ts#L135) 为这些目标增加本地分支核对。允许在缺少合格详情时检查已绑定分支。为后台单独提供受限读取，保留 `loaded-activity` 的可见页约束。不能把所有后台树传入 `observeVisible`。要求本次访问的绑定仍有效、同一当前输入、无乐观输入、无更新或分叉、无忙碌及等待冲突、阶段顺序成立，且通过现有有时间校验。沿用凭据、版本条件、写后读回和发布。后续目录刷新仍须复核这个目标，避免成功一次后又被空摘要冲掉。旧查询只可帮助查祖先，不得授予资格。
3. **再修 C 缺少 `update_time` 的路径。** 首选在有界重读中找到同一终态消息的官方更新时间。若始终没有，先用受控客户端验证运行中 `LT` 与同轮输入的绑定、结束时 `rG/i4/MS` 的对应关系和等待/移交反例。只在同一请求已结束、正式分支仍选中同轮成功终态、无后继输出、异步移交、错误、取消、批准或输入等待且复读一致时，才可让 [cloud-activity.ts](../src/extensions/cloud-activity.ts#L25) 单独表示「已证实终止，时间未知」。此路径需独立证据，保持原 `isLoadedCloudActivity` 的有时间契约。用显式类型区分已确认与未确认，不能用 `null===null`、`end_turn`、流完成或静默时长代替。若不能证明绑定或排除等待，保持未确认。当前样本没有在途记录，不能追认或批量修账。
4. **保持管理和归档边界。** 通过 [cloud-board.ts](../src/runtime/board/authority/cloud-board.ts#L890) 及 [lifecycle.ts](../src/extensions/lifecycle.ts#L392) 接纳已证实阶段。无人工决定时正常终止归待审阅，缺少可排序时间时保留人工决定。事实时间 `at` 和 `replyAt` 仍可为空，不填消息创建、目录更新或本机观察时间。只有原有归档入口能重新核对当前有时间的终态时才给归档资格。新增的后台候选或无时间证据不得自动开放归档，不能让按钮先启用、到原生重读时才发现证据不足。不得自动归档。
5. **相同键与失效单独处理。** 同键由空时间补齐时，要求同来源、同输入、同终态消息、同状态、证据有效且无失效标志。按记录版本仅补事实时间，保留人工选择，不当作新执行。已有两个不同的有效时间要核对来源，不能引入模糊相等。对 W2 保留失效保护，在 [records.ts](../src/extensions/records.ts#L437) 的输入侧区分纯缺读与真正活动冲突，记录最少原因以便验证。禁止仅因重读相同终态清除标志。

**风险与回归**　老树可能来自上一访问，原生内部导出可能随版本改变，终态与在途请求也可能交错。任一关联无法证明时退出新增路径。复用当前窗口、已有缓存和定时器，日常新增云请求应为零，不接独立服务，不扫描全部会话树。按会话统计定向读取次数、重复发布、无效转正、误开归档和同轮收敛延迟，不留正文或请求载荷。

- 在 `cloud-activity`、`cloud-loaded-activity` 与 `cloud-client-data` 的测试中参数化两来源。覆盖 C/W 结构、无时间且无绑定、迟到时间、ID 不同、同轮新输出、分支编辑、假终态、明确错误、取消、异步移交和等待。增加仅 `Jv` 最终字段变化及原生回执晚于 DOM 的用例。
- 在 `cloud-observation`、`cloud-client-board`、`cloud-ledger` 和浏览器回归中覆盖首发与续聊、漏提示、超过 120 秒、离页后旧查询与淘汰、重开、重复通知、回执乱序、双窗口、人工决定、撤权、失效同键和新轮接管。分别断言管理列、执行标识、账本版本、发布次数及归档按钮和请求前复验。
- **尚需真机补验**　在专用登录环境从发送前同时观察两种来源的输入 ID、运行中流 ID、分支、原生回执、页面提示、查询事件、记录版本和上屏。对照普通终止、明确等待输入/批准、后台移交、长轮、切页、重启、双窗口与换账号。确认流完成记录的生成和清理时序，尤其是重试、同轮重新生成及上一轮回执残留。未验证这些前提时，不得把新的无时间路径作为已支持能力。

## 7. 用户体验建议

「执行状态未确认」作为技术诊断准确，**不适合用作普通用户唯一看到的解释**。尤其是卡片仍在「进行中」时，用户无法分辨正在生成、上次确认过运行和本次拿不到证据。建议在[卡片](../src/ui/card.tsx#L35)上用一句短提示解释当前证据，把管理列、执行事实和操作限制分开。只有运行时知道原因时才给出具体提示。

| 当前可证明的事实 | 建议呈现 |
| --- | --- |
| 同轮执行中 | 「正在生成回复」或「正在执行」。有人工决定时同时保留原列。 |
| 有最终回复，执行仍在核对 | 有可验证的本轮回复且补读进行中时显示「已收到回复，正在核对执行状态」。停止补读后改为「已收到回复，尚未确认本轮结束」。不显示成功或暗示仍在生成。 |
| 同轮已证实正常终止 | 自动管理归「待审阅」。有人工决定时保留其应有位置，可提示「本轮已结束」。如缺少归档所需时间，单独解释「归档前还需核对结束时间」。 |
| 明确等待用户输入或批准 | 显示「等待你回复」或「等待你批准」，按非终止阻塞处理，不开放归档。只有结构化等待证据才显示，不能从结尾问句推断。 |
| 缺少详情、仅有旧事实或存在冲突 | 「客户端尚未加载最新一轮」或「上次确认时正在执行，当前状态待核对」。仅有摘要时不承诺马上同步。若有冲突可说明「执行记录不一致，暂不能归档」。 |
| 断线或访问失效 | 客户端离线只显示离线提示并隐藏会话。当前身份已失去访问权则撤下旧数据。仍可发现但管理资格异常的单条按[恢复规则](../docs/product-principles.zh.md#connectivity-and-recovery)处理。 |

当前 `cloudExecution` 缺失本身无法区分这些原因。若后续采纳，需由运行时提供已核实的原因，不能由 UI 按列名、最后回复或计时器猜测。当时仅交付调查结果。

<a id="implementation"></a>

## 8. 实施和复验

本地候选 `0.9.96`（`4dbb7241`）已按第 6 节实现。Chat 先查同一最终消息的官方时间，无时间时只接纳本访问捕获、已受理输入和在途请求一致、最终节点已选中且独立结束回执复读一致的结果。Work 在没有匹配详情时可核对已绑定的正式分支。单纯缺读撤下当前资格，真实活动冲突持久记因。旧 W2 没有原因，重放同键不能消除失效。没有改动三个日用样本。

[候选验收和逐轮记录](chat-work-completion-fix-20261214.zh.md)列明变更、复现实验、读取成本与发布限制。自动回归及断网官方渲染器 34 轮均通过。专用登录环境不可用，尚未验收线上发送与原生权限，保留正式发布门槛。下方脚本保留用于重现修复前的反例，当前版本改用新报告中的命令。

## 附录　最小隔离复现

下列夹具固定两个来源各跑九次快照。依次验证运行、可见无时间、后台有时间但详情旧、前台恢复、离页再丢当前证据、详情追平、同键时间漂移、乐观输入冲突、同键重放。预期 `cloudExecution` 依次为 `in_progress / 空 / 空 / review / 空 / review / 空 / 空 / 空`。仅第 4、6 步具备模拟归档资格，不执行归档。`page` 只模拟可见分支的接入，不能验证真实 DOM 时序。

<details>
<summary>在隔离导出目录完成构建后，从该目录根运行。脚本只创建并清理自己的临时账本。</summary>

```sh
node --input-type=module <<'JS'
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { entry, workspace } from "./acceptance/session-directory.mjs"
import { cloudWorld } from "./dist/extensions/desktop/cloud.js"
import { cloudActivity, isLoadedCloudActivity } from "./dist/extensions/cloud-activity.js"
import {
  readLoadedCloudActivity,
  loadedBranchSignals,
} from "./dist/extensions/desktop/cloud-loaded-activity.js"
import { createBoardAuthority } from "./dist/runtime/board/authority/ports/host.js"
import { createCloudBoard } from "./dist/runtime/board/authority/ports/window.js"
import { saveCloudWorkspace } from "./dist/runtime/board/authority/storage.js"
const user = workspace("test"),
  { accountScope } = user,
  id = crypto.randomUUID(),
  u = crypto.randomUUID()
const base = { accountScope, states: { in_progress: 1, review: 1, blocked: 1 }, sessions: [] }
for (const mode of ["chat", "work"]) {
  const root = mkdtempSync(join(tmpdir(), "completion-"))
  try {
    saveCloudWorkspace(root, accountScope, true)
    const { cloud, storage } = createBoardAuthority(root, "desktop")
    const doc = {}
    const records = storage.get("codex-enhancer:cloud-board-records")
    const access = (input) => records(async () => user, input, undefined, doc)
    const row = entry(id, mode),
      hostId = "chatgpt:test:user"
    const catalog = {
      readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
      readPage: async (req) => {
        assert.equal(req.sourceHistory, false)
        return { entries: [{ ...row, hostId }], nextCursor: null }
      },
    }
    const reply = {
      id: crypto.randomUUID(),
      author: { role: "assistant" },
      channel: "final",
      recipient: "all",
      status: "finished_successfully",
      end_turn: true,
      content: { parts: ["ok"] },
      metadata: { is_complete: true, finish_details: { type: "stop" } },
      create_time: 15,
      update_time: null,
    }
    const old = {
      q: { parent: null, message: { id: crypto.randomUUID(), author: { role: "user" }, create_time: 2 } },
      r: { parent: "q", message: { ...reply, id: crypto.randomUUID(), create_time: 4, update_time: 8 } },
    }
    const mapping = {
      ...old,
      p: { parent: "r", message: { id: u, author: { role: "user" }, create_time: 10 } },
      a: { parent: "p", message: reply },
    }
    const detail = {
      conversation_id: id,
      conversation_origin: row.conversationOrigin,
      is_archived: false,
      update_time: 9,
      current_node: "r",
      mapping: old,
    }
    const scope = {
      get: (k) => k.value,
      queryClient: {
        getQueryCache: () => ({
          getAll: () => [
            {
              queryKey: ["chatgpt-conversation", id],
              state: { status: "success", fetchStatus: "idle", isInvalidated: false, data: detail },
            },
          ],
        }),
      },
    }
    const atoms = {
      jS: { value: id },
      Jv: { value: mapping },
      Od: { value: "p" },
      H: { value: true },
      iU: { value: null },
      fl: { value: true },
      xG: { value: false },
    }
    const loaded = () => readLoadedCloudActivity(scope, atoms, id)
    const visible = () => ({ id, activity: loaded() })
    let page = true
    const desktop = {
      cloud(cmd, owner) {
        const command = { ...owner, ...cmd, kind: "cloud" }
        const read = async () =>
          cloudWorld(
            command,
            scope,
            assert.fail,
            () => {},
            assert.fail,
            catalog,
            () => true,
            page ? visible : undefined,
            loadedBranchSignals(scope, atoms),
          )
        return cloud.desktop(command, read, doc)
      },
    }
    const board = createCloudBoard(desktop, { owner: () => user, load: access, save: access })
    let step = 0
    async function check(execution, archive = false, invalid = false) {
      const {
        sessions: [c],
      } = await board.snapshot(base, true, true)
      const r = (await access(accountScope))[c.id]
      step++
      assert.equal(c.state, step < 4 ? "in_progress" : "review")
      assert.equal(r.version, step < 4 ? 1 : step < 8 ? 2 : 3)
      assert.equal(r.execution.turnId, u)
      assert.deepEqual(
        [c.cloudManaged, c.cloudExecution, c.canArchive, !!r.cloudPhaseInvalidated],
        [true, execution, archive, invalid],
      )
      console.log(mode, c.state, c.cloudExecution ?? "-", c.canArchive, r.version, !!r.cloudPhaseInvalidated)
    }
    await check("in_progress")
    atoms.Od.value = "a"
    atoms.H.value = false
    const act = cloudActivity({ mapping, current_node: "a" }, false)
    assert.deepEqual(
      [act.phase.state, act.phase.terminal, act.phase.at, act.replyAt, loaded()],
      ["review", true, null, null, null],
    )
    await check(undefined)
    reply.update_time = 21
    page = false
    assert(isLoadedCloudActivity(loaded(), { turnId: u, terminal: true }))
    await check(undefined)
    page = true
    await check("review", true)
    page = false
    await check(undefined)
    Object.assign(detail, { update_time: 20, current_node: "a", mapping })
    await check("review", true)
    reply.update_time = 21.0001
    atoms.fl.value = false
    await check(undefined)
    reply.update_time = 21
    atoms.fl.value = true
    atoms.iU.value = u
    await check(undefined, false, true)
    atoms.iU.value = null
    await check(undefined, false, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
JS
```

</details>
