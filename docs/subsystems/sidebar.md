# Native task sidebar contract

English | [中文](sidebar.zh.md)

## Mount surface and ownership

The native sidebar can disappear temporarily during a route or layout change. The adapter detaches the existing view and lets the native sidebar show any available content. When the mount point returns, it reuses the view and keeps feature state. The window host removes the section visibility rules on teardown so they cannot affect Codex afterwards. [Sidebar adapter](../../src/runtime/sidebar-tasks.ts)

The [official mode](../../src/extensions/desktop/world.ts) shares the window scope observer with the main conversation. The [window selection](../../src/extensions/desktop/product-mode.ts) adds an optional Enhancer sidebar to that mode. The native menu handles changes to the other official mode. Only a confirmed change leaves Enhancer, so a failed switch keeps the current UI. Selecting the underlying mode dismisses the sidebar directly. Repeated selections, cancellation and remounts do not start a new visit. Command numbers carry no Enhancer semantics. `switchToMode3` belongs to Codex. [Menu integration](../../src/runtime/mode-menu.ts) · [Isolated checks](../../acceptance/native-modes.zh.md)

## Build evidence

Static inspection and real-window placement provide separate evidence. Layout conditions can make a mount ambiguous even on a reviewed build. When an unreviewed build uses legacy discovery, `ready` only shows that placement succeeded on that attempt. The sidebar mount and the floating conversation's native mode guard share one build registry. Before registering a build, check placement, native section restoration, teardown, and the mode guard in a real window. [Sidebar acceptance](../../acceptance/sidebar-layout-native-20261208.zh.md) · [Mode menu acceptance](../../acceptance/session-architecture-20261210.zh.md#原生模式菜单与浮窗)
