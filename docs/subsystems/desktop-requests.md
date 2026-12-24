# Desktop requests and connection ownership

English | [中文](desktop-requests.zh.md)

## Two layers of receipt ownership

Only the current frame can reply. Navigation, renderer loss or destruction cancels pending relays even without `pagehide`. Foreign windows leave requests pending. Wrong hosts fail them. [Window regression](../../src/runtime/board/broker.test.ts) · [Host regression](../../src/extensions/desktop/connection.test.ts)

## Connection retirement and applied writes

Reload can retain the App Server. The native bridge may already be unavailable at `pagehide`. The [window runtime](../../src/runtime/preload.ts) sends unwatch at `beforeunload`. If navigation is cancelled, subsequent discovery restores watches still owned by this connection. Explicit stop and document retirement clear ownership and cancel waits. Count [native deliveries](../../acceptance/live/sidebar/native-runtime.mjs) to detect leaks beyond renderer state.

The [window owner](../../src/runtime/board/file-watches.ts) retains unconfirmed watch IDs per host across reloads. Before subscribing, the next document releases outstanding IDs. Acknowledgements clear only their own ID. [Electron](../../src/runtime/board/broker.ts) keys ownership by WebContents and the [official service](../../src/installer/official/board.ts) by target.

Host IDs survive reconnection. The [official bridge](../../src/ui/entry/official/inject.ts) can change within a document. Each [generation](../../src/extensions/desktop/connection.ts) releases its own resources. Dispatched writes can finish. Use [readback](recovery.md) after timeout or retirement.

Official `26.1209` RPM builds bind calls to the discovered [native client](../../src/runtime/window-rpc.ts). Replacements change epochs even under identical host IDs. Verify ownership before dispatch and on receipt. Only the latest discovery updates unchanged hosts. Never retry writes via legacy IPC. Older builds may probe missing startup metadata. Explicit disconnects await native notification. [Official entry acceptance](../../acceptance/session-architecture-20261210.zh.md#正式入口首次启用与服务替换)

[Archive](../../src/runtime/window-archive.ts) checks refreshed schedules twice. The sidebar selector can lag creation. Changed impact invalidates approval. [Regression](../../src/runtime/window-archive.test.ts)

The sidebar follows the main conversation displayed in its window. Navigation can be accepted before display. Work uses [the board’s client data](session-board.md#client-data) without fetching missing cards by ID. The sidebar shows the pending count and the board hosts recovery. [Main conversation observer](../../src/extensions/desktop/main-conversation.ts)

<a id="instance-account"></a>

## Service instance and board account

Credentials establish the service instance. A port can be reused, and the same instance can switch accounts. Recheck the originating account for both live replies and offline fallback to prevent old-account results from reaching the new account. [Compatibility service](../../src/compat/README.md) · [Account-switch regression](../../src/compat/entrypoints.test.ts)

Card edit and archive confirmations retain their originating connection and account visit. Storage identity survives account visits. Embedded App requests bind to their calling document for every native check. Replacing it discards pending results and revokes further reads by the old request. [Stale form regression](../../src/extensions/discovery.test.ts) · [Document lifetime](../../src/runtime/ipc/guard.ts)

A saved priority survives reconnection and account switches. Its edit scope ends when the host connection, Codex account visit, or cloud workspace visit changes. The board uses that scope for pending changes and retries. [Host priority](../../src/extensions/session-authority/priority.ts) · [Board projection](../../src/ui/session-changes.ts)

A null host project ID can coexist with [native membership](../../src/extensions/desktop/local-projects.ts). Resolve IDs per host and data home for display only. [Assignment](../../src/extensions/project-assignment.test.ts) binds confirmation to connection, account visit, card revision and native selection. Recheck activity after verifying roots and selection. Verify lost receipts against the host project ID.
