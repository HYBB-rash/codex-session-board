# Board service

English | [中文](README.zh.md)

## From event to card

Follow `observeThread` and `updateSession` for [scans and manual saves](../../docs/subsystems/board-edits.md). Save receipts and snapshots share session-link eligibility.

[Events](../runtime/board/observation.ts) trigger reads. [Bounded checks](discovery.test.ts) cover missed events. [Indexing](history-index.ts) grants no authority. Show current facts while takeover writes settle.

[Side-chat scans](side-chat-scan.ts) share parent lookup. Failed reads retain a visible prior root only without a native relation.

Availability, navigation, links and priority use the current connection's directory. Active cards precede archived cards and win duplicate IDs. SSH links and task edits have separate checks even with Remote Control reads.

[Input reminders](host-input.ts) may retain same-turn hints. Edits recheck current user items and distinguish missing input from unloaded detail.

[Native archive](../runtime/window-archive.ts) handles confirmations. See [recovery](../../docs/subsystems/recovery.md) for writes, claims, replay and restore, and [migration](../migration/README.md) for imports. Archive results and migration previews restore receipts after reconnect.

[Priorities](session-authority/priority.ts) use session keys. [Legacy recovery](../../scripts/session-retirement.md) runs separately.

[Settings](settings.ts) shares validation and projection, keeping obsolete fields inactive.

See [desktop requests and connection ownership](../../docs/subsystems/desktop-requests.md) for dispatch and invalidation.
