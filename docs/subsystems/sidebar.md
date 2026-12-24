# Native task sidebar contract

English | [中文](sidebar.zh.md)

## Mount surface and ownership

Native shortcuts vary by account and customization and can appear after the session list mounts. Enhancer projects and sessions share the native scroll area as a separate section after the native content. This lets the client add or reorder shortcuts without requiring a known last item.

[Scrollbars](../../src/sidebar/scrollbar.ts) keep their native space so titles truncate at the same point as the thumb fades. Holding the thumb still pauses scroll events, so the timer starts when the gesture ends. A mode switch or view detachment can interrupt delivery of the end event. Both scroll areas clear the previous gesture at that boundary.

The native sidebar can disappear temporarily during a route or layout change. The adapter detaches the existing view and lets the native sidebar show any available content. When the mount point returns, it reuses the view and keeps feature state. The window host removes the section visibility rules on teardown so they cannot affect Codex afterwards. [Sidebar adapter](../../src/runtime/sidebar-tasks.ts)

The [official mode](../../src/extensions/desktop/world.ts) shares the window scope observer with the main conversation. The [window selection](../../src/extensions/desktop/product-mode.ts) adds an optional Enhancer sidebar to that mode. The native menu handles changes to the other official mode. Only a confirmed change leaves Enhancer, so a failed switch keeps the current UI. Selecting the underlying mode dismisses the sidebar directly. Repeated selections, cancellation and remounts do not start a new visit. Command numbers carry no Enhancer semantics. `switchToMode3` belongs to Codex. [Menu integration](../../src/runtime/mode-menu.ts) · [Isolated checks](../../acceptance/native-modes.zh.md)

The command palette temporarily detaches the sidebar. Reselecting the underlying mode leaves the native value unchanged. Use execution of an eligible [native command](../../src/extensions/desktop/mode-commands.ts) as evidence, checking permission again when the same button and sidebar return. Availability queries during search do not count as execution. The client still handles the command when the Enhancer sidebar closes.

## Session details and archiving

The native scroller clips fixed descendants and its scrollbar can intercept clicks. The drawer handle and [tooltip](../../src/ui/entry/desktop/task-info.tsx) use the browser top layer. The handle remains a sidebar control, leaving native shortcuts and Escape available. Hide it while the mode menu is open because that menu can extend beyond a narrow sidebar. The tooltip closes on scroll and only appears after pointer movement or explicit focus, so rows passing under a stationary pointer cannot trigger it.

The [sidebar subscription](../../src/runtime/board/task-sidebar.ts) merges both directories for one visit. While the sidebar is hidden, native updates preserve confirmed cloud rows only for the same live visit. A disconnect or a new visit withdraws those rows immediately. Reopening requests a fresh view because an unchanged native directory can suppress notifications. A local publication while cloud rows are loading cannot revoke pending cloud operations. Window [session changes](../../src/ui/session-changes.ts) own [archive attempts](../../src/ui/archive/attempts.ts). Both surfaces use the [same operations](../../src/ui/archive/controls.ts). The board page owns history pagination and focus restoration. [Display and confirmation](../product-principles.md#archive) · [Lost receipts](recovery.md)

Native Work operations run in another script context. The sidebar listens for [synchronous checks](../../src/extensions/desktop/sidebar-archive.ts) during one archive attempt. The initiating window's live mount checks account, visit, origin, session and original selection. Loss of authority before dispatch rejects the request. Unconfirmed dispatches remain subject to [journal reconciliation](../../src/runtime/board/authority/cloud-write-journal.ts). Board page identity and navigation remain independent. The [browser fixture](../../acceptance/board-interaction-sidebar.mjs) supplies native replies. Signed-in verification remains necessary. The [isolated desktop test](../../acceptance/live/sidebar/native-archive.mjs) uses dedicated local sessions.

## Build evidence

Static inspection and real-window placement provide separate evidence. Layout conditions can make a mount ambiguous even on a reviewed build. When an unreviewed build uses legacy discovery, `ready` only shows that placement succeeded on that attempt. The sidebar mount and the floating conversation's native mode guard share one build registry. Before registering a build, check placement, native section restoration, teardown, and the mode guard in a real window. [Sidebar acceptance](../../acceptance/sidebar-layout-native-20261208.zh.md) · [Mode menu acceptance](../../acceptance/session-architecture-20261210.zh.md#原生模式菜单与浮窗)
