# Board records and recovery

English | [中文](recovery.zh.md)

## Scope of write contention

<a id="ledger-writes"></a>

Drafts, sorting and restores share an account queue. Jobs read on entry and expire with the visit. Returning accounts reload late writes. Installations lock account and project journals separately. [Queue tradeoff](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.md) · [Ledger contention](../../acceptance/shared-ledger.test.mjs) · [Project contention](../../acceptance/shared-session-records.test.mjs)

Codex keys sessions by [account and user](../../src/extensions/desktop/identity.ts), host journal and thread UUID. Preserve the original route and form including `sectionVersion` for the [operation ID](../../src/extensions/session-authority/task-store.ts). [Replay](../../acceptance/local-host-commits.test.mjs) checks the next revision’s journal, operation and decision, returning current state. Conflicts require reconfirmation. Expired forms cannot publish. After [merging an SSH card into local](../../acceptance/cross-route-authority.zh.md), its original request can only confirm an existing commit.

## Archive and readback

Restore Codex cards on native failure. Rejection releases the [claim](../../src/extensions/archive.test.ts). Lost replies require background readback without replay. Clear unacknowledged attempts only after fresh active membership and archive absence on the original account and host. [Retries](../../src/extensions/discovery.test.ts) need new IDs and claims.

A quick [native undo](../../src/runtime/window-archive.ts) can precede readback. Distinguish lag by matching that attempt’s undo receipt against both catalogs.

Preserve input, placement, visit and connection. [Settle](../../src/installer/official/cloud-board.test.ts) definite failures under lock. Recheck uncertain outcomes.

[Work writes](session-board.md#cloud-archive-recovery) persist [verified results](../../src/installer/official/cloud-board.test.ts) before releasing [exclusive conversation ownership](../../src/runtime/board/authority/cloud-write-journal.test.ts).

## Restore and verification

Reserve placement before native unarchive. Recheck the original visit and archive. Clear only a rejected or unsent attempt. Resolve uncertain or older attempts through active-directory readback before placement. [Restore regressions](../../src/extensions/discovery.test.ts)

## Host session recovery

Recheck the current branch on reconnect and restart. Opening requires identity and directory access. Verified empty drafts allow sending. [Native archive](../../src/runtime/window-archive.ts) verifies identity and concurrent changes independently. [Tests](../../acceptance/history/archive.test.mjs)

[Compatibility](../../src/extensions/history-index.ts) relies on experimental `thread/realtime/list` incidentally projecting unindexed history. Windows share attempts only. Recheck eligibility through ordinary reads. [Historical gaps](../../acceptance/history/gaps.test.mjs) follow the [recovery contract](../product-principles.md#connectivity-and-recovery). [Service](../../src/extensions/service.ts) · [Regression](../../src/extensions/discovery.test.ts)

A fork lacking a history boundary can return `coverage=unsupported`. Only a [missing method or explicitly disabled experimental capability](../../acceptance/history/index-scope.test.mjs) stops further attempts on that connection.

The [connection](../../src/extensions/desktop/connection.ts) checks past trailing tools and rereads the head. Corrections require matching branch, terminal boundary, input, turn, ledger, operation and revision. Preserve decisions and receipts. `schemaVersion: 2` with `session` excludes legacy writers. Isolate them before downgrade.

## Cloud turn verification

[Ledger access](../../src/runtime/board/authority/cloud-ledger.test.ts) ends on identity change or failed verification even with the board closed. Returning workspaces retain records. Disconnect retires submissions, confirmations and edit scopes but preserves pending operations. Backoff applies per visit, phase and revision until manual refresh. Archive rechecks target, access and selection independently of execution. [Receipts](../../src/runtime/board/authority/cloud-record-evidence.ts) · [Regression](../../src/runtime/board/authority/cloud-client-board.test.ts)

The [runtime](../../src/runtime/preload.ts) retires access on disconnect even before pagination returns. Newer native receipts during pagination supersede only their own summaries, preserving other sessions for verification.
