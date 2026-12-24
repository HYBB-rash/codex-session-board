# 看板页面与交互

[English](README.md) | 中文

## 页面入口和账号切换

[桌面入口](entry/desktop/mount.ts)将看板挂到窗口的 Shadow DOM，并支持打开原生会话。[网页](entry/standalone/web.ts)和 [MCP 页面](entry/standalone/mcp.ts)点卡片可预览回复。三者共用[挂载代码](mount.tsx)、[页面](BoardPage.vue)和[控制器](controller.ts)。「全部任务」高亮[当前主会话](../../docs/subsystems/desktop-requests.zh.md)。卡片操作和落位见[看板契约](../../docs/subsystems/session-board.zh.md)。

账号变化、看板服务断开或浏览器从往返缓存恢复时[重新挂载](mount.tsx)。[切换语言](language.ts)保留挂载。网页在网络变化时复核本地服务，快照返回 401 或 403 时撤销页面访问。[桌面订阅](../../acceptance/board-interaction-publishing.mjs)合并同步通知。每四秒检查是否补读，已订阅的健康快照在十二秒内跳过补读。

[控制器](controller.ts)按未筛选的活动与归档快照核对会话身份和本次访问。撤权或同 ID 换代时，撤下编辑器、预览、归档正文、复制链接与[近期结果](archive/recent-results.ts)，废弃旧读取和提示。保留按身份隔离的草稿。排序预览使用本地副本，新快照取代预览后，旧回执不能回写。

单列空着就留白。[整板提示](browse/empty.tsx)与连接详情共用[读取状态](health/banner.tsx)，避免把读取失败当作没有会话。目录重读保留项目范围，后台更新让操作消失时只接回原有焦点。

看板与侧栏的主题变量无法跨根节点继承。局部样式在 [Vue 构建](entry/vue.mts)和[挂载入口](mount.tsx)登记。

[桌面构建](entry/desktop/vite.config.mts)排除 Vue 开发工具的[等待计时器](../../acceptance/preload-reentry-fixture.cjs)。

[范围外提醒](browse/attention.ts)只看未经筛选的已确认快照，避免把移除项目的乐观预览当成无归属的证据。[项目切换器](browse/project-switcher.tsx)展开期间保留原有行的位置，避免分批读取替换指针下的目标。[范围内搜索](browse/filters.ts)可沿用关键词扩至所有项目。历史缓存与归档分开查询。

[下拉框边界检查](../../scripts/check-dropdown-boundary.mjs)约束共享呈现和焦点处理。项目搜索使用调用方提供的[主机和目录事实](browse/project-choices.ts)，缩小候选不会授予资格。可在新建时选已有项目，调整项目由官方菜单处理。表单和即时操作各自负责确认与恢复。

新建会话时，[目标选择](connection/new/target.ts)只请求打开官方输入页。首发由用户在原生 Composer 中确认。恢复新建时沿用原操作 ID 或请求 ID。远程连接入口只打开 Codex 设置。[项目面板](projects/ProjectManager.vue)关闭后丢弃旧读取，返回列表时还原焦点。

## 编辑草稿

[桌面听写](../extensions/desktop/sticky-dictation.ts)仅在[已核实的版本](../extensions/desktop/fedora-modules.ts)借用当前窗口空闲的录音器，不操作会话输入框。一次[麦克风按下](edit/board-voice.ts)只对当时的搁置和账号授权有效。刷新和恢复草稿都不能延续这次意图。识别结果可能反复修订，中间文本不写入可恢复草稿。[润色](entry/desktop/assistance.ts)只接收最终转写，跳过时直接采用原文。只有用户主动在[卡片](shared/card/StickyRecorder.tsx)上停止听写才直接保存最终结果。编辑器内听写仍需确认。

看板和侧栏的[搁置决定](edit/edits.ts)与[便签](edit/StickyEditor.vue)分开保存。空便签方便日后补写。[提示语](shared/card/sticky-prompts.ts)与[配色](shared/card/sticky-color.ts)只在本机记忆，刷新保留，提示不写入会话。

桌面[编辑器](edit/SessionEditor.vue)与各端便利贴编辑器等待保存回执，网页和 MCP 的其他表单提交后关窗。断线撤下表单，旧回执不能结束后续编辑。

[草稿](edit/drafts.ts)按字段、账号、主机和会话隔离，Work 另核来源。普通备注在存储不可用时保留内存副本。[中断的便签](../runtime/board/cloud-drafts.test.ts)须匹配账本版本与输入版本，交由用户核对。[落位回归](../../acceptance/board-interaction.test.mjs) · [编辑确认](../../docs/subsystems/board-edits.zh.md) · [记录恢复](../../docs/subsystems/recovery.zh.md)

## 预览、原生路由和焦点

[各列](SessionColumns.vue)按确认状态计数，独立[按时间排序](sorting.ts)。[标题](card.tsx)可单独打开会话。[菜单](card-menu.tsx)与拖放共用[资格判断](session.ts)，取消搁置依据原生状态。

[回复预览](preview/ReplyPreview.vue)只接收本次打开后的读取回执。旧快照不能撤销新答复入口。[控制器](controller.ts)同一时间只提交一次跳转，失败后保留预览供重试。关闭后还焦至卡片标题或看板标题上的项目切换器。原生浮层由[窗口宿主](../runtime/host.ts)管理。

编辑器、预览和看板布局共用[卡片 ID 选择器](session.ts)还原焦点和滚动位置。桌面浮层的主动关闭与原生路由变化适用不同的[还焦规则](../../docs/subsystems/session-board.zh.md#native-overlay-focus)。

[浏览器回归](../../acceptance/board-interaction.test.mjs)覆盖空答复、重试和旧回执。[路由单测](../extensions/desktop/conversation-route.test.ts)核对离开目标后再返回的情形。[挂载夹具](../../acceptance/verify-host-mount.mjs)检查卡片 DOM 替换后的还焦。真实桌面在此期间切换账号或重连的组合仍需现场核对。

看板和侧栏共用[归档尝试](archive/controls.ts)。刷新保留按下时的目标，失败说明原因。主动归档或菜单移列后，[焦点](layout.ts)优先交给原列下一张的同一操作，不可用时落到标题。
