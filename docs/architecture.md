# Codex Enhancer architecture

English | [中文](architecture.zh.md)

[Product principles](product-principles.md) define target behavior. This overview records implementation ownership, constraints, and evidence.

## Official window and extension boundary

The official client handles agent execution. Enhancer manages sessions through the current window’s sign-in and connections. Native sections provide historical positions only. A displayed session is a navigation clue. Writes require verification of the target session’s identity for that account on the owning Codex host or in the ChatGPT workspace. [Connection reuse decision](../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.md) · [Desktop requests and connection ownership](subsystems/desktop-requests.md)

The official-window launcher uses a loopback debugging endpoint owned by Chromium. In the pipe experiment, the connection closed when its last holder exited. A port lets the board service reconnect while the official window keeps running and preserves the official bundle and signature. Loopback limits network origin. Other processes running as the same user can still reach the endpoint. [Launcher](../src/installer/official/launch.ts) · [Installation and recovery](../README.md)

On macOS, [writer conflict notices](../src/installer/official/notice-loader.ts) attach before the native modules load. A renderer update can change module names and bindings, so an installation receipt applies only to that renderer. An unknown build keeps native notices. Draft text or a selected file prevents reload. A notice alone provides no execution evidence or retry authority.

## Native UI lifecycle

The [window runtime](../src/runtime/preload.ts) alone owns session management for the current native document. Sign-in, connections and loaded data can differ across windows, so one window cannot grant another its access. The [instance relay](../src/runtime/board/broker.ts) selects one window for public requests. Solid arrows show ownership. Dotted arrows show calls.

```mermaid
flowchart TD
    E[Electron main / official service] --> R[Board relay + storage]
    E --> W[Window watch IDs]
    D[DesktopRuntime] --> S[BoardService + CloudBoard]
    D --> C[DesktopConnection + native sends]
    D --> P[Native events + bounded checks + IPC]
    D --> U[UiHost]
    R -.-> D
    C -.-> W
    P -.-> S
    U --> T[Task sidebar]
    U --> B[Board]
    B --> O[Overlay + focus]
    T -.-> S
    B -.-> S
```

In the [three tested RPM builds](../acceptance/native-modes.zh.md), the native sidebar modes `work` and `codex` read by the [desktop binding](../src/extensions/desktop/world.ts) correspond to ChatGPT Work and Codex respectively. The [menu](../src/runtime/mode-menu.ts) adds Enhancer. [Window state](../src/extensions/desktop/product-mode.ts) tracks the enhanced sidebar separately. A local Codex session can remain current after switching to ChatGPT Work.

All three UI choices share the [UI host](../src/runtime/host.ts) and main conversation subscription. Collapsing the [drawer](subsystems/navigation.md) retains the view and suspends board polling and navigation. `unmountUi()` releases the UI. `mountUi()` reuses the services. A temporarily missing native slot follows the [sidebar reattachment rules](subsystems/sidebar.md). Reserve `stop()` for exit, replacement or failed initialization. Even without UI, `pagehide` retires the runtime. The next generation rechecks [connection ownership](subsystems/desktop-requests.md) and [session recovery](subsystems/recovery.md). See the [bundled reentry regression](../acceptance/preload-reentry-fixture.cjs).

Native mount points and editor bindings depend on the actual desktop build. Static analysis identifies candidates. Placement, navigation, submission, and teardown need verification in a window running the target build. [Sidebar](subsystems/sidebar.md) · [Navigation](subsystems/navigation.md) · [Composer](subsystems/composer.md)

## Board state boundary

The [session board](subsystems/session-board.md) verifies [session identity](../src/extensions/desktop/identity.ts) against the Codex host or ChatGPT workspace independently of window mode and execution environment. The [product ownership rules](product-principles.md#session-ownership) distinguish the owning Codex host from the installation-local management record for Chat and Work. The [edit](subsystems/board-edits.md) and [recovery](subsystems/recovery.md) contracts describe ordering constraints across these sources and the board's persistent state. See [source navigation](../src/README.md) for entry points and [acceptance](../acceptance/README.md) for native results.

Codex checks distinguish the owning ledger, the current connection and the executing instance. An unloaded observer can report an active turn as interrupted. Interruption and system failure require a matching durable boundary. A user stop also requires a native action receipt in the current window. [Phase evaluation](../src/extensions/activity.ts) and [recovery](subsystems/recovery.md) constrain placement and writes.

The [board](../src/runtime/board/authority/cloud-board.ts) distinguishes Chat and Work using the origin recorded by the client. Here `cloud` identifies the ChatGPT workspace data channel and says nothing about where execution occurs. Explicit sync and [passive observation](subsystems/session-board.md#client-data) share identity checks but directory and decision commits are separate. Directory entries survive restart. Operations that depend on execution facts require fresh eligibility checks on the current visit. [Recovery](product-principles.md#connectivity-and-recovery)

[Window notifications](../src/runtime/board/observation.ts) wake checks for the affected session. Signals can repeat or go missing, and the ledger owner may lack the executing turn. Each check stages its reads while the view retains stable rows for the same visit. Writes recheck authority. Connection replacement revokes the old visit. The [preservation tool](../scripts/session-retirement.md) handles retired data separately. The runtime uses session priorities and the migration conflict list.
