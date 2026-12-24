# Codex Enhancer architecture

English | [中文](architecture.zh.md)

[Product principles](product-principles.md) define target behavior. This overview records implementation ownership, constraints, and evidence.

## Official window and extension boundary

The official client handles agent execution. Enhancer manages sessions through the current window’s sign-in and connections. Native sections provide historical positions only. A displayed session is a navigation clue. Writes require verification of the target session’s identity for that account on the owning Codex host or in the ChatGPT workspace. [Connection reuse decision](../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.md) · [Desktop requests and connection ownership](subsystems/desktop-requests.md)

The [standalone launcher](../src/bin/codex-enhancer.ts) uses the installed official application and its default profile. Codex owns its signature, resources, sign-in and sandbox. The launcher checks the build and existing instances before connecting over loopback and loading the runtime in the native window. Failed checks leave the native entry available. Historical copies, archive replacement and Mac module reloads are outside the launch path. [Installation boundary](../src/installer/README.md)

The [controller](../src/installer/official/board.ts) accepts a specific launch through its parent. Per-user exclusion, process birth, listener scope, both socket endpoints, target, main frame, loader and unique execution context are independent checks. The bridge accepts calls only from that context. Navigation, target loss or expired evidence requires fresh checks. The [renderer retires itself](../src/ui/entry/official/inject.ts) on heartbeat loss. Stopping the controller leaves Codex running. Quit the host completely and check the port. Loopback limits network reach. Other local processes can still connect. Enable only on trusted devices.

Mac startup checks both loopback families with temporary listeners. [System socket samples](../src/installer/official/mac-network.ts) are matched against process descriptors, the profile lock and connected peers. Windows binds the registered Store instance and publishes each revision exclusively to a [private local NTFS directory](../src/extensions/session-authority/windows-ledger.ts). The default parent may carry one restricted read and execute grant for the local Codex sandbox group. The ledger blocks inheritance and checks file permissions on each commit. Fedora manages only its own verified entry. These checks grant no release or migration approval.

Window connections and native modes need separate checks. Host identity on the [currently bound client](../src/runtime/window-rpc.ts) does not establish that the window has a unique mode control. The menu also depends on [native selection and command registration](../src/extensions/desktop/native-modules.ts). The [sidebar](../src/runtime/sidebar-tasks.ts) takes over only on verified builds and layouts.

Provenance and behavior in an [isolated trial](../scripts/compatibility/trial.mjs) grant no access to the daily profile. The launcher and renderer share [exact profiles](../src/extensions/desktop/fedora-profiles.ts) for new Fedora builds. Only human-reviewed product delivery can add one, not a repair Agent.

Window protocol 2 isolates installation state and host ledgers from old writers. Each installation owns `state/window-v2/`. Each account has its own v2 host task journal. Installation checks are independent of host session reconciliation. Hosts access only the current journals for the active account. The independent [recovery kit](../recovery/README.md) grants no runtime or write authority. See [platform verification and recovery delivery](../acceptance/official-window-convergence-20261214.zh.md) for acceptance and cutover conditions.

## Native UI lifecycle

The [window runtime](../src/runtime/preload.ts) alone owns session management for the current native document. Sign-in, connections and loaded data can differ across windows, so one window cannot grant another its access. The [instance relay](../src/runtime/board/broker.ts) selects one window for public requests. Solid arrows show ownership. Dotted arrows show calls.

```mermaid
flowchart TD
    E[Official window controller] --> R[Board relay + storage]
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

## Language ownership

The [presentation layer](../src/ui/language.ts) shares one language subscription across surfaces in a document. Switching must leave the session controller, visits and native subscriptions intact. Independent processes need local [resources](../src/i18n/core.ts) before a host connection exists. Keep persistent and protocol values independent of translations. Resolve long-lived feedback at display time, keeping names, model output and external details separate.

In [isolated Fedora windows](../acceptance/live/run-languages.mjs), the official document language tracked client settings while the browser language tracked the system. Treat this as a property of tested builds. A new display language grants no authority to identify a native control. Verify [native compatibility](../src/runtime/mode-menu.ts) independently, including transitions with conflicting signals.

Chrome can ask users to review an app update when an installed PWA changes its name. Keep the [installation name](../src/ui/assets/manifest.webmanifest) stable and localize the page title and [app description](../src/i18n/standalone.ts).

## Board state boundary

The [session board](subsystems/session-board.md) verifies [session identity](../src/extensions/desktop/identity.ts) against the Codex host or ChatGPT workspace independently of window mode and execution environment. The [product ownership rules](product-principles.md#session-ownership) distinguish the owning Codex host from the installation-local management record for Work. The [edit](subsystems/board-edits.md) and [recovery](subsystems/recovery.md) contracts describe ordering constraints across these sources and the board's persistent state. See [source navigation](../src/README.md) for entry points and [acceptance](../acceptance/README.md) for native results.

[Native eligibility](product-principles.md) is independent of management state. Archiving depends on the client’s current session, schedules, navigation and undo context. A host write alone bypasses that handling. The [window](../src/runtime/window-archive.ts) or [conversation provider](../src/extensions/desktop/cloud-archive.ts) executes the operation. Management reconciles its view against the outcome.

Codex checks distinguish the owning ledger, the current connection and the executing instance. An unloaded observer can report an active turn as interrupted. Interruption and system failure require a matching durable boundary. A user stop also requires a native action receipt in the current window. [Phase evaluation](../src/extensions/activity.ts) and [recovery](subsystems/recovery.md) constrain placement and writes.

The [board](../src/runtime/board/authority/cloud-board.ts) distinguishes Work using the origin recorded by the client. Here `cloud` identifies the ChatGPT workspace data channel and says nothing about where execution occurs. Explicit sync and [passive observation](subsystems/session-board.md#client-data) share identity checks but directory and decision commits are separate. Directory entries survive restart. Operations that depend on execution facts require fresh eligibility checks on the current visit. [Recovery](product-principles.md#connectivity-and-recovery)

[Window notifications](../src/runtime/board/observation.ts) wake checks for the affected session. Signals can repeat or go missing, and the ledger owner may lack the executing turn. Each check stages its reads while the view retains stable rows for the same visit. Writes recheck authority. Connection replacement revokes the old visit. The [preservation tool](../scripts/session-retirement.md) handles retired data separately.
