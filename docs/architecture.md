# Codex Enhancer architecture

English | [中文](architecture.zh.md)

[Product principles](product-principles.md) define target behavior. This overview records implementation ownership, constraints, and evidence.

## Official window and extension boundary

Live session operations use the current Codex window's sign-in, connections, and native section mapping. A session displayed by the window is a navigation clue. Writes require an identity verifiable against the account and target host. [Connection reuse decision](../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.md) · [Desktop requests and connection ownership](subsystems/desktop-requests.md)

The official-window launcher uses a loopback debugging endpoint owned by Chromium. In the pipe experiment, the connection closed when its last holder exited. A port lets the board service reconnect while the official window keeps running and preserves the official bundle and signature. Loopback limits network origin. Other processes running as the same user can still reach the endpoint. [Launcher](../src/installer/official/launch.ts) · [Installation and recovery](../README.md)

## Native UI lifecycle

Native mount points and editor bindings depend on the actual desktop build. Static analysis identifies candidates. Placement, navigation, submission, and teardown need verification in a window running the target build. [Sidebar](subsystems/sidebar.md) · [Navigation](subsystems/navigation.md) · [Composer](subsystems/composer.md)

## Board state boundary

The [session board](subsystems/session-board.md) reconciles data from Codex hosts and App workspaces. The [product ownership rules](product-principles.md#session-ownership) distinguish the owning Codex host from the installation-local management record for Chat and Work. The [edit](subsystems/board-edits.md) and [recovery](subsystems/recovery.md) contracts describe ordering constraints across these sources and the board's persistent state. See [source navigation](../src/README.md) for entry points and [acceptance](../acceptance/README.md) for native results.

Codex host lifecycle observation verifies termination separately from interruption attribution. Current turn identity, native ordering, and readback can establish a terminal fact even when a termination time or attribution is missing. Such a turn remains Blocked and uses the shared deferral and archive eligibility. Recovery is reserved for an unverifiable current fact, and a manual decision remains in force until a verified new execution phase takes control.

Chat and Work discovery and turn verification share [the current window’s client data](subsystems/session-board.md#client-data). The local catalog establishes only what the client has listed. Sessions without turn evidence use [recovery](product-principles.md#connectivity-and-recovery) without a separate cloud history request.
