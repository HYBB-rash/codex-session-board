# 会话看板契约

[English](session-board.md) | 中文

## 桌面负责的数据

当前 Codex 窗口负责登录、宿主连接、项目、会话和原生侧栏分区。会话、TODO 交接和旧库导入共用[卡片 ID 编码](../../src/extensions/desktop/identity.ts)，以宿主和会话 ID 标识卡片。[桌面适配器](../../src/extensions/desktop/connection.ts)解码同一 ID，并区分逻辑分区及其宿主副本。[位置规则](../../src/extensions/placement.ts)将原生分区成员关系映射到看板列。

看板的「Codex 远程连接」打开当前窗口的原生连接设置。[连接入口](../../src/ui/controller.ts)

## 本地状态与公开操作

不同存储模式的提交归属、归档和恢复的丢回执处理见[看板记录与恢复](recovery.zh.md)。

看板通过[运行时存储适配器](../../src/runtime/board/storage.ts)保存自己的备注和栏目排序偏好。[归档台账](../../src/extensions/archive.ts)追踪单条会话的归档与恢复，并按宿主继续核对旧批次中已提交的会话。会话写入经由桌面连接执行。HTTP 和 MCP 共享操作定义及参数校验，CLI 通过同一个本地 HTTP 服务调用运行时。服务在需要时提供缓存读取。[操作定义](../../src/compat/operation-registry.ts) · [参数校验](../../src/compat/operations.ts) · [本地服务](../../src/compat/server.ts)

公开入口的操作清单、请求授权和离线范围见[兼容服务](../../src/compat/README.zh.md)。

任务、TODO 和优先级台账共用[宿主文件命名、读回和发布](../../src/extensions/task-store.ts)。各台账继续按自己的规则核对版本和写入回执。

<a id="column-sort"></a>

## 栏目排序

TODO 列在账号账本中独立保存排序方向。默认新更新的在前，也可按 TODO 记录的更新时间切换为旧的在前。调整优先级会保留该时间。[看板验收](../../acceptance/board-interaction.test.mjs)覆盖刷新和重开后保留时间方向与优先级显示偏好。

