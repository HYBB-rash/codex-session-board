# Board records and recovery

English | [中文](recovery.zh.md)

## Scope of write contention

<a id="ledger-writes"></a>

Drafts, sorting, and restores can each commit a whole account ledger. The shared queue reads the latest ledger when work begins and expires queued work when the originating account visit ends. If an already dispatched write finishes after returning to the same account, the board reloads the authoritative ledger for the current visit. The installation locks account and project journals separately. The target host arbitrates task revisions. [Queue tradeoff](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.md) · [Ledger contention](../../acceptance/shared-ledger.test.mjs) · [Project contention](../../acceptance/shared-session-records.test.mjs)

## Archive and readback

A lost native receipt may hide a completed write. Archive records intent before calling the host. On reopening, an unconfirmed operation only reads the target catalog. A claim binds one archive attempt. After restore the same input can be archived again, while the old operation ID only checks its original outcome. The host confirms the result. [Archive regressions](../../src/extensions/archive.test.ts) · [Rearchiving the same input](../../src/extensions/discovery.test.ts)

Archive dispatch retains its authorizing connection and account visit. Ordinary ledger access requires the current account. The ledger settles definite failures under lock against the original reservation. Ambiguous results await native readback. Receipts keep placement and input. [Account and reservation checks](../../src/installer/official/cloud-board.test.ts)

One process owns each pending cloud write. Other conversations can proceed. After sender exit, native readback recovers intents. The cloud host merges each confirmed App result into the workspace catalogue before clearing the intent. [Cloud recovery](../../src/installer/official/cloud-board.test.ts) · [Concurrent writes](../../src/runtime/board/authority/cloud-write-journal.test.ts)

## Restore and verification

Native unarchive and board placement are separate commits. Persist the placement and the restore attempt before dispatch, then recheck the originating account visit and archived directory. A known unsent or rejected request clears only its own reservation. An ambiguous result needs active-directory readback before placement can resume. Older reservations remain recoverable through readback. [Restore regressions](../../src/extensions/discovery.test.ts)

## Host session recovery

On the same host, ledger access and task readback are separate checks. After restart or reconnect, the current connection verifies saved phases against native turns before enabling management. Turn identity and ordering can confirm a terminal Blocked phase without a termination time or attribution. Suspend management only when the current fact is unverifiable. [Product recovery contract](../product-principles.md#connectivity-and-recovery) · [Host eligibility](../../src/extensions/service.ts) · [Recovery regression](../../src/extensions/discovery.test.ts)

## Cloud turn verification

Native identity checks can finish after switching back. [Ledger access](../../src/runtime/board/authority/cloud-ledger.test.ts) binds to one document visit. Changed or unavailable identity ends that visit even if the other workspace never opens the board. Returning preserves records and requires fresh conversation evidence. Directory receipts authorize observation only. Manual saves require client detail. [Receipts](../../src/runtime/board/authority/cloud-record-evidence.ts) · [Regression](../../src/runtime/board/authority/cloud-client-board.test.ts)
