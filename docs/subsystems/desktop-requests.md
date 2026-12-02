# Desktop requests and connection ownership

English | [中文](desktop-requests.zh.md)

## Which reply can complete a request

Live operations from HTTP, CLI and MCP reach a desktop window through `createBoardBroker`. In the Electron relay only the receiving `WebContents` may settle a request. Another window presenting its ID must leave the original window able to reply. `pendingRequests.take` checks the window before removal. Destroying a window cancels only its requests. [Window relay](../../src/runtime/board/broker.ts) · [Pending requests and timeouts](../../src/runtime/requests.ts) · [Ownership and expiry tests](../../src/runtime/requests.test.ts)

[IPC parser results](../../src/extensions/desktop/main.ts) define native commands. Authenticated commands and conversation watches share account and host validation. The [native window](../../src/extensions/desktop/world.ts) and [connection adapter](../../src/extensions/desktop/connection.ts) share sidebar section fields. `besideBoard` defaults to `false` before forwarding. The preload and official-window bridge share [error text formatting](../../src/error-text.ts).

[Board storage](../../src/runtime/board/storage.ts) supplies the complete IPC channel names to both transports. Electron alone registers the TODO cache and project journal channels.

An App Server request targets a particular host. Two hosts can have the same thread ID. When `receiveReply` finds a mismatched host it fails the call. Foreign data cannot become a result. The two transports handle mismatches differently. Preserve each caller's behavior when changing the shared request table. [Desktop connection](../../src/extensions/desktop/connection.ts) · [Test](../../src/extensions/desktop/connection.test.ts) `identical thread IDs on different hosts require matching native response hosts`

Project creation and editing share receipt validation. Reads map project-not-found to `null`. Thread writes share typed dispatch and keep operation-specific readback.

## Reconnection and write outcomes

A matching host name cannot establish that a connection is still the one on which work started. `setConnection` advances its epoch when connection or catalog membership changes and cancels that host's in-flight requests. `assertCurrent` rejects stale handles. Account and window ownership require separate checks. After an account switch an old request may encounter the same thread and revision. A timeout ends the caller's wait. For potentially submitted writes follow the [recovery contract](recovery.md) to read back the result. [Connection test](../../src/extensions/desktop/connection.test.ts) `a disconnected catalog host retires pending reads and prior connection epochs` · [Account-switch service regressions](../../src/extensions/discovery.test.ts)

See the [decision record](../../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.md) for the reason to reuse the window and the independent SSH alternative. The window owner fixture uses a generic request table. Misdelivery between two actual windows awaits field verification. An earlier same-document reload in the official window left two listeners and poll timers, as recorded in the [reproduction index](../../acceptance/architecture-receipt-20261202.zh.md). A single subscription across reconnect is not an established guarantee.

<a id="instance-account"></a>

## Service instance and board account

The compatibility receipt identifies the service instance being called. The desktop account determines snapshot visibility. If the account changes while waiting for the desktop, both a successful result and offline fallback require revalidation to prevent the new account seeing the old account's data. For CLI reuse and stop decisions see the [command entry points](../../src/bin/README.md). For authorization and offline projections see the replacement-instance and account-switch regressions in the [compatibility service](../../src/compat/README.md).
