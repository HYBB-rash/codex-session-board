# 原生任务侧栏契约

[English](sidebar.md) | 中文

## 挂载面与所有权

原生功能入口会随账号和自定义排序变化，也可能在会话区挂载后才出现。增强项目和会话共用原生滚动区，作为独立分区跟在原生内容之后。这样原生导航可以自行增减功能，无需约定最后一个入口。

[滚动条](../../src/sidebar/scrollbar.ts)保留原生占位，避免显隐时改变标题截断位置。拖住滑块不动也会暂停滚动事件，因此从手势结束时开始计时。切换模式或摘下视图可能收不到结束事件，两层滚动区都要在此时清除旧手势。

原生侧栏可能在切换路由或布局时暂时消失。适配器暂时摘下现有视图，由原生侧栏继续展示可用内容。挂载点回来时复用同一视图，保留功能状态。窗口宿主负责撤销分区样式，避免卸载后继续影响 Codex。[侧栏适配器](../../src/runtime/sidebar-tasks.ts)

[官方模式](../../src/extensions/desktop/world.ts)与主会话共用当前窗口的作用域观察。[窗口选择](../../src/extensions/desktop/product-mode.ts)只在该官方模式上叠加本次选择的 Enhancer。选择另一官方项由原菜单执行，读回变化才离开 Enhancer，失败时保留当前界面。选择底下已生效的官方项可以直接撤销增强侧栏。重复选择、菜单取消和重挂都不重新进入。命令编号不表示增强模式，`switchToMode3` 属于 Codex。[菜单接入](../../src/runtime/mode-menu.ts) · [隔离实测](../../acceptance/native-modes.zh.md)

命令面板会短暂移走侧栏。重新选择底下已生效的模式不会改变原生模式值，须以获准执行的[原生命令](../../src/extensions/desktop/mode-commands.ts)为依据，在同一按钮和侧栏恢复时复验资格。搜索时的可用性查询不代表执行，退出增强侧栏后仍由客户端处理原命令。

## 会话详情与归档

原生滚动区会裁剪固定定位的后代，滚动条也会占用点击区域。展开拉手与[信息气泡](../../src/ui/entry/desktop/task-info.tsx)都在浏览器顶层显示。拉手仍是侧栏操作，不接管原生快捷键或 Escape。模式菜单在窄侧栏上可能伸出边界，展开期间须让出命中区域。信息气泡在滚动时撤下，只有指针移动或用户主动聚焦才触发显示，避免静止指针命中新行。

[侧栏订阅](../../src/runtime/board/task-sidebar.ts)合并同次访问的两类目录。隐藏期间本机数据变动不能抹掉同一次有效访问已确认的云端列表，断线或换代则须立即撤下。原生目录未变时刷新可能不发通知，因此重新显示时要主动核对。云端读取期间先发布本机结果，不能据此撤销仍在途的云端操作。窗口通过[会话变更](../../src/ui/session-changes.ts)持有[归档尝试](../../src/ui/archive/attempts.ts)。[操作](../../src/ui/archive/controls.ts)在两处复用，历史分页和还焦仍归看板页面。[显示与确认](../product-principles.zh.md#archive) · [丢回执恢复](recovery.zh.md)

Work 和 Work 的原生操作在另一个脚本环境执行。侧栏为本次归档临时监听[同步校验事件](../../src/extensions/desktop/sidebar-archive.ts)。发起窗口的实际挂载核对账号、访问、来源、会话和原选择。派发前失效则拒绝，派发后未确认则由[原写入登记](../../src/runtime/board/authority/cloud-write-journal.ts)继续核对。看板页面和导航标识独立。[浏览器夹具](../../acceptance/board-interaction-sidebar.mjs)控制原生回执，不能替代登录现场验证。[隔离客户端归档](../../acceptance/live/sidebar/native-archive.mjs)使用专用本机会话。

## 构建证据

静态源码候选与实际窗口挂载是两层证据。已审阅构建仍可能因布局条件出现歧义。未审阅构建沿用旧定位时，`ready` 仅证明该次放置成功。侧栏挂载和浮窗对原生模式菜单的限制共用构建登记。登记前须在实际窗口核对侧栏定位、恢复原生分区、卸载及菜单限制。[侧栏验收](../../acceptance/sidebar-layout-native-20261208.zh.md) · [模式菜单验收](../../acceptance/session-architecture-20261210.zh.md#原生模式菜单与浮窗)
