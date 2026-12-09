# Input, manual placement, and titles

English | [中文](board-edits.zh.md)

## When input counts as confirmed

Historical and live inputs share a persistent key. Changing its encoding can make an input look new after import. An empty legacy list already belongs to persisted history. An empty live list can mean input has yet to arrive. [Encoding](../../src/extensions/activity.ts) · [Migration comparison](../../src/migration/legacy.test.ts)

Whether the background scan or form save sees new input first, it must advance the version once. A save records the observation before rejecting a stale form and leaves confirmation to a successful manual save. Dropping the observation on rejection leaves the user with a stale snapshot until the background scan catches up. [First input and save regression](../../src/extensions/title-sync.test.ts)

## Lifecycle ownership

Host-task mode and the cloud pilot share the [lifecycle decision module](../../src/extensions/lifecycle.ts). Adapters establish turn identity, phase and time. The record retains the admitted phase and any effective deferral for the views to project. Host turns and cloud message branches provide different evidence of ordering. Cross-device clock skew and workspace reconnection still require native checks.

Recognized historical sessions may appear in Review before a reliable terminal result is available. This placement is a display choice and creates neither a completion record nor a title intent. When the current host status conflicts with the recorded phase, placement waits for readback of the same turn. The cloud pilot uses the historical fallback for sessions confirmed by the current directory. [Host phase verification](../../src/extensions/service.ts) · [Cloud directory projection](../../src/runtime/board/cloud-board.ts)

Interrupted Codex host sessions stay in recovery until the turn’s cause is confirmed. [Stop attribution](../../acceptance/session-architecture-20261210.zh.md#原生中断归因)

The host that owns the session arbitrates each host record revision. The cloud pilot currently shares records within one installation. Each storage boundary can be verified independently. Compatibility mode reads native sections to retain historical session placement and notes. Cutover requires reviewing the migration preview and checking the ledger on each owning host. [Host commit](../../src/extensions/task-store.ts) · [Installation-local commit](../../src/extensions/records.ts) · [Source admission evidence](../../acceptance/feasibility-20261210.zh.md)

The [migration decoder](../../src/migration/session-placement.ts) reads historical placement. Migration builds candidates from native sections and verifiable historical data. The host’s confirmed execution evidence takes precedence. Old execution and decision fields in the compatibility ledger cannot establish host facts. Cloud record commits check the current workspace, conversation key, and prior revision, so a late cross-window read cannot save through an expired target. [Cloud commit](../../src/runtime/board/storage.ts) · [Workspace check](../../src/runtime/board/cloud-host.ts)

Enhancer commits coordinate its ledger. Native archive preflight checks the latest turn or the directory timestamp. Other clients can still write after dispatch. Readback for that conversation determines the result. When confirmation is unavailable, the journal preserves what to check before retrying. [Archive and rename readback tests](../../src/extensions/desktop/cloud-mutation.test.ts)

## Title synchronization boundary

The native title and the ledger have separate commit boundaries. The host commit stores the synchronization intent with its record so a crash after publication leaves the intent recoverable. A title receipt settles the intent for its revision. The verified host interface cannot write conditionally against the expected old title. The host ledger retains intents that require a rename and their failures for review when native support becomes available. Legacy jobs settle after title readback or retire when the original section changes. [Title synchronization](../../src/extensions/service.ts)
