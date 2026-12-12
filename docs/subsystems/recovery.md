# Board records and recovery

English | [中文](recovery.zh.md)

## Scope of write contention

<a id="ledger-writes"></a>

Drafts, sorting and restores share an account queue. Jobs read on entry and expire with the visit. Returning accounts reload late writes. Installations lock account and project journals separately. [Queue tradeoff](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.md) · [Ledger contention](../../acceptance/shared-ledger.test.mjs) · [Project contention](../../acceptance/shared-session-records.test.mjs)

Codex keys sessions by [account and user](../../src/extensions/desktop/identity.ts), host journal and thread UUID. Preserve the original route and form including `sectionVersion` for the [operation ID](../../src/extensions/session-authority/task-store.ts). [Replay](../../acceptance/local-host-commits.test.mjs) checks the next revision’s journal, operation and decision, returning current state. Conflicts require reconfirmation. Expired forms cannot publish. After [merging an SSH card into local](../../acceptance/cross-route-authority.zh.md), its original request can only confirm an existing commit.

## Archive and readback

Record intent before native archive. After receipt loss, reopening only checks the target catalog. Each claim covers one attempt. Restored input can be archived again. Old IDs retrieve only their original outcome. [Archive regressions](../../src/extensions/archive.test.ts) · [Rearchiving the same input](../../src/extensions/discovery.test.ts)

Archive dispatch retains its authorizing connection and account visit. Ordinary ledger access requires the current account. The ledger settles definite failures under lock against the original reservation. Ambiguous results await native readback. Receipts keep placement and input. [Account and reservation checks](../../src/installer/official/cloud-board.test.ts)

One process owns each pending cloud write. Other conversations can proceed. After sender exit, native readback recovers intents. The cloud host merges each confirmed App result into the workspace catalogue before clearing the intent. [Cloud recovery](../../src/installer/official/cloud-board.test.ts) · [Concurrent writes](../../src/runtime/board/authority/cloud-write-journal.test.ts)

## Restore and verification

Native unarchive and board placement are separate commits. Persist the placement and the restore attempt before dispatch, then recheck the originating account visit and archived directory. A known unsent or rejected request clears only its own reservation. An ambiguous result needs active-directory readback before placement can resume. Older reservations remain recoverable through readback. [Restore regressions](../../src/extensions/discovery.test.ts)

## Host session recovery

On the same host, ledger access and task readback are separate checks. After restart or reconnect, the current connection verifies saved phases against native turns before enabling management. Turn identity and ordering can confirm a terminal Blocked phase without a termination time or attribution. Suspend management only when the current fact is unverifiable. [Product recovery contract](../product-principles.md#connectivity-and-recovery) · [Host eligibility](../../src/extensions/service.ts) · [Recovery regression](../../src/extensions/discovery.test.ts)

## Cloud turn verification

Native identity checks can finish after switching back. [Ledger access](../../src/runtime/board/authority/cloud-ledger.test.ts) binds to one document visit. Changed or unavailable identity ends that visit even if the other workspace never opens the board. Returning or re-enabling a workspace preserves records and requires fresh conversation evidence. Directory receipts authorize observation only. Manual saves require client detail. Request order governs both checks so late results can neither revoke newer evidence nor restore lost access. [Receipts](../../src/runtime/board/authority/cloud-record-evidence.ts) · [Regression](../../src/runtime/board/authority/cloud-client-board.test.ts)
