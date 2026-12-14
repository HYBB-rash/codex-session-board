# Board records and recovery

English | [中文](recovery.zh.md)

## Scope of write contention

<a id="ledger-writes"></a>

Drafts, sorting and restores share an account queue. Jobs read on entry and expire with the visit. Returning accounts reload late writes. Installations lock account and project journals separately. [Queue tradeoff](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.md) · [Ledger contention](../../acceptance/shared-ledger.test.mjs) · [Project contention](../../acceptance/shared-session-records.test.mjs)

Codex keys sessions by [account and user](../../src/extensions/desktop/identity.ts), host journal and thread UUID. Preserve the original route and form including `sectionVersion` for the [operation ID](../../src/extensions/session-authority/task-store.ts). [Replay](../../acceptance/local-host-commits.test.mjs) checks the next revision’s journal, operation and decision, returning current state. Conflicts require reconfirmation. Expired forms cannot publish. After [merging an SSH card into local](../../acceptance/cross-route-authority.zh.md), its original request can only confirm an existing commit.

## Archive and readback

Record intent before native archive. Reopen checks lost receipts against the catalog. Each claim covers one attempt. Rearchiving restored input requires a fresh ID. [Archive regressions](../../src/extensions/archive.test.ts) · [Rearchiving the same input](../../src/extensions/discovery.test.ts)

Archive uses the original visit and connection. Settle definite failures under lock against that reservation. Read back ambiguous results. Preserve placement and input. [Account and reservation checks](../../src/installer/official/cloud-board.test.ts)

Each pending cloud write has one owner per conversation. Persist verified results before clearing intent. [Chat and Work recovery](session-board.md#cloud-archive-recovery) · [Readback](../../src/installer/official/cloud-board.test.ts) · [Concurrent writes](../../src/runtime/board/authority/cloud-write-journal.test.ts)

## Restore and verification

Reserve placement before native unarchive. Recheck the original visit and archive. Clear only a rejected or unsent attempt. Resolve uncertain or older attempts through active-directory readback before placement. [Restore regressions](../../src/extensions/discovery.test.ts)

## Host session recovery

Recheck ledger, versions and turns after reconnect or restart. Rechecks retain published placement and verify writes separately. Empty history allows opening and sending. [Native archive](../../src/runtime/window-archive.ts) rechecks persistent exec identity. Check known turns and inputs for races, otherwise verify the directory target. [Tests](../../acceptance/history/archive.test.mjs)

Missing known input, identity mismatch or unverified execution isolates that session. Confirmed unattributed interruption means Blocked. Refresh, reconnect, revisions and status changes reset backoff. [Product recovery contract](../product-principles.md#connectivity-and-recovery) · [Host eligibility](../../src/extensions/service.ts) · [Recovery regression](../../src/extensions/discovery.test.ts)

The [connection](../../src/extensions/desktop/connection.ts) pages past trailing tools and rechecks the head. Repair requires a confirmed boundary for the same branch, input and turn. Match ledger, operation and revision. Preserve decisions and receipts. Execution revisions use `schemaVersion: 2` with `session` to exclude legacy writers. Isolate old clients before downgrade.

## Cloud turn verification

[Ledger access](../../src/runtime/board/authority/cloud-ledger.test.ts) ends on identity change or failed verification even with the board closed. Returning workspaces retain records. Disconnect retires submissions, confirmations and edit scopes but preserves pending operations. Backoff applies per visit, phase and revision until manual refresh. Archive rechecks target, access and selection independently of execution. [Receipts](../../src/runtime/board/authority/cloud-record-evidence.ts) · [Regression](../../src/runtime/board/authority/cloud-client-board.test.ts)

The [runtime](../../src/runtime/preload.ts) retires access on disconnect even before pagination returns. Newer native receipts during pagination supersede only their own summaries, preserving other sessions for verification.
