# Desktop requests and connection ownership

English | [中文](desktop-requests.zh.md)

## Two layers of receipt ownership

Another window may use the same request ID, and another host may have the same session ID. Window forwarding leaves a foreign-window reply pending for the actual recipient. A foreign-host reply fails the current host call. Ignoring both would hide a routing error. Consuming both could end another window's request. [Window regression](../../src/runtime/requests.test.ts) · [Host regression](../../src/extensions/desktop/connection.test.ts)

## Connection retirement and applied writes

Reconnect can reuse the host ID, and preload reentry can reuse the document. Each generation releases its own waits and listeners so callbacks cannot publish into a newer context. The official window sends host requests through the native bridge, so teardown can release file watches after the board service exits. A dispatched write can still finish. Follow [recovery](recovery.md) for readback after timeout or teardown. [Connection generation](../../src/extensions/desktop/connection.ts) · [Official window bridge](../../src/ui/entry/official/inject.ts)

Official `26.1209` RPM builds use the [window’s App Server client](../../src/runtime/window-rpc.ts) and ready hosts. Never replay failed writes over legacy IPC. Older builds missing startup metadata can rediscover local connections through read-only probes. Explicit disconnects await native notification. [Official entry acceptance](../../acceptance/session-architecture-20261210.zh.md#正式入口首次启用与服务替换)

The task sidebar follows the main conversation actually displayed in its window. Navigation acceptance can precede display, and side chats and other windows have their own conversations. Highlighting uses the mounted main conversation identity in this window. If the visible cloud conversation is missing from history, the sidebar reads it by ID from the App so it can highlight the conversation and follow its project while history loads. Switching conversations discards a sidebar lookup that is still queued. [Main conversation observer](../../src/extensions/desktop/main-conversation.ts) · [Native acceptance](../../acceptance/task-sidebar.zh.md)

<a id="instance-account"></a>

## Service instance and board account

Credentials establish the service instance. A port can be reused, and the same instance can switch accounts. Recheck the originating account for both live replies and offline fallback to prevent old-account results from reaching the new account. [Compatibility service](../../src/compat/README.md) · [Account-switch regression](../../src/compat/entrypoints.test.ts)

Card edit and archive confirmations retain their originating connection and account visit. Storage identity survives account visits. Embedded App requests bind to their calling document for every native check. Replacing it discards pending results and revokes further reads by the old request. [Stale form regression](../../src/extensions/discovery.test.ts) · [Document lifetime](../../src/runtime/ipc/guard.ts)

A saved priority survives reconnection and account switches. Its edit scope ends when the host connection, Codex account visit, or cloud workspace visit changes. The board uses that scope for pending changes and retries. [Host priority](../../src/extensions/session-authority/priority.ts) · [Board projection](../../src/ui/session-changes.ts)

Codex project assignment binds confirmation to the connection, account visit, and card revision. The project must have a matching root. Manual assignment and draft repair read membership after checking the active directory. The native project ID confirms the outcome when a write receipt is lost. [Assignment regression](../../src/extensions/project-assignment.test.ts)
