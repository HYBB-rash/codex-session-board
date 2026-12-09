# Native task sidebar contract

English | [中文](sidebar.zh.md)

## Mount surface and ownership

The native sidebar can disappear temporarily during a route or layout change. The adapter detaches the existing view and lets the native sidebar show any available content. When the mount point returns, it reuses the view and keeps feature state. The window host applies and removes native section visibility. The feature supplies the view preference. Ownership stays with the host so teardown clears the visibility rules affecting Codex. [Sidebar adapter](../../src/runtime/sidebar-tasks.ts)

## Build evidence

Static source candidates and real-window placement are separate evidence. Layout conditions can make a mount ambiguous even on a reviewed build. When an unreviewed build uses legacy discovery, `ready` only shows that placement succeeded on that attempt. Before registering a new verified build, check placement, native section restoration, and teardown in a real window. [Build receipt](../../acceptance/sidebar-layout-builds-20261208.zh.md) · [Native acceptance](../../acceptance/sidebar-layout-native-20261208.zh.md)
