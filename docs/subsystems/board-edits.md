# Input, manual placement, and titles

English | [中文](board-edits.zh.md)

## When input counts as confirmed

Historical and live inputs share a persistent key. Changing its encoding can make an input look new after import. An empty legacy list already belongs to persisted history. An empty live list can mean input has yet to arrive. [Encoding](../../src/extensions/activity.ts) · [Migration comparison](../../src/migration/legacy.test.ts)

Whether the background scan or form save sees new input first, it must advance the version once. A save records the observation before rejecting a stale form and leaves confirmation to a successful manual save. Dropping the observation on rejection leaves the user with a stale snapshot until the background scan catches up. [First input and save regression](../../src/extensions/title-sync.test.ts)

## Lifecycle ownership

Host-task mode and the cloud pilot share the [lifecycle decision module](../../src/extensions/lifecycle.ts). Adapters establish turn identity, phase and time. The record retains the admitted phase and any effective deferral for the views to project. Host turns and cloud message branches provide different evidence of ordering. Cross-device clock skew and workspace reconnection still require native checks.

The host that owns the session arbitrates each host record revision. The cloud pilot currently shares records within one installation. Each storage boundary can be verified independently. The legacy compatibility mode still depends on native sections and retains arbitrary placement and rename for that mode. [Host commit](../../src/extensions/task-store.ts) · [Installation-local commit](../../src/extensions/records.ts) · [Source admission evidence](../../acceptance/feasibility-20261210.zh.md)

## Title synchronization boundary

The native title and the ledger have separate commit boundaries. The host commit stores the synchronization intent with its record so a crash after publication leaves the intent recoverable. A title receipt settles the intent for its revision. The verified host interface cannot write conditionally against the expected old title. Host-task mode retains any intent that requires a rename, alongside its failure. The legacy rename path retains a race with title-body edits. [Title synchronization](../../src/extensions/service.ts)
