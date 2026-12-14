# 会话看板契约

[English](session-board.md) | 中文

## 桌面负责的数据

同一个会话 ID 可属于不同 Codex 账本。项目归属只能找到配对候选。Remote Control 缺少真实宿主的写入与重放证据，仅用于发现和已核实的读取。未配对的活动会话在宿主模式下进入恢复区，归档正文仍可按目录核对后读取。SSH 独立核对管理资格。[路由准入](../../src/extensions/service.ts) · [产品能力边界](../product-principles.zh.md#connectivity-and-recovery) · [取证范围](../../acceptance/cross-route-authority.zh.md)

本机与 SSH 在同一账号下仍可能持有相同标识的独立副本。标识相同时，SSH 必须在后台观察和管理写入前读回本机刚写入的随机内容。证明绑定两端的连接代次。发布前任一端换代时，暂停该 SSH 路由，重新核对共享目录和已确认版本的内容。不同标识的宿主各自核对。两端都发现的同源会话采用本机身份，仍接收已核实 SSH 路由的执行事实。只有 SSH 发现的会话仍由 SSH 管理。Remote Control 只读取已存在的标识和本机或 SSH 的临时探针。只有当前两端均确认的同源会话才复用已核实路径的卡片。[共享账本证明](../../src/extensions/session-authority/task-store.ts) · [合并与隔离回归](../../src/extensions/discovery.test.ts)

<a id="client-data"></a>

## Chat 和 Work 的客户端数据

[窗口入口](../../src/runtime/board/authority/ports/window.ts)让看板和侧栏共用一次工作区访问。后台观察和手动刷新只检查本机目录、已加载的查询缓存和原生消息分支。显式同步单独遍历官方目录，按访问范围保存进度。重启恢复本地摘要，操作前复验目标和当前访问。登录变化或窗口替换会使旧访问失效。客户端报告离线时隐藏该来源的会话，账本保留。[看板](../../src/runtime/board/authority/cloud-board.ts)

[主动同步](../../src/runtime/board/authority/cloud-history-sync.ts)按工作区独占进度。每次[原生目录请求](../../src/extensions/desktop/cloud-history.ts)返回后重验访问，先合并已确认的一页，再推进断点。进程退出可能导致重读上一页。目录重排也可能造成跨页遗漏，因此末页只证明走完了本次遍历。[目录存储](../../src/runtime/board/authority/cloud-catalog-store.ts)与人工决定独立，明确撤回的身份不能靠旧缓存重新出现。断点损坏只影响续传，目录损坏时保留原件，拒绝覆盖。[中断与重放回归](../../src/runtime/board/authority/cloud-history-sync.test.ts)

[被动订阅](../../src/extensions/desktop/cloud-passive.ts)绑定窗口文档和访问代次。常规通知合并后核对本机目录。短暂请求与移交另行触发定向回读。未收到通知时仍低频检查目录版本。相同版本只复用目录摘要，消息树由客户端自行淘汰。访问有效但本机目录尚未就绪时，可显示安装内已同步的摘要。

[本机目录读取](../../src/extensions/desktop/cloud-client-catalog.ts)按当前账号和用户选择来源，核对分页前后的版本。历史补查可能触发原生同步，读取时显式关闭。本机末页不能证明云端完整。已确认的目录身份持久保留，缺页本身不能证明归档或删除。

游标绑定主机、筛选和排序，不能固定整个读取期间的数据。版本变化时从首页重新核对一次。只有旧批返回的身份或最终版本不明的身份只提供恢复摘要。版本稳定但翻页中断时，已读记录仍能逐条核对，缺失项保留上次可靠身份。分页故障与本机同步未完成分别提示。见[验证边界](../../acceptance/session-directory.zh.md#分页中断与版本变化)。

客户端把工作区与用户编码进主机键。这个来源内的会话 ID 对应一个原生路由和[安装内卡片键](../../src/extensions/desktop/identity.ts)。分页位置和所属项目都可能改变。来源一致的重复摘要使用较新的记录，等时摘要矛盾时暂停该条管理。Chat 和 Work 标记相斥时，无法证明同源，也无法用现有路由分别寻址，两条都不能据此建卡或写入。见[目录回归](../../acceptance/session-directory.test.mjs)。

同一键在不同刷新中也可能出现相斥来源。窗口核对上次目录和已受理的首发，新管理写入随原版本保存来源，重启后可在[账本](../../src/extensions/records.ts)中核对。目录发现只更新摘要。缺来源的旧记录保留在原处，按身份冲突隔离。相同 ID、标题或当前来源无法证明旧记录的来源。

有些查询键不含工作区。活动身份来自经核实的当前工作区目录。使用缓存详情时，还需本机目录核对来源、项目、时间和归档标记。项目名称限于目录已关联的项目。当前页面的原生消息分支可能比详情缓存更新。[主页面](navigation.zh.md)保留草稿 ID 时，客户端映射、选中节点、轮次阶段和时间都要与正式会话相符。新输入使原选择过期。离开页面后，已核实的在途输入仍可在[本次访问的绑定](../../src/extensions/desktop/cloud-bound-turns.ts)内定向核对。旧详情不能授权。缺少绑定时保留账本，等待有效读回。[缓存关联](../../src/extensions/desktop/cloud-client-data.ts) · [原生分支](../../src/extensions/desktop/cloud-loaded-activity.ts)

消息送达、请求完成和整轮终止可能发生在不同时间。[待答问题或批准](../../src/extensions/cloud-requests.ts)可以迟于成功回复。原请求收尾后，仍在本次访问中绑定的尝试与选中输出匹配时，继续订阅原位更新。同轮同消息的待答证据可以纠正先前的终态或中止无时间复读。自动管理转到已阻塞，人工决定保留。详情与当前树不同步时，只把相符消息的待答证据用于纠正。[跨窗口与归档回归](../../acceptance/cloud-obligations.test.mjs)

消息可以在原位丢失请求字段。账本按本轮保留请求、消息和题目标识，直到核实终态或后继轮次接管。答复内容不入账。生成恢复、流结束和重放成功都不能代替处理回执。选中路径应覆盖全部问题或对应批准，回执须在请求之后，正常结果须在回执之后。原请求已关闭且仍持有绑定时，核对[后继请求](../../src/extensions/desktop/cloud-stream.ts)的新尝试、在途选中输出和结束回执，仍需官方结束时间。

[选中输出](../../src/extensions/desktop/cloud-bound-turns.ts)的标志可能在两次目录核对之间消失。订阅在原位更新时核对会话、来源、项目、受理输入、尝试、请求和分支。保留本次绑定内不同请求的标识。新确认的等待或移交立即通知[主进程](../../src/runtime/board/authority/cloud-host.ts)回读该窗口，通知只指定会话。主进程核对工作区访问和目录身份，沿用安装内账本。相同安装和工作区的目录及账本读写先等[在途核对](../../src/runtime/board/authority/cloud-blockers.ts)，归档提交只等目标会话。窗口或权威对象重建可复用已提交的记录。进程退出会丢失尚在内存中的核对，普通成功回复无法重建从未落盘的短暂事实。[竞争与强退回归](../../acceptance/cloud-blocker-race.test.mjs)

窗口首次订阅时，请求可能已经在执行，选中节点也可能已经是部分回复。此时可以[观察移交](../../acceptance/chat-work-late-handoff.test.mjs)，仍须保留无时间终态所需的起点约束。订阅与完整核对共用选中输出的归属检查。同一尝试的输出可以原位更新或沿原路径继续，换分支、重放旧节点或换尝试均不能沿用原证据。原请求收尾后，迟到标志还须与在途观察过的输出和该请求的结束回执相符。若另一窗口已将同轮同消息的成功写为待审阅，[账本](../../src/extensions/lifecycle.ts)纠正执行事实，自动管理回到进行中，人工选择保留。客户端在发布消息树之前合并掉的变化无法由订阅还原。

用户等待与后台移交分别核对。全部请求有匹配回执且同轮恢复生成时，自动管理回到进行中，撤下已处理的提示。原请求结束和移交标志消失均不能证明后继任务已结束。现有证据只能让选中路径上可核实的后继轮次接管。等待与移交可改变管理记录版本。旧点击失效，新点击仍按客户端资格处理。[双入口对照](../../acceptance/chat-work-review.test.mjs)

受理新请求时，窗口只记下当时已有的节点标识，不保存正文。即使稍后重新选中，已有节点也不能证明新请求完成。无时间判断还要核实本次尝试标识有效且未变化。缺少官方结束时间时，必须在输入已受理且仍在执行时建立[请求关联](../../src/extensions/desktop/cloud-stream.ts)，核对同一请求的结束回执与选中终态，排除等待、移交和冲突，再复读确认。完成与归档资格分别核实。同键补时保留人工决定。即使旧回复首次读回就带时间，更新时间也不能证明执行晚于人工决定。核对后继输入及其起点时，无须知道它何时结束。换代后不可从残留回执重新建立关联。[隔离验证和登录限制](../../acceptance/chat-work-completion-fix-20261214.zh.md)

部分 Chat 和 Work 成功回复省略完整性标志、停止详情或更新时间属性。仅当[当前窗口](../../src/extensions/desktop/world.ts)已加载可唯一识别的原生分支与严格消息判定，且判定命中同一输入下新选中的成功回复时，才允许这些字段缺省。显式矛盾、原生判断不可用、缺少消息流标记或中途失去证据时，不凭缺省字段确认。两次核验间出现反证须重新开始复读。不会主动加载模块或拉取云端详情。

活动身份支持本地编辑。[恢复区](../product-principles.zh.md#connectivity-and-recovery)只隔离影响管理的异常。当前执行凭据单独核对。临时缺读暂停当前资格。已确认的终态与原生活动冲突时，账本记下失效及原因。重放同一终态不能重新授权，新阶段按[顺序规则](../../src/extensions/lifecycle.ts)核对。窗口只传递状态摘要，归档阅读器按需取已加载的正文。[投影回归](../../src/runtime/board/authority/cloud-client-board.test.ts) · [凭据](recovery.zh.md) · [覆盖率与限制](../../acceptance/cloud-management.zh.md)

用户明确发起的改名、归档和恢复交由[客户端原生操作](../../src/extensions/desktop/cloud-native-actions.ts)执行。[官方反馈操作](../../src/extensions/desktop/cloud-archive.ts)接管撤销、提示与当前会话导航。调用前核对归属、临时会话、项目锁及并发状态。原生动作本身可以联网。同轮重新生成可能保留相同的时间。归档确认绑定卡片版本与原选择。有时间的终态还须核对轮次、消息、结果和结束时间，其余选择比较会话快照。[派发前](../../src/extensions/desktop/cloud-mutation.ts)逐项重验，原生明确确认后记录结果。改名和恢复须读回相符结果。原生项目菜单可能加载权限，移动项目留在原生界面。

<a id="cloud-archive-recovery"></a>

仅余安装内摘要时，只核对所选会话的身份、权限和摘要。归档或恢复结果不明时跨窗口、重启保留[写入凭据](../../src/runtime/board/authority/cloud-write-journal.ts)，不按时间过期或重发。单次读到相反状态可能只是派发前的旧值。

[原生撤销成功回调](../../src/extensions/desktop/cloud-archive.ts)在原窗口关联本次操作。通知只触发读取。若写入仍在返回途中，等写端结束后再核对。重新读取活动会话前后须核实同一账号、访问代次、来源、目标与凭据，并确认原生操作空闲。读取失败可在刷新时再核对。取得同一未决凭据的写入权后，先提交核实过的目录项，再结清意图。其他窗口可解除对应的待核对状态，保留当前有效的管理决定。[双入口回归](../../acceptance/archive-undo-receipt.test.mjs)

回执或通知丢失时，可[从头同步历史会话](../../src/runtime/board/authority/cloud-archive-sync.ts)。完整读完活动与归档两份列表后，须有唯一匹配记录且没有写端占用。若结果与原意图相反，还须在查询前确认这次原生操作已结束且客户端对该目标空闲，或核实官方应用已在此后重新启动。必要时等任务可安全退出，完全退出应用，在同一账号和工作区重新以增强模式打开，再从头同步。旧版凭据按原重试时间减去原延迟还原派发时间，与启动时间比较。缺项、冲突或读取不完整时继续待核对。相同时间戳的被动分页不能翻转已确认的结果。[恢复回归](../../acceptance/archive-reconciliation.test.mjs)

归档历史合并当前账号已确认的目录与已加载归档页。活动与归档记录冲突时暂停管理。只有与归档记录匹配的已加载详情才提供[只读正文](../../src/ui/archive/ArchiveHistory.vue)。Codex 继续独立核对目录和正文。[隔离验证与真实登录窗口的覆盖范围](../../acceptance/cloud-client-probe-20261212.zh.md)

<a id="column-sort"></a>

## 栏目排序

打开历史会话也可能推进 Codex 目录的更新时间，因此旧 `updated_at` 偏好按创建时间解释，保留原方向和版本。最近对话更新以可见主会话的完整回复为准。列内混合使用已确认回复时间和临时创建时间会使卡片来回跳动，所以整列等所选范围核对完再切换。偏好写入与其他账本操作的竞争见[写入边界](recovery.zh.md#ledger-writes)。[兼容投影](../../src/extensions/column-sort.ts) · [回复时间读取](../../src/extensions/reply-sort.ts) · [整列切换回归](../../acceptance/board-interaction.test.mjs)

Chat 和 Work 排序使用客户端已经确认的回复时间。排序、查找和重新核对均不触发云端补读。[窗口读取回归](../../src/runtime/board/authority/cloud-client-board.test.ts)

<a id="native-overlay-focus"></a>

## 浮层关闭后的焦点

用户关闭看板打开的浮层时，焦点回到原卡片，卡片已重建时按身份寻找当前节点。原生导航主动换页时，焦点归目的地所有，避免旧看板夺回焦点。[导航与布局](navigation.zh.md) · [替换节点回归](../../acceptance/verify-host-mount.mjs)

## 复核、优先级和旧输入

[通知](../../src/runtime/board/observation.ts)合并同一窗口的变化。核对开始时取走当前批，期间收到的变化留给下一批。目录发现、执行中复查、失败退避和历史轮转各有用途。更新时间相同的两轮仍须按原生历史排序。断线撤销当前身份，筛选和翻页保留授权范围。[跨主机回归](../../src/extensions/discovery.test.ts)

目录时间和已读位置都可能在同秒换轮后保持不变，其他执行实例也可能不通知当前窗口。已确认且无变化的历史沿用有界轮转，到期读取最新一轮摘要，输入、结果或顺序变化时完整复核。中断还需核对持久边界。最后一次详情读取后重查最新轮次，避免提交核对期间已过期的阶段。最后一读与写入仍非原子，保留写后通知和独立抽查。验证见[同秒竞争](../../acceptance/history/freshness.test.mjs)和[漏报](../../acceptance/history/observation.test.mjs)。

[会话优先级](../../src/extensions/session-authority/priority.ts)只使用所属主机的会话键。未交接的旧优先级库需要先核实范围，完成交接后仅隔离冲突记录。旧首发按所属主机、会话、客户端消息 ID 和已确认版本[单独核对](../../scripts/session-retirement.md)。任何不确定的首发都保留为未决，不自动重发或操作工作树。