[排序偏好](../../src/extensions/column-sort.ts)定义公开请求、旧库投影和页面共用的值域与初始版本。菜单提交打开时的版本。多个当前版本的服务共用同一持久化文件和账号时，同一列的两个同版本请求至多成功一个。不同列共享排序表，也可能发生显式冲突；服务接收最新账本，原列版本仍有效时可以重试。写入边界见[账本契约](recovery.zh.md#ledger-writes)。[单服务及重开](../../acceptance/public-operations.test.mjs) · [独立服务和草稿](../../src/extensions/project-assignment.test.ts) · [独立进程](../../acceptance/shared-ledger.test.mjs) · [旧库回归](../../src/migration/legacy.test.ts)

## 优先级

[优先级台账](../../src/extensions/priority.ts)存放在所属主机的账号私有目录。清除优先级也写入一个版本，旧任务无记录时视为未设置。写入核对台账版本，用操作 ID 确认重试回执，并保留任务内容、备注、状态和更新时间。会话按同一宿主的持久化 TODO 交接记录查找优先级。已确认交接的会话与原 TODO 共用记录，确认独立的会话使用自己的记录。

桌面可从可管理的会话、草稿和可重试 TODO 的右下角打开[优先级浮层](../../src/ui/priority.tsx)。启动、核对或归列中的 TODO 和离线或归属待核实的卡片只展示可用的标签。独立网页与 MCP 看板可以查看和排序。每个入口的「按优先级排序」默认关闭，普通刷新保留选择。开启后，TODO 和会话都按高、中、低、未设置分组，组内沿用各自列所选的时间方向。[列排序](../../src/ui/sorting.ts)

## 会话卡片和落位

修改表单保存、自动移卡或标题重试前，读[输入、人工落位与标题](board-edits.zh.md)。

打开看板时，[筛选器](../../src/ui/browse/filters.tsx)显示全部主机、全部项目的活动会话。刷新数据时保留手动筛选，重新打开看板时回到总览。在总览中点击「新建会话」，[位置选择框](../../src/ui/connection/new/target.ts)预选本机默认工作区，可在打开输入页前改选主机或项目。

[共享会话卡片](../../src/ui/card.tsx)在标题下展示项目和侧边会话标签。已归档会话显示在[归档历史](../../src/ui/archive/ArchiveHistory.vue)。拖拽或编辑提交后，卡片留在最后已知位置，直到[保存流程](../../src/ui/edit/edits.ts)收到有效回执或刷新读到已确认的位置。用户通过卡片所在列判断落位。

桌面看板和独立网页的本机及 SSH 会话卡片在归档左边提供复制链接图标，未归列卡片也适用。[看板快照](../../src/extensions/service.ts)确认链接指定的主机和会话在当前连接上可读后才启用图标。仅有 Remote Control 备用路由可读时，SSH 链接仍不可用。缓存和待确认卡片保留禁用图标。浏览器无法写入时，[复制流程](../../src/ui/session-link.ts)选中完整链接供手动复制。

从 Codex 外打开链接时，由已运行的桌面端处理。SSH 链接使用目标桌面端已有的同 ID 连接。断线时由 Codex 提示连接状态，恢复后可重新点击原链接。

[侧边会话扫描](../../src/extensions/side-chat-scan.ts)保留唯一原生父会话或待确认的关系冲突。同一父会话的重复记录视为一致。根会话查找从已核对的直接父会话开始。

桌面看板和独立网页默认显示「进行中」，各自在本地存储中记住选择。[看板页面](../../src/ui/BoardPage.vue)在栏目跳转入口旁保留显示开关。顶部状态数量和匹配总数依据当前筛选，隐藏列时仍计入其中的会话。隐藏期间，「进行中」的数量以文本显示。会话照常更新，转入可见栏目且符合当前筛选时会重新显示。

在线桌面卡片打开[原生会话浮层](../../src/runtime/host.ts)。标题栏可将同一个会话展开到右侧内容区，左栏保留，看板隐藏但继续挂载。还原后关闭浮层可回到原卡片，保留看板筛选和滚动位置。宿主[路由订阅](../../src/extensions/desktop/conversation-route.ts)按实际打开的宿主和会话 ID 跟踪浮层。宿主切换会话或返回时，界面随宿主导航。缺少宿主标记或订阅时，浮层保留原关闭入口。展开期间丢失会话身份或布局标记时，直接显示宿主当前页面。独立网页的回复预览、桌面新建会话和 TODO 使用各自的入口。

<a id="native-overlay-focus"></a>

用户主动关闭原生浮层时，宿主可以把焦点交还卡片，卡片 DOM 已替换时按 ID 重新查找。若 `syncCardRoute` 发现原生路由已经离开目标，会调用 `closePage`，此时应尊重用户的新页面，不将焦点送回旧卡片。核对[窗口宿主](../../src/runtime/host.ts)、[路由测试](../../src/extensions/desktop/conversation-route.test.ts)和[替换卡片节点的挂载夹具](../../acceptance/verify-host-mount.mjs)。

## 项目管理

[项目管理服务](../../src/extensions/project-management.ts)经当前窗口更新原生项目目录和目标 App Server，读回后才确认完成。看板按账号保留原生项目 ID、目标项目 ID 和待核对操作。SSH 和 Remote Control 交叉读回同一项目与成员会话后复用看板身份。仅有 Remote Control 时可以读取及关联原生入口，远端项目写入需要同源 SSH。远端删除只在原 ID 确认消失后同步移除仍匹配的原生入口。

[看板服务](../../src/extensions/service.ts)用同一个目录确认结果选择路由、标记项目缓存和校验新建会话。确认要求当前连接已成功读回目录。

主动提交和后台核对成功时，都将原生目录与目标主机的回执写入同一条完成记录。

项目管理默认关闭。使用隔离配置验收时，在看板状态目录的 `session-board/config.json` 设置 `"projectManagement": true`。回退时将该值设为 `false`，保留 `session-board/project-journal.json` 供后续核对。正式发布须完成两种连接及原生入口的现场验收。

## TODO 启动校验

创建会话前，[TODO 启动服务](../../src/extensions/todo/service.ts)核对执行主机、项目和工作目录，并准备已保存的附件及显式选择的技能。[TODO 台账](../../src/extensions/todo/store.ts)对解码后的附件字节进行摘要校验，与账户作用域和迁移确认共用 [SHA-256 实现](../../src/extensions/encoding.ts)。行内文件引用随正文保留原路径和行号，文件可读性及行号是否有效由执行中的会话判断。

卡片改选只在当前窗口暂存，刷新会放弃未提交的选择。旧卡沿用已存模型，缺失项跟随主机；显式标准与跟随分别保存。运行时，[启动认领](../../src/extensions/todo/run-claim.ts)将选择与操作 ID 一次发布到所见版本的下一个序号。两个窗口只有发布成功的一方可以启动；同一请求重放读回原认领。编辑器保存保留已提交的速度。

[运行选项](../../src/extensions/todo/selection.ts)从目标连接分页读取模型，再结合目录配置、策略和可核对的档位生成菜单。工作树准备完成后按最终目录重新校验。[首轮准备](../../src/extensions/todo/execution.ts)核对建会话回执中的项目、目录、模型和显式速度，再按实际模型检查编辑器强度。显式速度随建会话和首轮分别发送。可归属的设置通知补充首轮实际值，缺少通知仍可凭轮次回执归列。

明确未发或宿主明确拒绝后可以改选重试。优先回填宿主已确认的完整模型与速度，否则回填当时提交的整组选择。首轮可能已发且缺少回执时，卡片保持待核对，锁住运行和删除。恢复只到原主机、原会话按用户消息 ID 查历史，命中后继续归列。

模型和速度共同确定[本次选择](../../src/extensions/todo/types.ts)。页面重用运行请求、宿主核对重放、首轮观察去重都比较这两个值，各自继续核对卡片版本、操作 ID 或轮次。断线使该次选项读取失效，保留卡片内的选择草稿。同一张卡重连后，旧回执不能覆盖新选项。[断线期间的迟到回执](../../src/ui/todo-run-settings.test.ts)

## TODO 删除

[TODO 服务](../../src/extensions/todo/service.ts)从所属主机读回最新记录后，只允许删除草稿或可重试运行的 TODO。删除、编辑和启动认领竞争 [TODO 台账](../../src/extensions/todo/store.ts)分配的同一个后续序号。删除回执丢失后，看板先从所属主机核实，确认删除后再移除卡片。删除只为该 TODO 写入终态标记，原生会话、工作树和共享附件继续由原有流程管理。旧版客户端读到终态后也会隐藏卡片。
