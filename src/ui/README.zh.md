# 看板页面与交互

[English](README.md) | 中文

## 页面入口和账号切换

[桌面入口](entry/desktop/mount.ts)将看板挂到窗口的 Shadow DOM，并支持打开原生会话。[网页](entry/standalone/web.ts)和 [MCP 页面](entry/standalone/mcp.ts)点卡片可预览回复。三者共用[挂载代码](mount.tsx)、[页面](BoardPage.vue)和[控制器](controller.ts)。「全部任务」高亮[当前主会话](../../docs/subsystems/desktop-requests.zh.md)。卡片操作和落位见[看板契约](../../docs/subsystems/session-board.zh.md)。

账号变化、看板服务断开或浏览器从往返缓存恢复时[重新挂载](mount.tsx)。网页在网络变化时复核本地服务，快照返回 401 或 403 时撤销页面访问。[桌面订阅](../../acceptance/board-interaction-publishing.mjs)合并同步通知。每四秒检查是否补读，已订阅的健康快照在十二秒内跳过补读。

[控制器](controller.ts)按未筛选的活动与归档快照核对会话身份和本次访问。撤权或同 ID 换代时，撤下编辑器、预览、归档正文、复制链接与[近期结果](archive/recent-results.ts)，废弃旧读取和提示。保留按身份隔离的草稿。排序预览使用本地副本，新快照取代预览后，旧回执不能回写。

空列提示、连接摘要和已打开的连接详情共用一份[连接状态](health/banner.tsx)。

[共用样式](page.css)供看板和任务侧栏使用。看板组件局部样式在 [Vue 构建](entry/vue.mts)和[挂载入口](mount.tsx)登记，以便加载到 Shadow DOM。

[桌面构建](entry/desktop/vite.config.mts)排除 Vue 开发工具的[等待计时器](../../acceptance/preload-reentry-fixture.cjs)。

[下拉框边界检查](../../scripts/check-dropdown-boundary.mjs)约束共享呈现和焦点处理。项目搜索使用调用方提供的[主机和目录事实](browse/project-choices.ts)，缩小候选不会授予资格。ChatGPT Chat 和 ChatGPT Work 只标明来源。可在新建时选已有项目，调整项目由官方菜单处理。表单和即时操作各自负责确认与恢复。

新建会话时，[目标选择](connection/new/target.ts)只请求打开官方输入页。首发由用户在原生 Composer 中确认。恢复新建时沿用原操作 ID 或请求 ID。远程连接入口只打开 Codex 设置。[项目面板](projects/ProjectManager.vue)关闭后丢弃旧读取，返回列表时还原焦点。

## 编辑草稿

看板与任务侧栏共用[编辑器](edit/SessionEditor.vue)。桌面保存期间保留表单，拒绝后可重新核对、保存或取消。断线撤下表单，同一会话的旧回执不能结束后续编辑。网页和 MCP 提交后关窗，失败可重开恢复。[备注草稿](edit/drafts.ts)按账号、主机和会话隔离，存储不可用时保留内存副本。Chat 和 Work 草稿另核来源。在同一窗口重载后，只有账本版本与输入版本均未变化时，才提示核对未确认的管理选择，禁止自动重放。[中断回归](../runtime/board/cloud-drafts.test.ts) · [编辑确认](../../docs/subsystems/board-edits.zh.md) · [记录恢复](../../docs/subsystems/recovery.zh.md)

[浏览器回归](../../acceptance/board-interaction.test.mjs)的 `session placement updates immediately and reconciles without internal status feedback` 覆盖无回执时的即时落位、已生效但丢失的回执、旧回执回退和草稿恢复。

## 预览、原生路由和焦点

[栏目模板](SessionColumns.vue)只统计四个状态下的真实会话。已归列和未归列的[会话卡片](card.tsx)都能从标题用键盘打开。桌面[优先级](priority.tsx)只接受与当前会话身份相符的记录键。临时显示和写入回执都绑定该主机的本次访问。网页和 MCP 只读。

[回复预览](preview/ReplyPreview.vue)只接收本次打开后的读取回执。旧快照不能撤销新答复入口。[控制器](controller.ts)同一时间只提交一次跳转，失败后保留预览供重试。关闭后还焦至卡片标题或主机筛选器。原生浮层由[窗口宿主](../runtime/host.ts)管理。

编辑器、预览和看板布局共用[卡片 ID 选择器](session.ts)还原焦点和滚动位置。桌面浮层的主动关闭与原生路由变化适用不同的[还焦规则](../../docs/subsystems/session-board.zh.md#native-overlay-focus)。

[浏览器回归](../../acceptance/board-interaction.test.mjs)覆盖空答复、重试和旧回执。[路由单测](../extensions/desktop/conversation-route.test.ts)核对离开目标后再返回的情形。[挂载夹具](../../acceptance/verify-host-mount.mjs)检查卡片 DOM 替换后的还焦。真实桌面在此期间切换账号或重连的组合仍需现场核对。

[归档控制](archive/controls.ts)在卡片、侧栏与已核实的恢复区目标间共用尝试。刷新不能替换按下时的目标。说明拦截点击的原因和待核对的结果。不可操作时隐藏入口或说明原因。
