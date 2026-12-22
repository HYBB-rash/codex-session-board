# Codex Enhancer 全产品功能审计 · 2026-12-14

**暂缓按完整管理范围上线。已确认 P0 六项、P1 四项。** 最高风险是正在运行的同一轮被另一进程判成终止，随后取得归档资格。第二个风险是下线 TODO 时丢掉真实会话的优先级、待核对首发和普通启动器能力。建议先锁定反例，同步准备数据保全，再改终态判断和拆分 TODO。批次、迁移、回退及放行条件见[集中修正计划](product-convergence-plan-20261214.zh.md)。

取证日按上海时间。产品包 `0.9.26`，本地 `main` 取样 `151c5deefdabf150913a7f1603d8e1ca16fca108`。审计中主线更新至 [事件调查](codex-events-20261214.zh.md) `a4f59652`，补入 `369c8deb` 的[事件材料](../docs/research/codex-events-20261214/receipts/)，已复核。与材料受验提交 `1e7983ad` 比较，相关产品源码、构建脚本和包版本相同。只使用固定提交和隔离数据，未检查用户私人会话、未改变产品、配置或安装。文中行号按此代码基线。

## 判定和阅读方法

- 唯一规范为[产品原则](../docs/product-principles.zh.md)，§1 至 §8 表示原章节。逐节对读[英文版](../docs/product-principles.md)，含生命周期表、Chat / Work 特例、并发、离线和交互。操作性规则一致。§2 中文限定既有待办“本轮”未重新定义，英文写在定义之外，时间范围略不同。两版都未写本次明确的移除决定。按负责人本轮指令执行退役规划，实施时成对消除旧范围句。未改原则。
- [基础路线图](https://chatgpt.com/library?file_id=libfile_fde3_f-897a0a72520c81918dcfb0c1ac1d408d_267c983cd98481919ae85b6c3039f7e6&account_id=personal) `codex-enhancer-foundation-roadmap.zh.md` 版本 0，逐项核对工作 0–4、UI-1–3。沿用依赖和证据要求。§1 的窗口三选项不用于识别来源，第 6 条不可移卡的限制按当前 §3 分源适用，Chat / Work 可人工选四态。§7 空进度表早于本轮证据。保留原件，增量状态见下文。
- 按入口、实际操作、判定权、可见结果、失败路径和退出路径分行。共享实现合并，不同权限或结果分列。功能表最后一栏给出**是否改动、主要依赖、证据**。改动栏“验”仅补证，“否”维持并回归。A–F 跨行依赖亦代表删除后受影响路径。问题号与后文一一对应。凡无对应现场记录的行为仅确认实现或夹具范围。
- P0 按产品冲突计数，P1 按核心可靠性缺陷计数，同一根因的多处表现只计一次。未验证的越权、数据丢失和平台覆盖不计入确认数。P2 为简化或兼容债务，P3 为上线后可选项。全表是产品面审计，不能证明任意运行环境和任意输入都正确。

### 证据索引

|代号|自动化或可复核记录|现场范围与边界|
|---|---|---|
|E1|[阶段](../src/extensions/activity.test.ts)、[发现与写入](../src/extensions/discovery.test.ts)、[意图和标题](../src/extensions/title-sync.test.ts)、[归档](../src/extensions/archive.test.ts)|[工作 1](work-1-session-lifecycle.zh.md) 真实停止、等待、重启及失败反例。[目录](session-directory.zh.md) 空草稿、首发和分页|
|E2|[本机提交](local-host-commits.test.mjs)、[共享账本](shared-ledger.test.mjs)、[记录](shared-session-records.test.mjs)|[本机](local-host-commits.zh.md)与[跨路由](cross-route-authority.zh.md)实测限隔离 App Server 和回环 SSH，不能证明异机或真实 Remote Control|
|E3|[经断线恢复](work-4b-recovery.zh.md)、[目录夹具](session-directory.test.mjs)、[断线夹具](preload-disconnect-fixture.cjs)|单条失败、旧回执、坏行及手动重试。真实跨机器关窗和阅读器不在这些通过项内|
|E4|[目录同步](../src/runtime/board/authority/cloud-history-sync.test.ts)、[窗口](../src/runtime/board/authority/cloud-client-board.test.ts)、[账本](../src/runtime/board/authority/cloud-ledger.test.ts)、[操作](cloud-management.test.mjs)|[12 月 14 日 Chat / Work](cloud-management.zh.md) 登录只读测量和隔离写入分开。旧[覆盖调查](https://github.com/HYBB-rash/codex-session-board/blob/116d2232a26a258b3871b9a401cb94f906d2b273/acceptance/chat-work-coverage-20261213.zh.md)只作对照|
|E5|[交互边界](../src/navigation/interaction.test.ts)、[宿主夹具](verify-host-mount.mjs)、[交互回归](board-interaction.test.mjs)|[三模式](native-integration.zh.md)、[按键](interaction-boundary.zh.md)、[抽屉](native-drawer.zh.md)、[侧栏](task-sidebar.zh.md)主要为隔离官方 RPM，不能代替所有来源现场|
|E6|[窗口转发](../src/runtime/board/broker.test.ts)、[重入](preload-reentry-fixture.cjs)、[连接](../src/extensions/desktop/connection.test.ts)|[运行时](runtime-isolation.zh.md)、[原生模式](native-modes.zh.md)，多窗口不同登录的组合另验|
|E7|运行服务（`90495545:src/extensions/todo/service.test.ts`）、编辑器交接（`90495545:src/runtime/board/todo-composer.test.ts`）、选择（`90495545:src/extensions/todo/selection.test.ts`）、原生桥（`90495545:src/installer/todo-native-bridge.test.ts`）|[真实 Composer](composer-native-20261213.zh.md) 与[早期本机及 SSH 记录](README.md)。只证明旧功能行为，不能证明已安全下线|
|E8|[公开操作](public-operations.test.mjs)、[协议](../src/compat/entrypoints.test.ts)、[服务身份](../src/compat/service/identity.test.ts)|[候选条目](candidate-map.json)与[发布门槛](release-gate.md)。历史 Fedora、Chrome 检查点，未取得本候选完整双平台凭证|
|E9|[安装](../src/installer/install.test.ts)、[原地事务](../src/installer/in-place/archive.test.ts)、[发行库](../src/installer/release/store.test.ts)、[旧库](../src/migration/legacy.test.ts)|[平台说明及验收](README.md)、[干净构建反例](architecture-receipt-20261202.zh.md)。签名、系统安装和卸载按平台重验|
|E10|[断言程序](../docs/research/codex-events-20261214/verify.py)、[协议实验](../docs/research/codex-events-20261214/receipts/wire.jsonl)、[正式增强窗口](../docs/research/codex-events-20261214/receipts/desktop.jsonl)、[扫描](../docs/research/codex-events-20261214/receipts/board.jsonl)、[覆盖](../docs/research/codex-events-20261214/receipts/coverage.jsonl)、[本机对照](../docs/research/codex-events-20261214/receipts/compare.jsonl)、[回环对照](../docs/research/codex-events-20261214/receipts/compare-ssh.jsonl)|Linux 官方 RPM 26.1209.21633-1，隔离两窗口、独立 CLI 和 App Server。扫描中间态是生产服务夹具。本文复算既有记录，没有重跑真实客户端|

## 产品功能总表

共 **74 项**，含用户可见能力、共享服务和兼容责任。保留 29、修正 25、简化 8、冻结 6、移除 5、待验证 1。T01–04 和 T06 是单独退出的五项。T05 的会话交接与优先级、T07 的通用安装职责必须先拆，独立 TODO 部分仍全部退役。功能行数不等于缺陷数。

按用户路径阅读时，可从 A18 新建或 A01 发现进入，经 A02 核实身份，转 B01–11 或 C01–07 选择管理归属，再回 A03–17 做状态、编辑、归档与恢复。D 组负责原生连续性，E 组沿用同一业务判断。A–E 中的两位数字表示功能编号，末栏最后一组 E1 至 E10 指上方证据，斜线表示并列。保留指用户能力继续存在，拆共享依赖时仍可能要改实现。

路径前缀 `X` 为 [src/extensions](../src/extensions/)，`D` 为其 [desktop](../src/extensions/desktop/)，`H` 为其 [session-authority](../src/extensions/session-authority/)，`R` 为 [src/runtime](../src/runtime/)，`C` 为 [runtime/board/authority](../src/runtime/board/authority/)，`U` 为 [src/ui](../src/ui/)，`I` 为 [src/installer](../src/installer/)，`K` 为 [src/compat](../src/compat/)，`M` 为 [src/migration](../src/migration/)。默认扩展名 `.ts`。符号或行号用于定位。各组内的长期成本和更简单路径见对应问题或保留理由。

### A · Session 管理

|ID / 功能|用户价值与当前行为|决策|主要入口|改动 · 依赖 · 证据|
|---|---|---|---|---|
|A01 发现和刷新|看见已有、新建和未打开会话。互动目录分页、有上限、按宿主去重，漏掉已实测的 exec 样本|修正|D/connection:42,826，X/service.refreshHost|是 Y2 · C01–03 · E1/10|
|A02 独立身份|同名或异机同 ID 分开，已证实同一线程同源才合并。旧分区模式仍走项目别名|修正|D/identity，X/service:808–825|是 X3 · C02–04 · E2|
|A03 执行与自动归列|运行中、等批准／输入、已核实终止分别处理。跨进程存在假终态和错误粘留|修正|X/activity.runtimePhase，X/lifecycle.canUseHostPhase|是 X1/X2 · C05 · E1/10|
|A04 搁置与恢复自动|Codex 用意图和可选原因，重核后恢复，重复迟到不撤销决定。受终态资格影响|修正|X/session-intent，X/lifecycle.applySessionIntent，U/edit/edits|是 X1/X2 · A03 · E1|
|A05 打开、已读、标题|阅读保持状态。完整标题归用户，运行时显示状态，旧标题任务解码丢弃|保留|X/placement，M/session-placement:12，U/card.tsx|是 · A03 · E1，仅文案 Z5|
|A06 备注和未决编辑|侧栏与看板共用表单。重开可找回输入，重核版本。断线撤出表单|保留|U/edit/SessionEditor.vue、U/edit/drafts，U/session-changes|否 · C05/D06 · E3/5|
|A07 优先级|高、中、低和清空，支持优先排序。宿主型读写依赖 TODO 的记录和键|修正|U/priority.tsx，X/priority-types，H/priority|是 Y3 · T05 · E5/7|
|A08 标签|已有项目、来源和优先级标记，来自各自事实或字段。未找到独立通用标签编辑器或持久字段|待验证|U/shared/card/details.tsx，U/card.tsx，X/session-record，U/edit/SessionEditor.vue|验 V2 · A07/A11/B01 · E5 仅覆盖既有标记|
|A09 搜索与筛选|按主机、项目、来源、范围、关键词选择。侧栏另记项目范围，筛选不授权|保留|U/browse/filters.tsx:195–253、scope、sidebar-scope|否 · A01/B02 · E5，旧缓存见 X3|
|A10 按列排序|创建时间、可选最近完整回复、方向、优先级。回复未齐整列回退，旧 updated_at 映射创建时间|简化|U/sorting，U/ColumnSort.vue，X/reply-sort、column-sort|是 · 去 TODO 列，保留偏好版本、ReplySortScope · E5/8|
|A11 项目归属|项目根目录与会话读回匹配，支持新建后补配。默认工作区与未确认项目分开|保留|U/connection/project-assignment，X/service.verifyActiveTarget，X/project-identity|否 · C06 · [项目回归](../src/extensions/project-assignment.test.ts)，E8|
|A12 归档|用户单卡发起，登记意图、最后预检、原生写和目录确认。允许外部竞争，终态判断有误|修正|X/archive，X/service:3314–3396，U/archive/controls|是 X1/X2 · A03/C05 · E1/5/10|
|A13 归档历史与正文|统一搜索、记录时间、按需只读。已打开阅读器可保留撤下的会话|修正|U/archive/ArchiveHistory.vue，X/archive-transcript|是 X4 · B06/C07 · E3/5|
|A14 恢复和部分失败|真实取消归档和恢复位置分步，结果未知先读回，外部归档无旧位置时保留原生位置|保留|X/service:3550–3677，X/archive，U/archive/controls|否 · A12/C05 · E1/5|
|A15 恢复区|身份摘要、上次状态时间、降频和手动核对，正常列外展示。例行 SSH 复核中间态可漏出|修正|U/BoardPage.vue:118，X/service.snapshot、activeRecoveryReason|是 Y1 · C07 · E3/10|
|A16 回复预览|网页和 MCP 查看完整答复、迟到处理和新答复提示。移除条目后仍保留旧对象|修正|U/preview/ReplyPreview.vue:95，X/preview|是 X4 · E01/E03 · E5|
|A17 打开及复制链接|桌面原生定位，网页预览后跳转。Codex 链接校验本机／SSH，ChatGPT 使用会话 URL，MCP 禁用复制入口|保留|D/session-link、conversation-route，U/session-link，U/controller:224,649|否 · C02/D04 · E5|
|A18 统一新建|选来源、主机和项目，空稿不建卡，登记或丢回执保留请求身份。选址与 TODO 共用|修正|U/connection/new/target:124–235，X/drafts，D/world.openComposer|是 X5/X6 · B07/D04 · E1/5|
|A19 侧边会话活动|在根卡提示原生侧聊活动，按宿主取关系，独立活动不改变主卡归档资格|冻结|X/side-chat、side-chat-scan，U/shared/card/SideChatActivity.tsx|验 V3 · E1 侧聊组用例，无独立现场结论|
|A20 近期结果|归档与恢复回执、跳转和气泡，最多 20 条，按窗口账号保留。撤销单来源未同步过滤|修正|U/archive/recent-results、pilot、RecentResults.vue，U/entry/desktop/mount:51|是 X4 · A12–14 · E5，Mac 默认见 C/storage:149|

### B · ChatGPT Chat / Work

|ID / 功能|用户价值与当前行为|决策|主要入口|改动 · 依赖 · 证据|
|---|---|---|---|---|
|B01 来源与身份|官方记录 `tpp` 映射 Work，空来源映射 Chat，其他待核。展示仍写“云端 Work”|修正|X/cloud-directory，C/cloud-board:155，U/session:46|是 X6 · A02 · E4|
|B02 工作区启用|详情中按当前账号工作区选择，持久化偏好，停用撤销访问。启用与遍历分离|保留|U/BoardPage.vue:186，C/storage，C/cloud-host|否 · D08 · E4|
|B03 同步历史|人工启动，活动与归档 offset、项目及各项目游标，支持停止续传、重同步、范围及失败提示|保留|D/cloud-history，C/cloud-history-sync，R/preload:606|否 · B02 · E4|
|B04 分页、去重、撤回|页先合并再推进断点。重叠去重，冲突保守，不能从缺页推断删除。限流和损坏单独处理|保留|C/cloud-catalog-store，D/cloud-client-catalog，X/cloud-rate-limit|否 · B03 · E4|
|B05 被动观察与本地浏览|查询缓存、原生分支和目录版本提供线索。日常刷新、搜索和排序不要求逐条联网|保留|D/cloud-passive、cloud-loaded-activity、cloud-client-data，R/board/cloud-observation|否 · B02/B04 · E4，长期零额外请求未证|
|B06 手动和自动管理|已确认活动历史默认待审阅，可人工选四态、改备注和优先级。先后关系不明保留选择|保留|X/session-intent.readCloudIntent、lifecycle、records，C/cloud-record-evidence|否 · B08 · E4，中断归因 V1|
|B07 原生打开／新建／发送|使用原生页面，临时草稿与正式 ID 映射，只有回调但未确认身份时隔离。发送归官方|保留|D/cloud-composer、main-conversation，C/cloud-board:317,1305，R/preload:618|验 V4 · A18/D04 · E4/5|
|B08 安装内账本与隔离|账号用户和工作区界定范围，规范键内另验来源，冲突不能复用旧编辑。缺旧来源不可倒推|保留|D/identity，C/cloud-host、storage，X/records|否 · B01/B02 · E4，旧行 V2|
|B09 原生改名|核对旧标题、访问代次和可写性，成功后读回。旧记录管理不等于可改名|保留|D/cloud-mutation、cloud-native-actions，U/edit/SessionEditor.vue|验 V4 · B10 · E4|
|B10 原生归档、历史及恢复|归档另需当前终态，恢复核对已归档身份，正文限已加载内容。未知结果保留意图，拒绝盲重放|保留|C/cloud-write-journal、cloud-write-owner，D/cloud-mutation.confirmedCloudArchiveTurn|验 V4 · A13/B05 · E4，读窗另修 X4|
|B11 离线、切换与重连|撤销旧访问、重订阅、逐条复核，账本保留。附属阅读和结果视图有缺口|修正|R/preload:415–429，C/cloud-board.disconnectClient、projectSnapshot|是 X4 · B02/B08 · E3/4|
|B12 项目调整|项目筛选和新建可选已有项目。改归属须回官方菜单。增强选择与移动旧分支仍在|简化|U/connection/project-assignment:68，C/cloud-board:227,1708，D/cloud-native-actions:99|是 Z2 · B07/B10 · [禁止预取与移动](../src/extensions/desktop/cloud-project-actions.test.ts)|

**现场分母。** E4 的 `0.9.25` 登录样本首次 162 条均具本地管理资格，只有 1 条有执行证据。另一轮 16 次请求获取活动 158、归档 766，项目内 9 条重复，去重持久化 924。与本地活动 165 条只有 157 条相同，合并得 166 条（Chat 123，Work 43）。当次能打开 166、改名 164、核实执行 0、可归档 0。766 条有恢复入口、可读正文 0。这是两个时点的资格测量。受控 RPM 做过停续、限流、人工落位和重载。真实登录样本没有逐条实际改名、发送、归档或恢复。验收必须同时列出目录、正常管理、执行证据、动作资格和最终读回五种结果。目录差集保留待查。

### C · Codex 与宿主

|ID / 功能|用户价值与当前行为|决策|主要入口|改动 · 依赖 · 证据|
|---|---|---|---|---|
|C01 本机独立管理|本机关联正式线程和宿主日志，独立工作。多个执行实例可能给出相反阶段|修正|D/connection，X/service:690–731，H/task-store|是 X1/X2 · A03 · E2/10|
|C02 SSH|使用已登记连接，独立或同源。同标识需随机读回，换代失效。刷新会短暂撤下整批|修正|X/service.verifySshRoute、finishSshTasks，H/task-store.sharesLedger|是 Y1 · C04/C07 · E2/10|
|C03 Remote Control / WSL|识别路由与操作资格分开。远控未配对时限制管理，已验路由可复用。WSL 前缀可识别，未列入写路由|冻结|D/identity.hostId，X/service:508,1019–1057,1359|验 V4 · C04 · E2，无配对真机写证明|
|C04 宿主与路由同源|共享主机账本、目录和线程校验，重复记录不能凭项目匹配合并。旧模式有例外|修正|X/service.canonicalSessionHost，X/project-identity，H/task-store|是 X3 · C02/03 · E2|
|C05 条件写和重放|首个有效版本赢，操作 ID 加原参数和访问证明，丢回执先读。CAS 无法证明阶段正确|保留|H/task-store，X/service.updateHostSession、commitHostRecord，X/ledger|否 · X1 补证据准入 · E2|
|C06 远程设置与项目登记|连接和 SSH 设置转交官方，返回仅表示打开设置。新建可先登记路径再重试|简化|X/service:4285，D/world.registerRemoteProject，K/operation-registry|是 Z3 · A11 · E5/8|
|C07 会话级恢复和重试|代次、账本版本、历史读回和单条退避。未决重连和例行重检查需分开|修正|X/service:1582–1658,1776–1834,2355，D/connection|是 X1/Y1 · C05 · E3/10|
|C08 旧分区与导入|宿主、迁移、旧分区兼容并存。旧列可重现，迁移须显式核对|修正|X/settings、placement、archive-migration，X/service:4063–4259|是 X3 · E08/09 · E1/9|
|C09 项目管理面板|按开关和能力建、改名、改目录、移除预览、关联或继续。项目日志解决原生关联，不承担生命周期|冻结|U/projects/ProjectManager.vue，X/project-management、project-registry，C/storage|验 V4 · A11/C04 · [项目测试](../src/extensions/project-management.test.ts)，E8，默认关闭|

### D · Desktop 集成

|ID / 功能|用户价值与当前行为|决策|主要入口|改动 · 依赖 · 证据|
|---|---|---|---|---|
|D01 双入口和三模式|官方入口独立。官方菜单读取 work / codex，Enhancer 记录覆盖选择，主内容沿用|保留|D/product-mode，R/mode-menu，D/world|否 · E05 · E5/6|
|D02 原生／增强侧栏|临时失去挂载点可退回原生。增强侧栏按项目、状态分组，定位当前会话、打开、编辑和搁置|保留|R/sidebar-tasks，R/board/task-sidebar，U/entry/desktop/TaskSidebar.vue|是 · A06/C07 · E5，术语 Z5|
|D03 抽屉|把手展开、默认收起，覆盖冻结底层，外点保持，关闭暂停视图轮询|保留|R/host、interactions，U/controller.setVisible|否 · D01/D08 · E5|
|D04 单会话浮窗和专注|原生会话复用，限制切换和收起。首发沿用浮窗，断线按所有者撤销|保留|R/board/navigation，D/conversation-route，R/preload:584–674|验 V4 · D05/D07 · E3/5|
|D05 快捷键与 Escape|内部编辑、专注、浮窗、抽屉分层，按住不重复消费，原生命令可拦截|保留|[决策](../src/navigation/interaction.ts)，R/interactions，D/mode-commands|是 · D03/04 · E5，拆掉 TODO 保存选择器|
|D06 未保存修改|鼠标、键盘和原生命令共用保护。断线保留已有输入，重新确认，禁止离线新增状态|保留|U/edit/drafts、U/edit/SessionEditor.vue，R/interactions|否 · A06/D05 · E3/5|
|D07 焦点、滚动和筛选|按卡片键恢复、节点替换后还焦，原生主动导航交还控制，必测首列移除后布局|保留|U/layout、controller，R/host，U/browse/filters.tsx|验 · D03/T01 · E5|
|D08 观察、挂载和释放|文档持有服务、窗口转发、订阅按代重建。UI 收起继续观察，退出注销，仍有固定扫描|简化|R/preload:141–182,709 起，R/board/broker、file-watches，R/window-rpc|是 Y1/Z1 · E6/10|
|D09 原生消息及普通 Worktree|原生创建、首发、输入、消息和工作树由官方执行。另有 TODO 专用桥和准备路径|保留|D/world:566，R/board/native-send，I/official/session-notices|是 · T03/T07 先拆装载 · E5/7，普通工作树另验|
|D10 连接详情和提示|显示在线、错误、扫描、核对和重试。轻提示不成为提交凭证|保留|U/health/banner.tsx、report，U/BoardPage.vue|否 · C07 · E3/5|

### E · 辅助入口、交付与兼容

|ID / 功能|用户价值与当前行为|决策|主要入口|改动 · 依赖 · 证据|
|---|---|---|---|---|
|E01 Web|浏览、编辑、预览、按资格转桌面。主要使用 Codex 快照，断开服务回空结果|修正|U/entry/standalone/web，U/controller，K/server|是 X4/Y4 · E04 · E8|
|E02 PWA|复用网页和安装图标。导航失败只显示 503 重连页，不缓存会话|冻结|U/assets/manifest.webmanifest，U/entry/standalone/sw|验 · E01 · E8，系统安装待验|
|E03 MCP App / stdio|同一操作表，工具可见性受限，正文预览与归档走私有结果。Snapshot 含 TODO 字段|修正|K/mcp、mcp-result，U/entry/standalone/mcp，根 .mcp.json|是 Y4/Z3 · E04 · E8|
|E04 HTTP 本机兼容|回环服务、Host／来源／令牌、私有管理操作和实例复核，窗口持有执行资格。无独立会话库|修正|K/server:134–155、client、board-availability，R/preload.relay|是 Y4 · D08 · E6/8|
|E05 增强 CLI 和启动|探测、安装、启动、状态、官方入口检查／探针／停止，副本和原地路径分离|保留|[主命令](../src/bin/codex-enhancer.ts)，I/official/launch、attach、launcher、linux-install、windows|是 · T07 保启动 · E9|
|E06 看板 CLI|serve 查找实例，stop 停服务，scan 读快照，mcp 复用服务。余下三项见 E08|冻结|[兼容命令](../src/bin/codex-session-board.ts)，K/client、service/identity|是 · Y4 读契约 · E8|
|E07 设置|mode、taskState、taskSidebar、projectManagement、recentResults、recentReplySort、cloudSessionScopes、pageSize、maxPages、historyPerPoll、writableThreadIds 从配置解码|简化|X/settings:3–62，C/storage.config，K/cli/config|是 X3/Z4 · B02/C08 · E1/8|
|E08 旧数据与分区工具|migrate 备份 SQLite/WAL 并绑定导入，可回退。migrate-sections 生成配置，check-sections 查唯一绑定|冻结|M/legacy、database、runtime、projection，K/cli/config|验 · C08 · E9，禁止据此清库|
|E09 主机与归档迁移|task-migration 预览及确认导入。archive-migration 处理旧待归档分区和可证回退|保留|[迁移手册](../scripts/host-task-migration.md)，X/migration-requests、archive-migration|是 X3 · C08 · E1/8|
|E10 更新与包校验|候选包、当前与上一版指针，检查／安装及实际运行版分开|保留|U/plugin-update，I/release/store、manifest、package|验 · E05/T07 · E8/9|
|E11 卸载、回退、显式清理|核对归档摘要，保留恢复材料。程序降版与账本还原分开，显式 purge 要保护退役备份|修正|I/restore、in-place/index、archive、mac/copy，根 README|是 · T07/E10 · E9|

**公开面交叉核对。** [操作登记](../src/compat/operation-registry.ts) 与生成物共 22 项。Snapshot、Refresh、ReplySortScope、Sort → A01/09/10。Update → A04/06。Archive、ArchiveBatches、ArchiveRead、ArchiveRestore、ArchiveBatchCheck → A12–14。Open、PreviewReply、New、NewReset → A16–18。ProjectAssign、ProjectCatalog、ProjectRemovePreview、ProjectSubmit → A11/C09。Connect、SshSetup → C06。PluginUpdateStatus、PluginUpdateStart → E10。CLI 七命令见 E06/E08，增强 CLI 另计。迁移另经私有路由。`board_view` 仅呈现应用。公开请求经 R/preload:242–252 直接进 X/service。桌面挂载另用 `withCloudBoard` 和窗口请求。共享表单能描述某种意图，不能证明所有传输支持同一来源或写入。保留本机进程内转发和只读离线提示，不建设独立服务器。

### F · 内部负担与 TODO 依赖

|ID / 功能|用户价值与当前行为|决策|主要入口|改动 · 依赖 · 证据|
|---|---|---|---|---|
|T01 独立创建与浏览|记未发需求。独立列、新建、编辑、恢复、删除、计数、排序、过滤。启动中混入进行中计数|移除|U/SessionColumns.vue:58–139，U/todos、todo-card.tsx，U/controller|是 X5 · T02/05 · E5/7|
|T02 原生草稿托管|接管主按钮、回车、附件及设置，持有私有提交权和待恢复输入|移除|R/board/todo-composer，R/composer-access，I/todo-native-bridge|是 X5 · T03/04 · E7|
|T03 运行与工作树|模型、速度、推理及权限复核。认领后可建树、建线程、发首轮、核对交接|移除|U/todo-run-picker.tsx、todo-run-settings，X/todo/{selection,execution,run-claim,first-turn-observation,service}|是 X5 · A18/D09 · E7|
|T04 TODO 权威数据和缓存|宿主版本、附件、本机摘要、未确认草稿。退役后须能找回|移除|H/todo-store、ports/todo，X/todo/types、draft-write，C/storage:227|是 · 仅退役活动读写，数据按计划保全 · E7|
|T05 优先级和 Session 交接|已交接卡可沿用原优先级。途中隐藏真实卡。不得删除已产生的 Session|修正|H/priority:46–96,232–255，X/service:2125,2296,2983,4505|是 Y3 · T03/04/C05 · E5/7|
|T06 后台与协议|按账号激活、刷新、读写缓存、通知核对、私有请求和公开快照|移除|R/preload:125,214,575,643，D/main、world，K/server|是 Y4 · D08/E04 · E6–8|
|T07 构建、安装及恢复|原生编辑改写与加载器、会话气泡共用装配链|修正|I/todo-native:153,357，I/official/todo:130，I/in-place/archive:153|是 X5 · D09/E05/11 · E7/9|
|F01 状态模型|正式四态独立于归档。原生分区、历史值和新写类型仍共享旧状态枚举|简化|X/placement、lifecycle、session-record，M/session-placement|是 X3 · C08 · E1|
|F02 权限判定|UI 可见、服务预检、权威提交和原生能力各有用途，保留最终复核。公开描述有失真|修正|U/session.canChooseSessionState，X/service，C/cloud-board，K/operation-registry|是 Z3 · A03/B08/C05 · E1/4/8|
|F03 重复核对|定时、原生事件、文件通知和可见页面共同触发。缺口仍须补偿|简化|R/preload:96–182，U/controller:682，X/service.observeHost|是 Z1 · D08 · E10|
|F04 保留的兼容层|主机与 ChatGPT 账本、目录与管理记录、操作意图与最终回执职责不同。旧入口仍有迁移价值|保留|H/task-store，C/storage、cloud-catalog-store，X/ledger，M/runtime|否 · E08/09 · E2/4/9|
|F05 旧开关及不可达交互|taskSidebar 仍校验回显，项目移动仍有旧输入和接口，专用 Composer 示例依赖将消失|简化|X/settings，U/connection/project-assignment，R/board/composer-example|是 Z2/Z4 · T02/B12 · E4/7|

### 产品职责与实现成本

|使用路径|核心职责与独立状态|保留理由和更小的实现范围|
|---|---|---|
|A01–20、F01、F02|真实 Session 是管理对象。管理状态、原生阶段和归档结果各有证据。搜索、排序和标记只是投影|保留操作前复核，UI 复用资格结果。消除旧列和送交前的伪会话。标签无证据时维持已有标记，不建新模型|
|B01–12、F04|官方目录与操作、本安装的管理记录、覆盖断点和未决回执按范围隔离|目录断点服务于续传，回执防止重复写。两者不能代替人工决定。删掉不可达的移动项目交互，不把本地目录当执行事实|
|C01–09、F03|所属主机保存唯一状态，连接证明归属，条件提交解决并发，项目仅提供定位与登记|保留冲突校验与有效路由。缩小全量核对频率，避免再维护一套跨主机状态或项目级生命周期|
|D01–10|窗口保留界面状态，官方持有输入和执行。持久化筛选、视图选择或临时保留未提交输入都不授予写权|模式选择与宿主重建能独立于执行。复用原生组件，守卫按层处理焦点和输入，删去待办独占与重复监听|
|E01–11、F05|辅助入口复用当前授权与操作。安装记录、升级指针、迁移回执仅服务于交付和恢复|复用窗口与账本，避免独立后台或离线副本。按实际操作声明权限，淘汰空配置，暂留用户仍需的旧库导入|
|T01–07|独立输入、执行、认领和版本存储构成第二种管理对象。唯一可持续的衔接是官方确认的真实 Session|一次性保全和转交后退出。历史档案不接受新写入，不再承担运行恢复|

**配置复核。** X/settings:3–62 只验证字段形状。X/service:512、1602、1948、3129 等用 writableThreadIds 限制部分写入，缺省允许继续走其他资格判断，不能当成身份或授权证明。pageSize、maxPages 和 historyPerPoll 在 X/service:1279、1680 等控制读取预算。projectManagement 还依赖项目日志端口。C/storage:145–156 会读取当前工作区选择，macOS 官方增强入口合并 recentResults 和 taskSidebar 默认值。前者有实际消费者，后者见 Z4。旧 mode 决定列集合，原生窗口模式由 D/product-mode 读回，Composer 设置中的 mode 仅用于输入配置。三者的用途互不替代。

### TODO 调用链和数据所有权

在 `151c5dee` 用 `git grep -ilE 'todo|待办' 151c5dee -- src scripts acceptance docs README.md .github .mcp.json`，分离文档与测试。`src` 命中 **55 个非测试非 Markdown 文件**，安装 18、扩展 15、界面 14、运行时 5、兼容 2、导航 1，另有 13 个源码测试。它是直接引用索引，未命名 TODO 的通用契约另追调用，不能作为删除名单。对照实际入口后分类如下。

|路径|实际依赖和数据风险|退役处置|
|---|---|---|
|侧栏 → 抽屉 → 新建 TODO|U/entry/desktop/TaskSidebar.vue、R/board/task-sidebar 消费 Session 分组。未见侧栏独立编辑或运行入口。U/SessionColumns.vue 和 U/controller:301 提供创建、跑、删、改，U/connection/new/target 通过 origin 区分，共用主机、项目登记和表单|移除 TODO 分支和动作。保留侧栏、快捷键、普通新建及项目选择。检索未见独立 TODO CLI、MCP 工具或全局快捷键|
|列和卡片|U/todos:109–218、U/columns.tsx、layout、page.css、sorting、session-changes。筛选目录、搜索预览和路径，运行中计入进行中，完成通过 handoff 消除重复。回执前已有乐观草稿|直接退役卡、选择器和列。先保全在途输入，清理计数、状态 CSS、宽度、焦点和滚动锚点，保留 Session 视图和拖动|
|输入 → 保存|R/board/todo-composer:14,70,101 的 recovery Map 持有未结清输入。R/composer-access 认领窗口会话，I/todo-native-bridge:96,590,692 注册原生钩子和结果。X/todo/service:470 校验版本、项目和附件再发布|未保存、保存中和失败草稿不能仅靠备份磁盘找回。先处理再关窗。退出 TODO 的提交接管、恢复、按钮、附件选择和设置适配，保留普通发送／原生编辑|
|存储|H/task-store.locate 由 desktop.dataHome 和 64 位 scope 定位 `<home>/enhancer-todos-v1-<scope>`。H/todo-store 用 `<id>.<sequence>.json`、`blob-<digest>-<name>`，记录含 revision、operation、目标、输入、附件摘要、phase 和 lastRun。删除有 complete/deleted 墓碑。C/storage 的 `session-board/todo-cache.json` 只含摘要和 pendingThread。`ledger.json` 含列偏好|按账号、已核实存储和宿主分别保全，含旧修订、附件、墓碑、孤立块和损坏原件。未见独立 TODO 总开关或 SQLite 专用 TODO 导入。禁止把缓存文本当完整备份|
|运行 → 首发|X/todo/service:565–804、execution、run-claim。draft/retry → preparing → sending，可能 checking → placing → complete。starting 是展示。`<home>/worktrees/todo-<id>-<operation>` 和 checkout 记录可能指向用户改动。按客户端消息 ID 翻页找首发，再验证项目、cwd、线程及轮次|禁新认领，未决只读查证。确定已发交回普通发现，未知不得重发或删树。保留普通工作树、文件、分支和原生线程|
|入账与优先级|X/service:619–638,985,2983–3025。放置会读取或初始化 `enhancer-tasks-v1` 记录，H/priority 对 `enhancer-priorities-v1-<scope>` 选择 `todo.<uuid>` 或 `session.<uuid>`。优先级版本独立于生命周期，旧键仍可能是当前值|先迁归属，再取消隐藏和交接。保留任务日志、Session 优先级和 CloudPriorityEdit。没有 TODO 时普通优先级也要可用|
|后台、IPC、RPC|X/service:985 强制为优先级读 TODO，即使原生支持为假也会读。X/todo/service:784 在支持时排恢复。R/preload 转发生命周期及设置通知、`todo-cache` 和草稿事件。私有 `/api/todo/{open,options,run,delete,delete-status,reconcile}`。共享 `/api/priority` 有 todo 分支。D/main 与 world 处理 `todo-native-{status,open,close}`、`todo-worktree`、`composer-{status,read,restore}`|移除专用通道两端、`codex-enhancer:todo-{submit,result,changed,draft-write}` 引用、编辑期守卫、挂载与卸载。reconcile 有服务分支，不假定有可见按钮。保留 Session 事件、连接与生命周期轮询责任|
|安装与版本|I/official/board:287–325,397,436 → official/todo。Mac 某些渲染版本同批准备 noticePatches。official/session-notices 引用 todo-native-renderer.patchAnchors。I/install、copy、status、in-place/{archive,target} 依赖加载器。旧副本遇已有 Loader 会短路|先提取通用启动、归档校验、气泡和版本匹配，再退役专用 renderer、权限、型号与各版 Composer 补丁。已装补丁须从可验证原件重建，覆盖官方增强、副本及原地路径|
|兼容和回归|X/column-sort，K/operation-registry:72，K/server:152，U/todos:174。[排序回归](public-operations.test.mjs) 331–343、[浏览器](board-interaction.test.mjs)、[现场工具](live/composer/)、[跨路由](live/cross-route.mjs)、[断线](preload-disconnect-fixture.cjs)、[原生模式](live/sidebar/native-modes.mjs)|退役旧正向用例前补等价普通路径与负向契约。同步 [Composer](../scripts/check-composer-boundary.mjs)、[Session](../scripts/check-session-boundary.mjs)、[下拉框](../scripts/check-dropdown-boundary.mjs) 检查和包清单。保留 [TAP TODO 指令](release_gate.py)与历史证据|

**易遗漏的共用点。** [导航契约](../src/navigation/contract.ts) 第 61 行的 draft 联合值、R/interactions:25 的保存中选择器、U/BoardPage.vue:233–252 的新建目标文字、U/priority.tsx:17–22 的键选择分支也需要同步退役。这些入口继续服务普通创建、Escape 和优先级。R/composer-access 和 Composer 契约（`90495545:src/composer/contract.ts`） 还需追踪未以 TODO 命名的引用。历史安装名或测试中出现相同单词不能证明存在活动能力。

## 问题清单

每项给出规范章节、在固定基线上可观察的差异、影响、修正和回退。具体批次 B0–B6 的验收见计划。同一问题的未知后果不作既成事实。

### P0 · 已确认 6 项

|问题与规范|当前行为、入口与反例|期望、范围和建议|依赖、风险与回退|
|---|---|---|---|
|X1 跨进程假终态，§2/3/4/5/6|X/activity:56–96 把 notLoaded 与 idle 同列，X/service:2443 两读同一连接。X/lifecycle:16–36 接受终止后拒不同键的同轮完成。E10 desktop.jsonl:177–196，CLI 同轮仍在执行，正式看板已阻塞且可归档，实际完成后卡留恢复区。wire 还观察到可搁置|本机、SSH、重连、归档和人工操作都要验证观察者能否证明终止。把同轮可信终止依据与原因归属拆开。无法证明时停相应操作。仅对有反证的错误旧记录做条件纠正|B0→B1。只改显示会留下误授权，全面拒绝中断会误伤真实终止。失败即收紧该条资格，保留账本及新决定。未发现本例真的发出误归档|
|X2 已确认失败仍无法搁置或归档，§3/5|X/activity:56,79 将 systemError 固定为非终态，X/service:354–356,515–526,1982，X/lifecycle:73。E1 工作 1 的 HTTP 500 伴 failed、有终止时间、无活跃轮次，两个动作都禁用。E10 desktop.jsonl:351 再见 systemError 和同轮 turnCompleted/failed|终止型失败应为已阻塞且能搁置、归档。等待、单独错误和未确认失败继续禁止。同步改状态、恢复判断、授权及最终预检|与 X1 共用 B1。旧现场验证了禁用，现行类型分支复核相同，新候选仍需实际动作。证据失效只撤资格，不能将所有 systemError 放行|
|X3 旧配置仍能形成另一套状态和身份路径，§2/3/6|C/storage:94–104 只初始化新目录，X/settings:24，X/placement:3–30，X/service:660,812,965–969,1865,2149,2355,2622。无 taskState 可展示五列或六列，原生分区决定位置、活动恢复绕过宿主核对，项目别名可作会话候选。旧路径只允许保存备注等有限行为，不等于任意状态可写|普通管理只用四态和核实的宿主身份。旧分区和缓存进入显式只读迁移。未证同源不得合卡。涵盖已有安装、兼容读面和 UI|B0→B2，E1 迁移、E2 路由及下方探针。禁止简单改默认值。保留原配置、记录和预览，逐宿主停用未完成写入，未证实真实串号|
|X4 单客户端离线后附属视图仍可展示会话，§6|U/controller:398–411,511–517,666，U/preview/ReplyPreview.vue:95 用旧对象兜底，U/archive/ArchiveHistory.vue:7–23,181–197 保存 reading，近期结果按账号而非来源选择。下方组件实测空列表后预览仍在，归档迟到正文写回。E3/5 只证明部分关窗和表单|Web/MCP 预览、桌面及共享归档阅读、近期结果和气泡统一按当前访问及主机退场。断线立即清除呈现、使旧读取失效，保持同账号在线邻居，不因搜索过滤误关|B0→B3。刷新空窗与离线要分清，原生未发送输入要保留。无法安全显示就关闭受影响阅读器。未证明服务仍允许写入或跨账号泄露|
|X5 独立 TODO 仍在运行，§1/2/7 及本次移除决定|T01–07。U/SessionColumns.vue:134 给进行中计入待交接 TODO，X/todo/service:601–749 有独立工作树、首发、放置和状态。E7 证实真实运行|当前产品只管理真实 Session。完整移除独立任务、接管、执行和后台。官方普通创建、发送、原生执行和项目能力保留|B0→B4→B5。先处理 Y3/Y4 和未决操作。回退保持退役记录只读，禁止旧版自动重放|
|X6 来源被标成执行位置，§1/2/6|U/BoardPage.vue:321 和 U/session:48 直接标“云端 Work”，经 U/browse/filters.tsx:35、卡片、侧栏、归档和 C/cloud-board:350 复用。U/browse/project-choices:43 把 ChatGPT 项目主机名写为云端。E4/5 不能证明执行地点|统一 ChatGPT Work、ChatGPT Chat、Codex 来源，区分工作区和主机。原生菜单读回真实名称。错误提示按会话／目录／工作区表述。仅确指远端目录覆盖时保留“云端”|B3。此项是定义偏差，未发现据此授予文件或执行权限。保留持久键、原生值和请求字段。映射不明退回“来源待确认”|

### P1 · 已确认 4 项

|问题与规范|当前行为、入口与反例|期望、范围和建议|依赖、风险与回退|
|---|---|---|---|
|Y1 正常复核发布临时恢复态，§4/6/7|X/service:1339–1382 先替换主机并写待核对，:1816–1824 先记 unverified，:939,1587,2739 可发布。E10 board.jsonl:7–10 同一轮正常／恢复为 33/0 → 2/31 → 29/4 → 33/0|同一有效连接内暂存核对中间值，按会话发布最终结果。真断线、失权、故障立即生效，写操作始终重新核对。服务反例已确认，不能推断任意录像均同因|B1→B3，涉及侧栏、看板和恢复区。回退保守资格及有界复核，禁止跨代保留旧卡|
|Y2 可读的真实会话因来源枚举漏列，§2/6|D/connection:42,237–245,826 双层过滤。E10 desktop.jsonl:197–200，独立 exec 的 t13 可读、已完成，互动过滤为 0，指定 exec 为 1|将可发现性和可管理性分开。先核对非临时、所属范围和身份，满足条件才纳入。原生打开、写、归档逐项取证。影响实际覆盖分母|B1→B3。只确认样本漏列，未证全部 exec 可管理。回退到明确范围及安全摘要，禁止放开全部内部或临时线程|
|Y3 无关 Session 优先级受 TODO 阻塞，§2/4/6|H/priority:46–96,146–193,232–255。任一 preparing 使无映射 sessionKey 返回空，读取失败使该主机缺少优先级资格，编辑又读 TODO。complete 可继续指向旧键。E7、U/session-changes:65–75|独立 Session 优先级以核实宿主及线程为键。先无损转换，冲突隔离到单条，保留版本和显式清空，Chat / Work 继续用安装内字段|B4 先于 B5。直接删旧键会丢显示值。回退读取已验证映射和封存版本，暂停冲突写。未假定已有用户值丢失|
|Y4 隐藏写入口仍传 TODO 内容，§1/2/6|X/todo/service:85–114 把 input.text 放入 preview。X/service:2199–2201,4434 快照与刷新均返回。K/server:150–154 仅对 Snapshot 置 false，Refresh 原样过。K/mcp:71–84，U/todos:166–187 在支持标记为 false 时仍可建列。公开 Sort 接收 todo，E8 现有测试明确写入|对 Snapshot、Refresh、scan、MCP 文本和结构化结果删除专有字段及旧排序写入。只传各入口可用的管理数据。未发现公开 TODO 执行工具，未证明数据已外传|B4 保全后 B5 一并退役。兼容旧端应明示需更新，服务拒绝旧写。回退到受限读或暂停该接口，不能恢复传正文|

### P2 · 维护成本及职责重叠

|问题与规范|当前行为和证据|建议、依赖和回退|
|---|---|---|
|Z1 成功后固定重读，§1/6|R/preload:96–182 定时及通知，U/controller:682 可见时拉取，X/service:1590、4434–4452 区分刷新与取快照。E10 board.jsonl:1–6，单条稳定夹具 6 轮读 24 次。31 条近期 SSH 夹具 402 次。不能把所有时钟相加当实际网络量|B3 在 X1/Y1 后按事件合并单条检查，保留冷启、缺口、失联和操作前核对。E10 同负载每路现行 5/7、纯事件 4/7、混合 6/7，均不能承诺全覆盖。回退原有界扫描，保持新事实门槛|
|Z2 不可达的移动项目流程，§1/6|C/cloud-board:227 写死 false，:1469,1708 仍留请求。U/connection/project-assignment:68,123,208，D/cloud-native-actions:99 拒绝移动。B12 测试已防预取|B3 移除增强端入口、调用和无消费者类型，保留官方菜单、已有项目筛选和对旧未决写的解码。发现旧意图不可解释则恢复只读解码，禁止重发|
|Z3 兼容操作描述与效果不符，§1/4/6|K/operation-registry 的 SshSetup 接受 preview/apply/restore 等，X/service:4285–4290 均只打开原生设置却回 applied。Open 标只读而 X/service:4323–4326 导航并关页。K/mcp:51–61 复用提示。Update 声明 cloudState 但转发到 X/session-intent.readSessionIntent 会拒绝。E8|B5 同步 UI、登记、MCP 提示及请求方，区分打开设置、已连接和变更成功，按实际可调用范围声明。保留旧解析并明确降级，不另造 SSH 配置器。破坏旧端时回退协议版本，失败不报已应用|
|Z4 无效开关与旧枚举，§2/3/7|X/settings、C/storage:149、X/service:2194 仍校验、默认和输出 taskSidebar。当前模式决策在 D/product-mode 与 R/mode-menu。K/operation-registry:29,72 从旧 labels 展开排序枚举。E5/8|B2/B5 旧输入容读并提示迁移，停止发出失效字段。确认对外兼容期后退役。保留 recentResults、recentReplySort、项目开关与分页等有效选项，保留原配置副本|
|Z5 现行说明与候选目标过时，§1/3/6/8|[README](../README.md) 网页节仍写可返旧快照，K/board-availability.offlineSnapshot 及 U/entry/standalone/sw 返回空或重连页。candidate-map.json:443 仍要求离线只读，另有 native-section-move。M/README.zh.md 说应用标题待办，M/session-placement:12–13 实际丢弃。验收入口旧模型段对无归因中断概括过宽，U/BoardPage.vue:153 暗示任意拖动，TaskSidebar.vue:30 仍称任务。E1/5/8|对应批次同步双语正文与当前门槛，B6 总核。旧分区只在兼容组，离线改验空结果，标题归用户，说明 Codex 与 Chat / Work 可移范围。保留历史原文和版本，错误对照可回退文案，不能恢复旧要求|

### P3 · 可推迟

|问题与规范|行为和证据|建议、依赖和回退|
|---|---|---|
|Z6 无匹配原因不够直观，§2/7，体验判断|U/browse/filters.tsx:164,226–250、342–347 同时保留主机、历史和来源。选定 Codex 主机再筛 Work 可得到空集。E5 没有用户误解率证据|冻结。若后续证明确有困惑，再于 B3 之后解释筛选交集、沿用已有清除操作。不能改变资格或静默清空选择。可独立撤回提示|

### 未决证据及反例边界

|编号|已知与未知|最小验证、依赖与失败处置|
|---|---|---|
|V1 停止归因，§3|X/activity:67 不接受操作者证据。E1 的 Stop 读回无发起者。X/cloud-activity:191–245 将 server_error 与其他中断区分，后者可无 phase。[中断测试](../src/extensions/cloud-activity.test.ts) 对 client_stopped 也保守。不能据文字、Esc 或观察者推断已确认用户停止|B1 用自有隔离会话对照本人明确停止、他端停止、崩溃、普通失败。将“终止已证”与“谁停止”分两项。确认本人停止待审阅，已证终止但原因不明已阻塞。无可证终止则按来源降级，保留旧决定|
|V2 标签和历史来源，§2/3|§3 写“已有标签”。A08 只找到派生标记和可编辑属性，未找到通用标签模型。D/identity.encodeCloudCardId 不单独含 origin，C/cloud-board:319,597 校验记录来源，旧行可能无该字段。缺字段本身不能证明已串号|B2/B3 核对旧样本、账号／工作区回切和相反来源同 ID。来源冲突隔离并保留原件，不按标题关联，不顺带新增标签系统|
|V3 独立会话边界，§2|D/connection:237 排除 ephemeral。X/side-chat-scan:255 仅在主卡汇总原生关联活动。E1 证实不替代主卡生命周期。未证所有侧聊均可单独管理|B3 用可持久访问和临时样本分别读 ID、来源、权限。可独立管理者单独核对，临时活动保持提示，禁止建立跨会话工作对象|
|V4 实际客户端能力，§5–8|E2/E4/E5/E8/E9 缺异机 SSH、配对 Remote Control、登录 Chat/Work 各原生写入及跨源切换、macOS 签名与 Windows 端口、系统级 PWA 同候选证据。E5 曾见 archive-fallback 超时，复跑通过，原因未定|B6 分来源记录支持范围，按变更重验。未证路由维持限制，必要时退回已有只读方式或仅身份。不能用窗口能打开证明执行、资源权限或全部写入受限|

### 路线图增量和复核记录

|历史工作|截至本次判断|本次新增处理|
|---|---|---|
|0 产品契约|双语核心一致，旧范围句和说明待更新|X5/X6/Z5，原文保留到实施|
|1 生命周期|E1 有基础，E10 推翻跨实例终态充分性。失败资格未闭合|X1/X2/V1 优先，不能依靠调低轮询|
|2 权威|本机及回环竞争有证，异机和远控有边界|X3/Y3/V4。旧“标题字段、远控恢复”线索须对当前解码和 E2/E3 复验，不沿用旧失败数量|
|3 服务隔离|E6 已证明部分重入和退出。常规复核仍重复|Y1/Z1，删除 T06 不波及其他订阅|
|4 发现和恢复|E1/E3/E4 已覆盖分页和多数故障。非互动来源漏列、附属视图离线遗漏|Y2/X4/V2/V3|
|UI-1/2/3|E5 三版 RPM 已通过关键路径。来源名、移列提示和退役后布局需回归|复验受影响面，保留原交互|

**本轮实际检查**

1. 从 `git archive 151c5dee` 在临时目录干净构建，沿用已装依赖副本，Node 24.23.0。`node scripts/build.mjs` 含类型检查，通过，有 Vite 未来加载器提示。`node acceptance/check-candidate.mjs --open` 报 22 项操作、7 条 CLI、7 组目标，35 条尚有断言。该数字来自静态清单，不能等同于 35 个缺陷或当前版本发布凭证。
2. 扩展套件未完成。浏览器夹具监听回环报 EPERM，独立子进程输出捕获亦复现 EPERM，部分账本 worker 回空输出。已中止停滞的整批检查，未将全部失败归为环境，也未计成产品缺陷。以下同进程定向测试 **398 通过、0 失败、0 跳过**。不覆盖本次未能完成的跨进程、网络与桌面全套。
3. `python3 -B docs/research/codex-events-20261214/verify.py` 通过，已回看原始行。用构建后的 runtimePhase 和 canUseHostPhase 输入空记录、唯一轮次 r1、notLoaded/interrupted/无时间，得到 blocked、terminal=true、可接纳。再给同轮 idle/completed，接纳为 false。对照 X2 的终态键及服务多处判定，不能只改一处标签。
4. 纯函数探针把 four、five、legacy 经 readSettings → visibleStates，分别返回 4、5、6 个键。loadOperations 加 argumentsFor 接受 Sort 的 todo/updated_at/asc/0，清单无独立 todo 路由。createWindowResults 同账号选择保留一条模拟 Work 回执，换账号清空。
5. 用 Vue compiler-sfc 编译两个实际组件的 setup，传入同账号合成远端卡，未挂载浏览器。ReplyPreview.open 后 update([])，selectedId、旧 HTML 和 canOpen=true 仍在。ArchiveHistory.open 挂起读取，移除 sessions 全部条目，下一 tick 后送达模拟正文，matches 长度 0 仍有 reading.session.title 和 reading.turns。验证组件状态，未断言像素级复现或后端越权。重现时要区分整板账号重挂与单台主机撤下。

定向命令在已构建的临时副本根目录运行，使用 Bash。

```bash
node --test --test-isolation=none --test-reporter=tap \
  dist/extensions/{activity,cloud-activity,archive,cloud-management,discovery,title-sync,project-management,project-assignment,reply-sort}.test.js \
  dist/extensions/todo/*.test.js \
  dist/extensions/desktop/{main,main-conversation,cloud-client-data,cloud-history,cloud-mutation,world,conversation-route}.test.js \
  dist/runtime/board/{todo-composer,cloud-drafts,cloud-catalog-refresh,native-send,broker}.test.js \
  dist/runtime/board/authority/{cloud-board,cloud-client-board,cloud-history-sync}.test.js \
  dist/navigation/interaction.test.js acceptance/{session-directory,cloud-management}.test.mjs
```

## 实施复核

正文保留审计时点的结论与入口。B0 在 `9f04b012` 的产品上执行 E10 校验通过，新反例可重现 X1、X2、X3 和 Y1。后续验证与限制见[实施进度](product-convergence-plan-20261214.zh.md#实施进度)。


### 候选路线图 · 2026 年 12 月 14 日

|工作|合入后的状态|仍需的证据|
|---|---|---|
|0 产品契约|双语定义、架构、README、安装及子系统约束已更新|按同一候选验收|
|1 生命周期|B1、B6 已回放跨进程、系统失败、本人停止和旧版更正|三条实账仅核实，旧端退出后才可检验真实纠正|
|2 权威|B2、B4 已隔离旧列和来源，优先级独立，保留回执|停写、未连接范围、优先级正式交接和异机写入|
|3 服务隔离|B3、B5 合并通知，删除旧服务和接管，验证重入和撤权|登录工作区及更多平台|
|4 发现和恢复|B3 区分持久 exec、弱观察和单条失败|独立执行端缺少事件时不能保证可见每个阶段|
|UI-1 模式与侧栏|保留官方模式和真实会话管理|真实跨源切换|
|UI-2 抽屉|移除独立列，验证键盘、焦点、滚动和撤权|多主机登录实机|
|UI-3 浮窗|隔离 Linux 窗口验证原生输入、首发、专注、正常离开|Mac 图形窗口及真实 Chat / Work|

下表沿用原功能编号。处置列说明当前代码和支持范围，平台通过条件另见[门槛](release-gate.md)。原表中的路径、行号和复现实验属于修正前基线。

|编号|功能|本轮去向|
|---|---|---|
|`A01`|发现和刷新|B3 按变化核对，冷启和漏报保留补偿|
|`A02`|独立身份|B1/B2 核实所属账号、用户、主机账本及线程，不用项目别名|
|`A03`|执行与自动归列|B1 保存轮次证据，弱观察不得落终态，同轮旧错误有条件纠正|
|`A04`|搁置与恢复自动|B1 以当前阶段决定资格，恢复自动立即复核|
|`A05`|打开、已读、标题|B1 保留原生打开、标题及已读读回，限制过期操作|
|`A06`|备注和未决编辑|B1/B3 保存原输入版本，撤权关闭编辑并按范围隔离未发送备注|
|`A07`|优先级|B4 主机独立键，安装内字段不变，双键冲突单列|
|`A08`|标签|V2 沿用现有标记，不增加通用标签字段|
|`A09`|搜索与筛选|B3 筛选不撤销访问，Z6 不改交互|
|`A10`|按列排序|B5 仅四列，拒绝旧列写入|
|`A11`|项目归属|B3 保留 Codex 项目登记和已有筛选|
|`A12`|归档|B1 先认领，发送前复核身份和终止，按原生结果结清|
|`A13`|归档历史与正文|B3 访问代次到期时清空阅读器和正文|
|`A14`|恢复和部分失败|B1 归档和恢复位置分开确认，丢回执先读回|
|`A15`|恢复区|B3 单条失败独立隔离，正常轮询不公布复核中间值|
|`A16`|回复预览|B3 撤销旧正文，迟到请求重新检查访问范围|
|`A17`|打开及复制链接|B3 只对当前可访问会话提供入口|
|`A18`|统一新建|B5 保留原生新建，空草稿不新增卡，首发仅一次|
|`A19`|侧边会话活动|V3 只提示现有原生活动，不从临时线程生成可写卡|
|`A20`|近期结果|B3 撤销失联来源的结果，保留邻居|
|`B01`|来源与身份|B2 来源与执行位置分离，历史缺来源或冲突时拒绝绑定|
|`B02`|工作区启用|B3 按账号工作区访问，保留用户启用选择|
|`B03`|同步历史|B3 用户发起，保留暂停、续传和重头同步|
|`B04`|分页、去重、撤回|B3 保留游标、去重、缺页及迟到回执校验|
|`B05`|被动观察与本地浏览|B3 浏览复用已核对目录，事件和必要的重新核对仍生效|
|`B06`|手动和自动管理|B1 保留手动四态，执行与原生资格另核|
|`B07`|原生打开／新建／发送|B5 继续使用原生能力，登录实机待验|
|`B08`|安装内账本与隔离|B2 保存安装内账本和操作意图，严格核对来源|
|`B09`|原生改名|B3 按原生结果更新，权限不足不伪造成功|
|`B10`|原生归档、历史及恢复|B3 恢复或归档须读回相应目录|
|`B11`|离线、切换与重连|B3 离线立即撤权，保留未决意图，重连核实|
|`B12`|项目调整|B3 移除增强端移动和预读，保留原生菜单、项目筛选和历史解码|
|`C01`|本机独立管理|B1 本机以宿主账本裁定，执行实例单独核实|
|`C02`|SSH|B3 同连接分阶段核对，异机写入仍有现场限制|
|`C03`|Remote Control / WSL|V4 保持已证权限，未扩大远控或 WSL 写入|
|`C04`|宿主与路由同源|B2 同源须核对账本及规范身份|
|`C05`|条件写和重放|B1 条件版本、操作号及精确读回，跨进程重放不重复提交|
|`C06`|远程设置与项目登记|B3 只返回打开官方设置，项目登记另行确认|
|`C07`|会话级恢复和重试|B3 按版本、连接和失败记录退避，允许主动重试|
|`C08`|旧分区与导入|B2 旧分区仅作只读位置线索，迁移需预览和回执|
|`C09`|项目管理面板|B3 保留既有原生项目能力，不扩充交互|
|`D01`|双入口和三模式|B5 保留官方与增强启动，切换模式不改变来源|
|`D02`|原生／增强侧栏|B5 保留原生侧栏切换和真实会话列表|
|`D03`|抽屉|B5 保留抽屉开合及键盘路径|
|`D04`|单会话浮窗和专注|B3/B5 保留专注和原生浮窗，失去访问时收回对应展示|
|`D05`|快捷键与 Escape|B5 移除私有提交捕获，保留原生编辑、快捷键和 Escape|
|`D06`|未保存修改|B3/B5 保留普通未发送输入、附件和编辑守卫|
|`D07`|焦点、滚动和筛选|B5 保留还焦、锚点和筛选，去掉专属列分支|
|`D08`|观察、挂载和释放|B3 跟随文档释放观察和定时器，同一窗口复用官方连接|
|`D09`|原生消息及普通 Worktree|B5 原生发送、批准、停止、创建工作树由官方执行|
|`D10`|连接详情和提示|B3/B5 提示依访问范围过滤，Mac 构建适配待验|
|`E01`|Web|B3/B5 重连重新授权，撤权不保留正文|
|`E02`|PWA|B6 保持同源和断线重连页，独立验证安装条件|
|`E03`|MCP App / stdio|B5 文本和结构化回执复用同一权威，停发旧字段|
|`E04`|HTTP 本机兼容|B5 保留回环同源及令牌，旧路径明确拒绝|
|`E05`|增强 CLI 和启动|B5 保留现行启动、状态和安装入口|
|`E06`|看板 CLI|B5 仅复用共享操作，旧排序输入被拒绝|
|`E07`|设置|B2 停止生成失效字段，保留实际消费者|
|`E08`|旧数据与分区工具|B2 保留显式导入、预览及来源核对|
|`E09`|主机与归档迁移|B2/B4 按范围、当前版本和回执迁移，冲突不覆盖|
|`E10`|更新与包校验|B5/B6 候选版本、归档及哈希校验，拒绝混入旧组件|
|`E11`|卸载、回退、显式清理|B5 原件与版本均须核实，跨越旧写端边界时拒绝回退|
|`T01`|独立创建与浏览|B5 删除列、卡片、编辑、设置、筛选和计数|
|`T02`|原生草稿托管|B5 删除私有提交、草稿和附件桥，保留普通 Composer|
|`T03`|运行与工作树|B5 删除专用运行、自动建树和首发，不操作既有工作树|
|`T04`|TODO 权威数据和缓存|B4/B5 活动读写退役，旧修订、附件与未决项保留在私有副本|
|`T05`|优先级和 Session 交接|B4 交接只用于一次性核对，独立优先级以真实 Session 为准|
|`T06`|后台与协议|B5 删除后台认领、排程、端口、通知、IPC 和 RPC|
|`T07`|构建、安装及恢复|B5 删除专用补丁，从已核实原件重建启动及普通会话提示|
|`F01`|状态模型|B2 正式读写仅四态，归档独立|
|`F02`|权限判定|B1 共享执行、决定及操作资格，发送前重核|
|`F03`|重复核对|B3 事件唤醒，按会话合并，保留有预算的补偿|
|`F04`|保留的兼容层|B2/B5 只保留有效协议、只读历史和明确拒绝旧写入|
|`F05`|旧开关及不可达交互|B2/B3/B5 退役无效配置、旧枚举和不可执行的项目移动|
