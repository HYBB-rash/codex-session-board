# Board service

English | [中文](README.zh.md)

## From event to card

Follow `observeThread` and `updateSession` for [scans and manual saves](../../docs/subsystems/board-edits.md). Save receipts and snapshots share session-link eligibility.

One scan routes writable sessions to immediate observation or history. Recency alone qualifies the first twelve. Dirty and pending sessions use separate criteria. [Scan regression](discovery.test.ts)

[Side-chat scans](side-chat-scan.ts) share parent lookup. Failed reads retain a visible prior root only without a native relation.

Availability, navigation, links and priority use the current connection's directory. Active cards precede archived cards and win duplicate IDs. SSH links and task edits have separate checks even with Remote Control reads.

[`turnInput`](activity.ts) binds edits to sorted, loaded user-message IDs and their turn across ordinary refreshes. [Frozen adapter](../../acceptance/typescript-adapter.mjs) `input_ids_ignore_order_and_assistant_updates`.

See [recovery](../../docs/subsystems/recovery.md) for writes, claims, replay and restore, and [migration](../migration/README.md) for imports. Archive results and migration previews restore receipts after reconnect.

The [TODO composer](../installer/todo-native-bridge.ts) shares decoding across pick and save, and shares attachment limits with the [host store](session-authority/todo-store.ts). Each checks its input.

[Settings](settings.ts) shares validation and projection, keeping obsolete fields inactive.

See [desktop requests and connection ownership](../../docs/subsystems/desktop-requests.md) for dispatch and invalidation.
