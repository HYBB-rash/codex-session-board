# 会话看板契约

[English](session-board.md) | 中文

## 桌面负责的数据

同一个会话 ID 可属于不同 Codex 数据目录。会话可从已核实的同源备用路由打开。任务状态写入要求当前连接确认目标台账，远端项目写入还要求同源 SSH。读取和打开成功只证明该路由有读取权限。[宿主与会话身份](../../src/extensions/desktop/identity.ts) · [项目目录](../../src/extensions/project-management.ts) · [公开入口授权](../../src/compat/README.zh.md#public-access)

## 云端目录与写入确认

App 工作区的缓存与目录分页可能落后于单条详情和写入回执。合并结果时要保留读取期间确认的更新，目录缺页时无法从未列出推断删除。窗口共享读取或协调写入前须先确认自身工作区。各窗口的后台观察可共用同一会话仍在进行的详情读取。写入使共享的读取失效，用户操作需要的详情则单独读取。App 的详情、历史、项目或目录读取遇到限流后，同一工作区的这些读取共用一个恢复时间。其他窗口稍后遇到暂停时沿用已有时间。写入待核对时先逐条读回，避免旧目录或重试覆盖用户在 App 中已完成的变更。[工作区读写](../../src/runtime/board/cloud-host.ts) · [云端观察](../../src/runtime/board/cloud-observation.ts) · [写入台账](../../src/runtime/board/cloud-write-journal.ts)

原生界面的新轮次提示可以早于 App 详情就绪，用来加快读回。提交读回和后台发现可独立推进，共用工作区的限流时间。各窗口限制并发观察，同一会话同时只读一次详情。活动历史首页发现变更时，可以使用空闲的详情名额，与其他会话共用当轮额度。常规详情读取和两轮之间对运行中会话的复查也可各用一个名额。App 内存中的终态可以在详情等待期间独立读回。读回后按会话协调状态写入，依照最新提示和已确认的阶段核对迟到详情。浮层关闭后仍可能有待核对的观察。重开时，即使目录缓存缺失，也可按当前工作区已保存的自动运行阶段核对详情。卡片资料以 App 回执为准。目录完整后，继续核对已列出或仍有冲突的会话。[会话观察](../../src/runtime/board/cloud-observation.ts)

同一工作区内，App 已加载的可见会话分支可以确认轮次正在运行或已完成。如果 App 已预先显示该轮用户消息，看板会短暂等待 App 确认发送。路由或工作区变更会结束等待。快速回复和补渲染的历史在界面上可能相同，因此新出现的完结回复只检查 App 内存。确认新轮次须有 App 已确认的用户消息，且开始时间晚于已知的上一轮阶段。已确认完结可直接发布回复时间，稍后读取详情时仍会核对同一轮次。改名、归档和恢复需要各自的目录或写入回执。[原生状态读回](../../src/extensions/desktop/cloud-loaded-activity.ts)

从看板新建的 Chat 或 Work 在 App 为草稿分配正式会话 ID 后便可显示。目录或详情尚未收录时，卡片沿用新建入口的来源和项目，并接受按会话 ID 保存的看板备注。原生目录或详情接替标题等信息时沿用同一张卡片。目录缓存和云端写入只使用已核对的会话信息。[草稿提交回执](../../src/extensions/desktop/cloud-composer.ts) · [看板接收](../../src/runtime/board/cloud-board.ts)

App 仍能核对草稿与正式会话的对应关系时，首轮可以从同一工作区的消息缓存读回。首条消息仍在等待确认时继续观察，读到实际运行或完结才自动归列。随后用同一轮次核对详情，避免旧结果覆盖已确认状态。关闭输入浮层后仍可读回 App 保留的首轮消息。[首轮读回](../../src/extensions/desktop/cloud-loaded-activity.ts) · [观察时序](../../src/runtime/board/cloud-observation.ts)

App 界面的结束标记也可能出现在失败或状态切换时。已观察的运行轮次出现模糊的结束标记后，先检查 App 内存是否有同轮次的明确终态。确认中断或失败后可归到已阻塞，回复排序继续使用上一次成功回复的时间。[终态判断](../../src/extensions/cloud-activity.ts) · [界面提示](../../src/extensions/desktop/cloud-turn-watch.ts)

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
