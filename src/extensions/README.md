# Board service

English | [中文](README.zh.md)

## From event to card

Follow `observeThread` and `updateSession` for [scans and manual saves](../../docs/subsystems/board-edits.md). Save receipts and snapshots share session-link eligibility.

[Window events](../runtime/board/observation.ts) wake targeted checks. Bounded [scans](discovery.test.ts) cover startup and missed events. [Index attempts](history-index.ts) confer no eligibility. Same-connection transitions retain placement read-only until readback. Only failed checks enter recovery.

[Side-chat scans](side-chat-scan.ts) share parent lookup. Failed reads retain a visible prior root only without a native relation.

Availability, navigation, links and priority use the current connection's directory. Active cards precede archived cards and win duplicate IDs. SSH links and task edits have separate checks even with Remote Control reads.

[`turnInput`](activity.ts) binds edits to sorted, loaded user-message IDs. Production tests cover ordering, assistant updates and incomplete reads.

[Native archive](../runtime/window-archive.ts) handles confirmations. See [recovery](../../docs/subsystems/recovery.md) for writes, claims, replay and restore, and [migration](../migration/README.md) for imports. Archive results and migration previews restore receipts after reconnect.

[Priorities](session-authority/priority.ts) use session keys. [Legacy recovery](../../scripts/session-retirement.md) runs separately.

[Settings](settings.ts) shares validation and projection, keeping obsolete fields inactive.

See [desktop requests and connection ownership](../../docs/subsystems/desktop-requests.md) for dispatch and invalidation.
