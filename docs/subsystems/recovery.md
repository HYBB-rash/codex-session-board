# Board records and recovery

English | [中文](recovery.zh.md)

## Scope of write contention

<a id="ledger-writes"></a>

Drafts, sorting, and restores for one account can all commit a whole ledger. The in-process queue prevents those operations from overwriting each other with stale snapshots. Separate processes still need to compare and replace under the same file boundary, which spans accounts. When separate installations write to a host-task journal, the target host arbitrates version ownership. [Queue tradeoff](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.md) · [Multiple-process counterexample](../../acceptance/shared-ledger.test.mjs) · [Host-task journal](../../src/extensions/task-store.ts)

## Archive and readback

An applied native write can lose its receipt. That outcome requires different recovery from a definitive rejection. Archive records intent before calling the host. On reopening, an unconfirmed operation only reads the target catalog. A claim binds one archive attempt. After restore the same input can be archived again, while the old operation ID only checks its original outcome. Cached state cannot confirm a native archive. Verify the result with the host. [Archive regressions](../../src/extensions/archive.test.ts) · [Rearchiving the same input](../../src/extensions/discovery.test.ts)

The live archive attempt retains the connection that authorized it through registration and dispatch. A replacement connection can read the original receipt and check the native result. The durable record keeps the placement and input being archived. Access expires independently of that record. [Connection replacement regression](../../src/extensions/discovery.test.ts)

## Restore and verification

Native unarchive and board placement are separate commits. Capturing both placement intent and the send boundary lets reopening verify the active catalog and finish placement. A definitive rejection permits retry. An ambiguous result retains the pending intent to avoid repeating the native write. [Restore regressions](../../src/extensions/discovery.test.ts)

## Host session recovery

On the same host, ledger directory access and individual task readback are separate checks. After restart or reconnect, the current connection verifies each saved phase against native turns before enabling management. The catalog can become ready while it is still checking an older placement. An individual read failure suspends management and retains the last confirmed summary. Failures are scoped to the ledger and revision for backoff. Manual refresh, a newer revision, or a new connection can verify the task again. [Product recovery contract](../product-principles.md#connectivity-and-recovery) · [Host eligibility](../../src/extensions/service.ts) · [Recovery regression](../../src/extensions/discovery.test.ts)

## Cloud turn verification

Cloud directory summaries and turn readbacks offer different evidence. A pending interruption check stays with the workspace visit so a directory refresh cannot erase it. The ledger retains the last confirmed phase. A later read must confirm the same turn or establish newer execution. [Cloud regression](../../src/runtime/board/cloud-board.test.ts)
