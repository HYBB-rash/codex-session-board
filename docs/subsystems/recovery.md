# Board records and recovery

English | [中文](recovery.zh.md)

## Who can confirm a write

<a id="ledger-writes"></a>

Drafts, sorting and archives share one [ledger queue](../../src/extensions/ledger.ts) per service. Capture the account on enqueue, read at execution, and recheck the account before and after writing. Early reads can overwrite other changes. [Interleaving test](../../src/extensions/project-assignment.test.ts) · [Queue ownership](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.md)

The [board service](../../src/extensions/service.ts) assigns the next card revision from the expected one. The [runtime storage adapter](../../src/runtime/board/storage.ts) partitions local records and ledgers by account and user. A local edit checks the expected revision and publishes the record and change entry together. The [host journal](../../src/extensions/task-store.ts) publishes through a hard link in the owning host's private directory. Revision contenders read back the winning operation ID. Both recheck the active account after writing and before updating memory. Offline cards retain the last observation. Codex's native directories establish whether a conversation is active or archived. [Local records](../../src/extensions/records.ts) · [Legacy import and rollback](../../src/migration/README.md)

## Archive and reconcile

An archive click binds an attempt ID to a specific card revision and input. The [archive ledger](../../src/extensions/archive.ts) records `pending` before dispatch. In host task mode, a separate claim serializes archive attempts for that thread across devices. Each claim has its own sequence. A native reply can be lost after the host acts. An acknowledged write followed immediately by a positive archived-directory read becomes `archived`. A positive read after a lost acknowledgment, or during later reconciliation of a pending item, yields `verified`.

After timeout, disconnect or restart, pending work is checked on its host. Replaying an attempt never resends it. A proven rejection allows a new attempt. Once the thread is restored and its previous claim settled, users can archive it at the same input version. The [service](../../src/extensions/service.ts) checks account, connection, card, position and input before writing. The ledger rechecks the initiating account before recording a native receipt or directory readback.

History and session reads use the first confirmed ledger receipt.

## Restore and verify

Restoration records the desired state and a `sent` marker before the native unarchive request. A definitive failure can clear the marker for retry. After an ambiguous reply, another request reads the active directory. While the marker is present and the thread still cannot be confirmed active, the operation stays unresolved. A confirmed active thread can resume placement. [Restore implementation](../../src/extensions/service.ts)

The [archive regressions](../../src/extensions/archive.test.ts) cover reopening a pending batch, an unavailable host, stale account authority and replay. The [service regressions](../../src/extensions/discovery.test.ts) exercise late native confirmation and archive after restoration with the original input version. They also verify that the restarted service reads back a completed unarchive after a lost reply and completes placement without sending another unarchive. The [frozen model](../../acceptance/typescript-model.md) documents its coverage limits.
