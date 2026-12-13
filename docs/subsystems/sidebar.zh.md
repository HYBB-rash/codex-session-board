# 原生任务侧栏契约

[English](sidebar.md) | 中文

## 挂载面与所有权

原生侧栏可能在切换路由或布局时暂时消失。适配器暂时摘下现有视图，由原生侧栏继续展示可用内容。挂载点回来时复用同一视图，保留功能状态。窗口宿主负责撤销分区样式，避免卸载后继续影响 Codex。[侧栏适配器](../../src/runtime/sidebar-tasks.ts)

[官方模式](../../src/extensions/desktop/world.ts)与主会话共用当前窗口的作用域观察。[窗口选择](../../src/extensions/desktop/product-mode.ts)只在该官方模式上叠加本次选择的 Enhancer。选择另一官方项由原菜单执行，读回变化才离开 Enhancer，失败时保留当前界面。选择底下已生效的官方项可以直接撤销增强侧栏。重复选择、菜单取消和重挂都不重新进入。命令编号不表示增强模式，`switchToMode3` 属于 Codex。[菜单接入](../../src/runtime/mode-menu.ts) · [隔离实测](../../acceptance/native-modes.zh.md)

## 构建证据

静态源码候选与实际窗口挂载是两层证据。已审阅构建仍可能因布局条件出现歧义。未审阅构建沿用旧定位时，`ready` 仅证明该次放置成功。侧栏挂载和浮窗对原生模式菜单的限制共用构建登记。登记前须在实际窗口核对侧栏定位、恢复原生分区、卸载及菜单限制。[侧栏验收](../../acceptance/sidebar-layout-native-20261208.zh.md) · [模式菜单验收](../../acceptance/session-architecture-20261210.zh.md#原生模式菜单与浮窗)
