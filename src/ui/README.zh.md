# 看板页面与交互

[English](README.md) | 中文

## 页面入口和账号切换

[桌面入口](entry/desktop/mount.ts)将看板挂到窗口的 Shadow DOM，并支持打开原生会话。[网页](entry/standalone/web.ts)和 [MCP 页面](entry/standalone/mcp.ts)点卡片可预览回复。三者共用[挂载代码](mount.tsx)、[页面](BoardPage.vue)和[控制器](controller.ts)。「全部任务」高亮[当前主会话](../../docs/subsystems/desktop-requests.zh.md)。卡片操作和落位见[看板契约](../../docs/subsystems/session-board.zh.md)。

控制器同代并发读取共用一个 Promise，并拒收旧快照。快照读取和手动刷新失败共用错误提示。编辑期间可以暂缓同账号刷新。归档历史和 SSH 可用性读取已接纳快照。若已知的新旧账号范围不同，[挂载入口](mount.tsx)重建页面，隔离旧对话框和回执。

空列提示、连接摘要和已打开的连接详情共用一份[连接状态](health/banner.tsx)。

[共用样式](page.css)供看板和任务侧栏使用。看板组件局部样式在 [Vue 构建](entry/vue.mts)和[挂载入口](mount.tsx)登记，以便加载到 Shadow DOM。

栏目排序、优先级和 TODO 共用[菜单标记与定位](shared/positioned-menu.tsx)。[TODO 设置](todo-run-settings.ts)一起生成标签和选项。各控件负责自己的写入规则。

新会话与 TODO 共用[项目查找](connection/new/target.ts)。核对新建会话时沿用原操作 ID 或请求 ID。

[项目面板](projects/ProjectManager.vue)共用文本字段控件，关闭后丢弃旧读取，返回列表时还原焦点。

## 编辑草稿

看板和桌面任务侧栏共用[编辑器](edit/SessionEditor.vue)。保存前捕获本次编辑对象，防止旧回执清除后续草稿。重新核对更新状态和版本，保留已改的备注和搁置原因。保存成功清除草稿。取消时恢复打开时的草稿，或恢复保存失败时保留的值。[草稿键](edit/drafts.ts)包含宿主、会话和可用的账号范围。读取和清理旧键共用同一适用条件。浏览器存储不可用时保留内存副本。 [编辑确认规则](../../docs/subsystems/board-edits.zh.md) · [记录恢复](../../docs/subsystems/recovery.zh.md)

[浏览器回归](../../acceptance/board-interaction.test.mjs)的 `session placement follows confirmed data and keeps save internals off the board` 覆盖旧保存回执和已编辑备注。它未验证两个账号使用相同宿主、会话 ID 时，一端保存失败并恰好切换账号的完整交错。

## 预览、原生路由和焦点

[栏目模板](SessionColumns.vue)共用计数、跳转和排序。只有会话列接受拖入。[会话卡片](card.tsx)在已归列和未归列时负责相同的打开操作，标题是键盘入口。[TODO 按钮](todo-card.tsx)共用标记，各自保留可用条件。

[回复预览](preview/ReplyPreview.vue)将读取回执绑定到本次打开的预览，并从回执计算显示状态。关闭后重新打开同一卡片也会产生新的读取。旧回执返回时不能改写正在阅读的正文。刷新读到旧轮次时，「查看新答复」仍可使用。[看板控制器](controller.ts)负责会话跳转，同一时间只提交一次打开请求。跳转失败时保留预览并允许重试。关闭预览需要还原焦点时，按卡片 ID 寻找当前可见且可用的标题，找不到则转到主机筛选器。桌面原生浮层的路由与焦点由[窗口宿主](../runtime/host.ts)管理。

编辑器、预览和看板布局共用[卡片 ID 选择器](session.ts)还原焦点和滚动位置。桌面浮层的主动关闭与原生路由变化适用不同的[还焦规则](../../docs/subsystems/session-board.zh.md#native-overlay-focus)。

浏览器用例 `preview accepts an empty reply, retries failures and ignores closed requests` 和 `preview keeps the newer reply offer after a stale snapshot and gates session navigation` 覆盖空回复、重试、迟到的回执、旧目录快照和跳转确认。[路由单测](../extensions/desktop/conversation-route.test.ts)的 `native navigation invalidates a reused conversation even when the router returns to it` 覆盖离开目标后又返回的情况。[宿主挂载夹具](../../acceptance/verify-host-mount.mjs)在卡片 DOM 已被替换时检查关窗后的焦点，真实桌面在此期间切换账号或重连的组合仍需现场核对。
