# Board service

English | [中文](README.zh.md)

## From event to card

Follow `observeThread` for background scans and `updateSession` for manual saves. Read the [input, phase and title contract](../../docs/subsystems/board-edits.md) before changing either path. Save receipts and snapshots use the same confirmed-route rule for session links.

The host scan assigns writable sessions to immediate observation or history in one pass. Only the first twelve writable sessions can qualify by recency alone. Dirty or pending sessions have their own criteria. [Scan regression](discovery.test.ts)

`turnInput` uses the turn and sorted user-message IDs from loaded items. Unloaded items, output text and a turn ID alone cannot establish new input. Otherwise an ordinary refresh could invalidate an edit. Check the [turn projection](activity.ts), [service](service.ts) and `input_ids_ignore_order_and_assistant_updates` in the [frozen model adapter](../../acceptance/typescript-adapter.mjs).

See [recovery](../../docs/subsystems/recovery.md) for writes, claims, replay and restore, and [migration](../migration/README.md) for imports. Archive migration previews keep ledger order and prefer task-cache cards offline.

The [settings reader](settings.ts) uses one list to validate and return supported fields so obsolete saved options stay inactive.

Before changing reply dispatch or connection invalidation in `desktop/connection.ts`, read [desktop requests and connection ownership](../../docs/subsystems/desktop-requests.md).
