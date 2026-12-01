# Board service

English | [中文](README.zh.md)

## From event to card

Follow `observeThread` in `createBoardService` for background scans and `updateSession` for manual saves. Read the [input, phase and title contract](../../docs/subsystems/board-edits.md) before changing either path. Both page submissions and host storage depend on it.

`turnInput` uses the turn and sorted user-message IDs from loaded items. Unloaded items, output text and a turn ID alone cannot establish new input. Otherwise an ordinary refresh could invalidate an edit. Check the [turn projection](activity.ts), [service](service.ts) and `input_ids_ignore_order_and_assistant_updates` in the [frozen model adapter](../../acceptance/typescript-adapter.mjs).

For record publication, archive claims, replay or restore, read [board records and recovery](../../docs/subsystems/recovery.md). See the [migration module](../migration/README.md) for legacy projections.

Before changing reply dispatch or connection invalidation in `desktop/connection.ts`, read [desktop requests and connection ownership](../../docs/subsystems/desktop-requests.md).
