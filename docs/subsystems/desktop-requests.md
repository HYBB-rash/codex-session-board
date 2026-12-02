# Desktop requests and connection ownership

English | [中文](desktop-requests.zh.md)

## Which reply can complete a request

Live operations from HTTP, CLI and MCP reach a desktop window through `createBoardBroker`. In the Electron relay only the receiving `WebContents` may settle a request. Another window presenting its ID must leave the original window able to reply. `pendingRequests.take` checks the window before removal. Destroying a window cancels only its requests. [Window relay](../../src/runtime/board/broker.ts) · [Pending requests and timeouts](../../src/runtime/requests.ts) · [Ownership and expiry tests](../../src/runtime/requests.test.ts)

[IPC parser results](../../src/extensions/desktop/main.ts) define native commands. Authenticated commands and conversation watches share account and host validation. The [native window](../../src/extensions/desktop/world.ts) and [connection adapter](../../src/extensions/desktop/connection.ts) share sidebar section fields. `besideBoard` defaults to `false` before forwarding. The preload and official-window bridge share [error text formatting](../../src/error-text.ts).

[Board storage](../../src/runtime/board/storage.ts) supplies the complete IPC channel names to both transports. Electron alone registers the TODO cache and project journal channels.

An App Server request targets a particular host. Two hosts can have the same thread ID. When `receiveReply` finds a mismatched host it fails the call. Foreign data cannot become a result. The two transports handle mismatches differently. Preserve each caller's behavior when changing the shared request table. [Desktop connection](../../src/extensions/desktop/connection.ts) · [Test](../../src/extensions/desktop/connection.test.ts) `identical thread IDs on different hosts require matching native response hosts`

Project creation and editing share receipt validation. Reads map project-not-found to `null`. Thread writes share typed dispatch and keep operation-specific readback.

## Reconnection and write outcomes

`setConnection` advances its epoch when a connection or catalog membership changes, cancelling that host's requests. `assertCurrent` rejects old handles. The same host name, thread and revision may recur after an account switch. Check the account and window separately. Timeout ends the wait; read back potentially submitted writes under the [recovery contract](recovery.md). [Connection regression](../../src/extensions/desktop/connection.test.ts) · [Account-switch regressions](../../src/extensions/discovery.test.ts)

The official bridge binds replies to the attachment that issued each request. Replacing its shim cancels local waits and retires its renderer. A late reply cannot resolve a replacement's reused request number. [Bridge regression](../../src/installer/official/shim.test.ts) · [Window reuse decision](../../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.md). Actual two-window misdelivery awaits field verification. Earlier preload listener and timer duplication has a [separate reproduction](../../acceptance/architecture-receipt-20261202.zh.md).

<a id="instance-account"></a>

## Service instance and board account

The compatibility receipt identifies the service instance being called. The desktop account determines snapshot visibility. If the account changes while waiting for the desktop, both a successful result and offline fallback require revalidation to prevent the new account seeing the old account's data. For CLI reuse and stop decisions see the [command entry points](../../src/bin/README.md). For authorization and offline projections see the replacement-instance and account-switch regressions in the [compatibility service](../../src/compat/README.md).
