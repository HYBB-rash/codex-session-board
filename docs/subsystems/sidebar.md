# Native task sidebar contract

English | [中文](sidebar.zh.md)

## Mount surface and ownership

The native sidebar can disappear temporarily during a route or layout change. The adapter detaches the existing view and lets the native sidebar show any available content. When the mount point returns, it reuses the view and keeps feature state. The window host applies and removes native section visibility. The feature supplies the view preference. Ownership stays with the host so teardown clears the visibility rules affecting Codex. [Sidebar adapter](../../src/runtime/sidebar-tasks.ts)

## Build evidence

Static inspection and real-window placement provide separate evidence. Layout conditions can make a mount ambiguous even on a reviewed build. When an unreviewed build uses legacy discovery, `ready` only shows that placement succeeded on that attempt. The sidebar mount and the floating conversation's native mode guard share one build registry. Before registering a build, check placement, native section restoration, teardown, and the mode guard in a real window. [Sidebar acceptance](../../acceptance/sidebar-layout-native-20261208.zh.md) · [Mode menu acceptance](../../acceptance/session-architecture-20261210.zh.md#原生模式菜单与浮窗)
