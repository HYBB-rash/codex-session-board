# Codex Enhancer architecture

English | [中文](architecture.zh.md)

[Product principles](product-principles.md) define target behavior. This overview records implementation ownership, constraints, and evidence.

## Official window and extension boundary

Live session operations use the current Codex window's sign-in, connections, and native section mapping. A session displayed by the window is a navigation clue. Writes require an identity verifiable against the account and target host. [Connection reuse decision](../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.md) · [Desktop requests and connection ownership](subsystems/desktop-requests.md)

The official-window launcher uses a loopback debugging endpoint owned by Chromium. In the pipe experiment, the connection closed when its last holder exited. A port lets the board service reconnect while the official window keeps running and preserves the official bundle and signature. Loopback limits network origin. Other processes running as the same user can still reach the endpoint. [Launcher](../src/installer/official/launch.ts) · [Installation and recovery](../README.md)

## Native UI lifecycle

The [window runtime](../src/runtime/preload.ts) alone owns session management for the current native document. Sign-in, connections and loaded data can differ across windows, so one window cannot grant another its access. The [instance relay](../src/runtime/board/broker.ts) selects one window for public requests. Solid arrows show ownership. Dotted arrows show calls.

```mermaid
flowchart TD
    E[Electron main / official service] --> R[Board relay + storage]
    E --> W[Window watch IDs]
    D[DesktopRuntime] --> S[BoardService + CloudBoard]
    D --> C[DesktopConnection + native sends]
    D --> P[Observation timer + IPC]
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

All modes share the [UI host](../src/runtime/host.ts) and main conversation subscription. Collapsing the [drawer](subsystems/navigation.md) retains the view and suspends board polling and navigation. `unmountUi()` releases the UI. `mountUi()` reuses the services. A temporarily missing native slot follows the [sidebar reattachment rules](subsystems/sidebar.md). Reserve `stop()` for exit, replacement or failed initialization. Even without UI, `pagehide` retires the runtime. The next generation rechecks [connection ownership](subsystems/desktop-requests.md) and [session recovery](subsystems/recovery.md). Codex owns the executing Agent. See the [bundled reentry regression](../acceptance/preload-reentry-fixture.cjs).

Native mount points and editor bindings depend on the actual desktop build. Static analysis identifies candidates. Placement, navigation, submission, and teardown need verification in a window running the target build. [Sidebar](subsystems/sidebar.md) · [Navigation](subsystems/navigation.md) · [Composer](subsystems/composer.md)

## Board state boundary

The [session board](subsystems/session-board.md) reconciles data from Codex hosts and App workspaces. The [product ownership rules](product-principles.md#session-ownership) distinguish the owning Codex host from the installation-local management record for Chat and Work. The [edit](subsystems/board-edits.md) and [recovery](subsystems/recovery.md) contracts describe ordering constraints across these sources and the board's persistent state. See [source navigation](../src/README.md) for entry points and [acceptance](../acceptance/README.md) for native results.

Codex host lifecycle observation verifies termination separately from interruption attribution. Current turn identity, native ordering, and readback can establish a terminal fact even when a termination time or attribution is missing. Such a turn remains Blocked and uses the shared deferral and archive eligibility. Recovery is reserved for an unverifiable current fact, and a manual decision remains in force until a verified new execution phase takes control.

The installation ledger owns Chat and Work management. Explicit sync and [passive observation](subsystems/session-board.md#client-data) share identity checks but directory and decision commits are separate. Directory entries survive restart. Execution authority needs fresh verification on the current visit. [Recovery](product-principles.md#connectivity-and-recovery)
