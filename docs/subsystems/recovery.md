# Board records and recovery

English | [中文](recovery.zh.md)

## Who can confirm a write

<a id="ledger-writes"></a>

Each service [queues](../../src/extensions/ledger.ts) account writes. Desktop and official processes share [storage](../../src/runtime/board/storage.ts). A sibling SQLite writer lock serializes reading, checking and replacing `ledger.json` across accounts. Compare sort and recovery sections against current disk and import data under lock. Disjoint sections merge. Conflicts return current state for retry. Timeout fails; process exit releases the lock. [Process regression](../../acceptance/shared-ledger.test.mjs) · [Queue rationale](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.md)

The shared [import delta check](../../src/extensions/records.ts) keys archives by batch ID and drafts by project and request IDs.

The [service](../../src/extensions/service.ts) assigns card revisions. [Local storage](../../src/runtime/board/storage.ts) checks revisions and publishes records and changes per account/user. [Host journals](../../src/extensions/task-store.ts) use private hard links and the highest valid sequence for revisions and archive claims. Cards, TODOs and priorities share JSON readback with separate validation. Contenders read the winner’s operation ID. Both paths recheck accounts before updating memory. Session caches retain confirmed directory results; confirmed activity clears archived entries. [Import and rollback](../../src/migration/README.md)

## Archive and reconcile

An archive click binds an attempt ID to a card revision and input. The [archive ledger](../../src/extensions/archive.ts) records `pending` before dispatch. In host task mode, a separate claim serializes attempts for that thread across devices. Claims start at zero and check settlement by the selected filename. An acknowledged write followed immediately by a positive archived-directory read becomes `archived`. A positive read after a lost reply or during later reconciliation yields `verified`.

After timeout, disconnect or restart, pending work is checked on its host. Replaying an attempt never resends it. A proven rejection allows a new attempt. Once the thread is restored and its previous claim settled, users can archive it at the same input version. The [service](../../src/extensions/service.ts) checks account, connection, card, position and input before writing. The ledger rechecks the initiating account before recording a native receipt or directory readback.

History and session reads use the first confirmed ledger receipt.

## Restore and verify

Restoration records the desired state and a `sent` marker before the native unarchive request. A definitive failure can clear the marker for retry. After an ambiguous reply, another request reads the active directory. While the marker is present and the thread still cannot be confirmed active, the operation stays unresolved. A confirmed active thread can resume placement. [Restore implementation](../../src/extensions/service.ts)

The [archive regressions](../../src/extensions/archive.test.ts) cover reopening a pending batch, an unavailable host, stale account authority and replay. The [service regressions](../../src/extensions/discovery.test.ts) exercise late native confirmation and archive after restoration with the original input version. They also verify that the restarted service reads back a completed unarchive after a lost reply and completes placement without sending another unarchive. The [frozen model](../../acceptance/typescript-model.md) documents its coverage limits.
