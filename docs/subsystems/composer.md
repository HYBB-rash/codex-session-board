# Native Composer contract

English | [中文](composer.zh.md)

## Action ownership

[Creating a session](../../src/extensions/desktop/world.ts) opens the native input surface in the current window. Choosing or registering a project and opening a draft cannot establish the first send. The editor owns input, attachments, Enter, shortcuts, worktrees and sending. The official client handles approvals, requests for input and stops. Sidebar remounts and mode changes preserve the editor and unsent input. [Boundary checks](../../scripts/check-composer-boundary.mjs)

Users can spend any amount of time composing. Observe the local project draft in its window and start the [time-limited verification request](../../src/runtime/preload.ts) only after it binds to a thread. Desktop can rotate the draft slot while Git is preparing a worktree, before it publishes the thread ID. Keep observing only the [submitted draft](../../src/extensions/desktop/conversation-route.ts) on the original route. For a linked checkout, [verify the reciprocal Git registration](../../src/extensions/desktop/main.ts) before associating the thread with its selected project.

## Receipts and recovery

[Send observation](../../src/runtime/board/native-send.ts) binds the account visit, connection, session and native request. When a receipt goes missing, read the original session again without replay. Verify native acceptance and execution termination separately. Recover old drafts and attachments only through the [standalone tool](../../scripts/session-retirement.md). [Window acceptance](../../acceptance/README.md#原生-composer)
