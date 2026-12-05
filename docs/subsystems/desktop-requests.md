# Desktop requests and connection ownership

English | [中文](desktop-requests.zh.md)

## Which reply can complete a request

`createBoardBroker` routes live HTTP, CLI and MCP operations to one window. `pendingRequests.take` checks the receiving `WebContents` before removing a request. Another window cannot consume its reply. Window destruction cancels only its requests. [Window relay](../../src/runtime/board/broker.ts) · [Request table](../../src/runtime/requests.ts) · [Ownership tests](../../src/runtime/requests.test.ts)

[IPC parser results](../../src/extensions/desktop/main.ts) define native commands. Authenticated commands and conversation watches share account and host validation. The [native window](../../src/extensions/desktop/world.ts) and [connection adapter](../../src/extensions/desktop/connection.ts) share sidebar section fields. `besideBoard` defaults to `false` before forwarding. The preload and official-window bridge share [error text formatting](../../src/error-text.ts).

[Board storage](../../src/runtime/board/storage.ts) supplies the complete IPC channel names to both transports. Electron alone registers the TODO cache and project journal channels.

App Server requests target a host. Thread IDs can recur across hosts. A mismatched host causes `receiveReply` to reject the call. [Desktop connection](../../src/extensions/desktop/connection.ts) · [Host mismatch regression](../../src/extensions/desktop/connection.test.ts)

Project creation and editing share receipt validation. Reads map project-not-found to `null`. Thread writes share typed dispatch and keep operation-specific readback.

## Reconnection and write outcomes

`setConnection` advances its epoch when a connection or catalog membership changes, cancelling that host's requests. `assertCurrent` rejects old handles. The same host name, thread and revision may recur after an account switch. Check the account and window separately. Timeout ends the wait; read back potentially submitted writes under the [recovery contract](recovery.md). [Connection regression](../../src/extensions/desktop/connection.test.ts) · [Account-switch regressions](../../src/extensions/discovery.test.ts)

Sidebar moves, side-chat relations and data-directory reads check the host connection both before dispatch and after reply. The side-chat read has its own wait limit.

Replacing or stopping a document preload, hiding the page or failing during setup releases its DOM and IPC listeners, timers, UI subscriptions and pending waits. The renderer requests removal of its file watches on the current connection. Late callbacks cannot publish through a retired instance. A dispatched write may still complete. [Packaged preload regression](../../acceptance/verify-preload-reentry.cjs)

All Tasks observes the window’s active main conversation. When loading ends, the rendered instance supplies both identifiers. Account changes clear the value and retire the prior view and pending account reads. Unmounting stops observation. [Main conversation observer](../../src/extensions/desktop/main-conversation.ts)

Official replies belong to the originating attachment. Reconnect cancels old requests, even with reused request numbers. [Bridge teardown](../../src/installer/official/shim.test.ts) · [Same-document reconnect](../../acceptance/verify-official-preload-reconnect.cjs) · [Window reuse](../../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.md). Two-window isolation still needs live verification.

The macOS web listener survives renderer reattachment. The [relay](../../src/runtime/board/broker.ts) binds requests to the current attachment and account.

<a id="instance-account"></a>

## Service instance and board account

The compatibility receipt identifies the service instance being called. The desktop account determines snapshot visibility. If the account changes while waiting for the desktop, both a successful result and offline fallback require revalidation to prevent the new account seeing the old account's data. For CLI reuse and stop decisions see the [command entry points](../../src/bin/README.md). For authorization and offline projections see the replacement-instance and account-switch regressions in the [compatibility service](../../src/compat/README.md).
