# 会话看板契约

[English](session-board.md) | 中文

## 桌面负责的数据

同一个会话 ID 可属于不同 Codex 台账。项目归属只能找到配对候选。宿主任务模式须从 Remote Control 读到 SSH 所属账本的同一标识，才合并会话路由。缺少证据时，暂停该候选路由的任务管理，SSH 资格独立判断。打开和远端项目写入各自核对权限。[账本核对](../../src/extensions/session-authority/task-store.ts) · [产品能力边界](../product-principles.zh.md#connectivity-and-recovery)

本机与 SSH 可以指向同一处账本目录，也可能各自持有带相同标识的副本。宿主任务模式要求 SSH 读回本机写入的临时随机探针，证明当前连接共享同一账本。两条路由都发现的会话采用本机身份，只有 SSH 发现的会话仍由 SSH 管理。归并后的会话继续接收已核实 SSH 路由提供的执行事实。[共享账本证明](../../src/extensions/session-authority/task-store.ts) · [合并与隔离回归](../../src/extensions/discovery.test.ts)

## 云端目录与写入确认

宿主核对原工作区访问仍有效后，保存完整扫描结果。窗口可读取缓存，并维护各自的展示投影。合并保留扫描期间确认的更新，目录缺页时无法从未列出推断删除。窗口确认自身工作区后可共享同一会话的后台读取。写入使共享读取失效，用户操作需要的详情单独读取。App 的详情、历史、项目或目录读取遇到限流后，同一工作区的这些读取共用一个恢复时间。结果不明的写入先逐条读回再重试，App 可能已应用变更。[工作区读写](../../src/runtime/board/authority/cloud-host.ts) · [云端观察](../../src/runtime/board/cloud-observation.ts) · [写入台账](../../src/runtime/board/authority/cloud-write-journal.ts)

启动时首次读取活动历史首页失败，后续看板刷新可以按活动历史的既有间隔重试首页。首页和完整目录独立推进，共用工作区的限流状态。完整目录先返回时，迟到的首页不会覆盖它。[启动读取](../../src/runtime/board/authority/cloud-board.ts)

限流到期后，完整目录扫描要等工作区完成一次新的 App 读取。现有活动或详情读取可以确认恢复。需要单独核对时，扫描先读活动历史首页，沿用工作区已有的同页请求。限流前发出的读取不能确认恢复。[目录调度](../../src/runtime/board/cloud-catalog-refresh.ts)

主进程可为已核实的工作区暂存中断的扫描和已完成的第一轮。按偏移量继续前，先重读最后一页。该页边界有变化时，从头读取这份列表。项目阶段中断时可沿用已完成的两份历史列表，再重新读取项目。写入会使这项进度失效，完整目录仍需要两轮独立核对。[目录读取](../../src/extensions/cloud-directory.ts) · [目录对账](../../src/runtime/board/cloud-catalog.ts)

后台窗口在同一轮询间隔内可共用旧历史页的回执，活动与归档按页分别核对，接收窗口仍需确认当前工作区。手动分页沿用较短的回执有效期，写入会使旧回执失效。

原生界面的新轮次提示可以早于 App 详情就绪，用来加快读回。提交读回和后台发现可独立推进，共用工作区的限流时间。各窗口限制并发观察，同一会话同时只读一次详情。活动历史首页发现变更时，可以使用空闲的详情名额，与其他会话共用当轮额度。常规详情读取和两轮之间对运行中会话的复查也可各用一个名额。App 内存中的终态可以在详情等待期间独立读回。读回后按会话协调状态写入，依照最新提示和已确认的阶段核对迟到详情。浮层关闭后仍可能有待核对的观察。重开时，即使目录缓存缺失，也可按当前工作区已保存的自动运行阶段核对详情。卡片资料以 App 回执为准。目录完整后，继续核对已列出或仍有冲突的会话。对自动归入进行中的卡片，App 消息分支能将另一轮排在上次确认阶段之后时，可依据该轮终态更新归列，包括看板关闭期间完成的轮次。[会话观察](../../src/runtime/board/cloud-observation.ts)

同一工作区内，App 已加载的可见会话分支可以确认轮次正在运行或已完成。如果 App 已预先显示该轮用户消息，看板会短暂等待 App 确认发送。路由或工作区变更会结束等待。快速回复和补渲染的历史在界面上可能相同，因此新出现的完结回复只检查 App 内存。新轮次需要 App 确认的用户消息。已有阶段时，当前分支的原生祖先必须包含先前确认的输入，以及可识别的先前终态消息。已确认完结可直接发布回复时间，稍后读取详情时仍会核对同一轮次。改名、归档和恢复需要各自的目录或写入回执。[原生状态读回](../../src/extensions/desktop/cloud-loaded-activity.ts)

App 已确认轮次结束时，卡片应同时显示新的归列和归档可用状态。手动放入进行中的卡片，仍按已观测的运行状态判断能否归档。归档前再由 App 读取最后一轮。已知轮次以输入 ID 和结束时间核对，区分目录时间变化、重新生成和新输入。[归档前核对](../../src/extensions/desktop/cloud-mutation.ts)

新建 Chat 或 Work 时，项目选择承接看板的项目筛选。在两个云端类型之间切换时保留所选项目，打开草稿前沿用 App 的项目核对。从看板新建的 Chat 或 Work 在 App 为草稿分配正式会话 ID 后便可显示。目录或详情尚未收录时，卡片沿用新建入口的来源和项目，并接受按会话 ID 保存的看板备注。原生目录或详情接替标题等信息时沿用同一张卡片。目录缓存和云端写入只使用已核对的会话信息。[草稿提交回执](../../src/extensions/desktop/cloud-composer.ts) · [看板接收](../../src/runtime/board/authority/cloud-board.ts)

App 仍能核对草稿与正式会话的对应关系时，首轮可以从同一工作区的消息缓存读回。首条消息仍在等待确认时继续观察，读到实际运行或完结才自动归列。随后用同一轮次核对详情，避免旧结果覆盖已确认状态。关闭输入浮层后仍可读回 App 保留的首轮消息。[首轮读回](../../src/extensions/desktop/cloud-loaded-activity.ts) · [观察时序](../../src/runtime/board/cloud-observation.ts)

App 界面的结束标记也可能出现在失败或状态切换时。已观察的运行轮次出现模糊的结束标记后，先检查 App 内存是否有同轮次的明确终态。已确认的失败可进入已阻塞，无归因的最新中断需要继续核对。回复排序沿用上一次成功回复的时间。[终态判断](../../src/extensions/cloud-activity.ts) · [界面提示](../../src/extensions/desktop/cloud-turn-watch.ts)

调整已有云端会话的项目时，看板使用 App 原生菜单允许的目标，含 App 允许时移出项目。发送前重新核对会话当前的项目和目标资格。项目以 App 确认的会话回执为准，用于同步其他窗口和目录缓存。

返回同一工作区会开启一次新的访问，即使账号和会话相同。原生变更及项目目标选择沿用卡片取得时的访问代次。待确认的卡片投影随该次访问失效。已发出的 App 写入仍可完成，新访问通过原生读回核对结果。[云端看板](../../src/runtime/board/authority/cloud-board.ts) · [卡片投影](../../src/ui/session-changes.ts)

近期结果采用写入回执，归档列表则可能仍在分页。回执指向的条目尚未列出时，看板向当前 App 工作区按会话 ID 核对，沿用同一卡片和备注。迟到的旧目录不能覆盖这次读回。[归档定位](../../src/runtime/board/authority/cloud-board.ts) · [界面回归](../../acceptance/board-interaction.test.mjs)

App 归档列表仅提供归档标记时，主进程记录从看板发起的归档得到确认的时间。即使首次完整目录尚未读完，重开后也能读回确认时间。确认恢复后清除先前的确认时间。历史按工作区和会话关联回执，归档时间未知的云端条目按 App 的更新时间排序。[归档回执](../../src/runtime/board/authority/cloud-catalog-store.ts) · [归档历史](../../src/ui/archive/ArchiveHistory.vue)

App 的归档会话路由仍可能提供可编辑输入框。三种来源从看板打开归档时共用历史阅读器。Chat 和 Work 通过 App 的同一份详情核对归档标记和会话文本。Codex 的会话正文与目录分开读取，返回正文前再次核对当前目录，处理读取期间发生的归档或恢复。阅读结束后恢复历史列表位置和焦点。[App 归档读取](../../src/extensions/desktop/cloud.ts) · [Codex 读取](../../src/extensions/service.ts) · [历史阅读器](../../src/ui/archive/ArchiveHistory.vue)

<a id="column-sort"></a>

## 栏目排序

打开历史会话也可能推进 Codex 目录的更新时间，因此旧 `updated_at` 偏好按创建时间解释，保留原方向和版本。最近对话更新以可见主会话的完整回复为准。列内混合使用已确认回复时间和临时创建时间会使卡片来回跳动，所以整列等所选范围核对完再切换。偏好写入与其他账本操作的竞争见[写入边界](recovery.zh.md#ledger-writes)。[兼容投影](../../src/extensions/column-sort.ts) · [回复时间读取](../../src/extensions/reply-sort.ts) · [整列切换回归](../../acceptance/board-interaction.test.mjs)

云端排序补查缺失的回复时间，并复用已确认的时间或无回复结果。目录变化和正在进行的轮次由会话观察跟踪，避免内容未变的栏目反复请求详情，占用其他 App 操作所需的读取额度。[云端详情调度](../../src/runtime/board/cloud-observation.ts)

<a id="native-overlay-focus"></a>

## 浮层关闭后的焦点

用户关闭看板打开的浮层时，焦点回到原卡片，卡片已重建时按身份寻找当前节点。原生导航主动换页时，焦点归目的地所有，避免旧看板夺回焦点。[导航与布局](navigation.zh.md) · [替换节点回归](../../acceptance/verify-host-mount.mjs)

## TODO 启动校验

原生编辑器使用用户登记的路径，执行需要目标主机解析后的工作目录。两种路径在默认工作区或符号链接项目下可以不同。模型、推理强度和显式速度要按最终执行目标复核，尤其是创建会话时宿主改用了另一个模型的情况。[启动服务](../../src/extensions/todo/service.ts) · [首轮准备](../../src/extensions/todo/execution.ts)

创建会话成功只确认了执行容器。首轮可能已发却丢回执时，需要在原主机和原会话按用户消息 ID 核对，才能决定 TODO 是否完成交接。此时重跑可能重复发送，删除会丢失核对依据。[启动认领](../../src/extensions/todo/run-claim.ts) · [启动与恢复回归](../../src/extensions/todo/service.test.ts)
