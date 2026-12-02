# Board service

English | [中文](README.zh.md)

## From event to card

Follow `observeThread` and `updateSession` for [scans and manual saves](../../docs/subsystems/board-edits.md). Save receipts and snapshots share session-link eligibility.

One scan assigns writable sessions to immediate observation or history. Recency alone qualifies only within the first twelve. Dirty and pending sessions use separate criteria. [Scan regression](discovery.test.ts)

[Side-chat scans](side-chat-scan.ts) share parent lookup. Failed reads retain an older visible root only when no native relationship exists.

Card availability, navigation, links and priorities use the current connection's directory. Active cards precede archived cards and take precedence on duplicate IDs. SSH links and task edits require their own checks even when Remote Control confirms read access.

[`turnInput`](activity.ts) requires sorted, loaded user-message IDs and their turn. This keeps ordinary refreshes from invalidating edits. See `input_ids_ignore_order_and_assistant_updates` in the [frozen adapter](../../acceptance/typescript-adapter.mjs).

See [recovery](../../docs/subsystems/recovery.md) for writes, claims, replay and restore, and [migration](../migration/README.md) for imports. Archive previews keep ledger order and prefer task-cache cards offline.

[Settings](settings.ts) validates and returns fields from one list, keeping obsolete options inactive.

See [desktop requests and connection ownership](../../docs/subsystems/desktop-requests.md) for dispatch and invalidation.
