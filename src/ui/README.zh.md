# 看板页面与交互

[English](README.md) | 中文

## 页面入口和账号切换

[桌面入口](entry/desktop/mount.ts)将看板挂到窗口的 Shadow DOM，并支持打开原生会话。[网页](entry/standalone/web.ts)和 [MCP 页面](entry/standalone/mcp.ts)点卡片可预览回复。三者共用[挂载代码](mount.tsx)、[页面](BoardPage.vue)和[控制器](controller.ts)。「全部任务」高亮[当前主会话](../../docs/subsystems/desktop-requests.zh.md)。卡片操作和落位见[看板契约](../../docs/subsystems/session-board.zh.md)。

控制器拒收旧快照。账号变化或看板服务断开时[重新挂载](mount.tsx)。单台主机断线时，撤下会话不等待编辑结束，关闭对应的编辑器，保留按账号和主机隔离的备注草稿。

空列提示、连接摘要和已打开的连接详情共用一份[连接状态](health/banner.tsx)。

[共用样式](page.css)供看板和任务侧栏使用。看板组件局部样式在 [Vue 构建](entry/vue.mts)和[挂载入口](mount.tsx)登记，以便加载到 Shadow DOM。

[桌面构建](entry/desktop/vite.config.mts)排除 Vue 开发工具的[等待计时器](../../acceptance/preload-reentry-fixture.cjs)。

[下拉框边界检查](../../scripts/check-dropdown-boundary.mjs)约束共享呈现和焦点处理。项目搜索使用调用方提供的[主机和目录事实](browse/project-choices.ts)，缩小候选不会授予资格。表单和即时操作各自负责确认与恢复。

新会话与 TODO 共用[目标选择](connection/new/target.ts)，新建恢复时沿用原操作 ID 或请求 ID。[项目面板](projects/ProjectManager.vue)关闭后丢弃旧读取，返回列表时还原焦点。

## 编辑草稿

看板与任务侧栏共用[编辑器](edit/SessionEditor.vue)。桌面保存期间保留表单，拒绝后可重新核对、保存或取消。断线撤下表单，同一会话的旧回执不能结束后续编辑。网页和 MCP 提交后关窗，失败可重开恢复。[备注草稿](edit/drafts.ts)按账号、主机和会话隔离，存储不可用时保留内存副本。Chat 和 Work 草稿另核来源。在同一窗口重载后，只有账本版本与输入版本均未变化时，才提示核对未确认的管理选择，禁止自动重放。[中断回归](../runtime/board/cloud-drafts.test.ts) · [编辑确认](../../docs/subsystems/board-edits.zh.md) · [记录恢复](../../docs/subsystems/recovery.zh.md)

[浏览器回归](../../acceptance/board-interaction.test.mjs)的 `session placement updates immediately and reconciles without internal status feedback` 覆盖无回执时的即时落位、已生效但丢失的回执、旧回执回退和草稿恢复。

## 预览、原生路由和焦点

[栏目模板](SessionColumns.vue)共用计数、跳转和排序。只有会话列接受拖入。[会话卡片](card.tsx)在已归列和未归列时负责相同的打开操作，标题是键盘入口。[TODO 按钮](todo-card.tsx)共用标记，各自保留可用条件。

[回复预览](preview/ReplyPreview.vue)将读取回执绑定到本次打开的预览，并从回执计算显示状态。关闭后重新打开同一卡片也会产生新的读取。旧回执返回时不能改写正在阅读的正文。刷新读到旧轮次时，「查看新答复」仍可使用。[看板控制器](controller.ts)负责会话跳转，同一时间只提交一次打开请求。跳转失败时保留预览并允许重试。关闭预览需要还原焦点时，按卡片 ID 寻找当前可见且可用的标题，找不到则转到主机筛选器。桌面原生浮层的路由与焦点由[窗口宿主](../runtime/host.ts)管理。

编辑器、预览和看板布局共用[卡片 ID 选择器](session.ts)还原焦点和滚动位置。桌面浮层的主动关闭与原生路由变化适用不同的[还焦规则](../../docs/subsystems/session-board.zh.md#native-overlay-focus)。

浏览器用例 `preview accepts an empty reply, retries failures and ignores closed requests` 和 `preview keeps the newer reply offer after a stale snapshot and gates session navigation` 覆盖空回复、重试、迟到的回执、旧目录快照和跳转确认。[路由单测](../extensions/desktop/conversation-route.test.ts)的 `native navigation invalidates a reused conversation even when the router returns to it` 覆盖离开目标后又返回的情况。[宿主挂载夹具](../../acceptance/verify-host-mount.mjs)在卡片 DOM 已被替换时检查关窗后的焦点，真实桌面在此期间切换账号或重连的组合仍需现场核对。
