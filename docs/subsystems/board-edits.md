# Input and manual placement

English | [中文](board-edits.zh.md)

## When input counts as confirmed

Historical and live inputs share a persistent key. Changing its encoding can make an input look new after import. An empty legacy list already belongs to persisted history. An empty live list can mean input has yet to arrive. [Encoding](../../src/extensions/activity.ts) · [Migration comparison](../../src/migration/legacy.test.ts)

Whether the background scan or form save sees new input first, it must advance the version once. A save records the observation before rejecting a stale form and leaves confirmation to a successful manual save. Dropping the observation on rejection leaves the user with a stale snapshot until the background scan catches up. [First input and save regression](../../src/extensions/title-sync.test.ts)

## Lifecycle ownership

Host-task mode and the cloud pilot share the [lifecycle decision module](../../src/extensions/lifecycle.ts). Adapters establish turn identity, phase and time. The record retains the admitted phase and any effective deferral for the views to project. Host turns and cloud message branches provide different evidence of ordering. Cross-device clock skew and workspace reconnection still require native checks.

Codex status and flags describe a phase kind. They do not identify individual waits within a turn. Notifications trigger readback on the current connection, using status and native newest-first turn history. Deduplication compares consecutive confirmed values. A different turn must be ordered by history that includes the previously confirmed turn. Conflicting status reads or unverified turn order retain the saved record and trigger recovery.

Recognized historical sessions may appear in Review before a reliable terminal result is available. This placement is a display choice and creates no completion record. When the current host status conflicts with the recorded phase, placement waits for renewed verification of the turn. The cloud pilot uses the historical fallback for sessions confirmed by the current directory. [Host phase verification](../../src/extensions/service.ts) · [Cloud directory projection](../../src/runtime/board/cloud-board.ts)

Interrupted Codex host sessions stay in recovery until the turn’s cause is confirmed. [Stop attribution](../../acceptance/session-architecture-20261210.zh.md#原生中断归因)

Host and cloud records use separate commit boundaries under the [product ownership rules](../product-principles.md#session-ownership). Compatibility mode reads native sections to retain historical session placement and notes. Cutover requires reviewing the migration preview and checking the ledger on each owning host. [Host commit](../../src/extensions/task-store.ts) · [Installation-local commit](../../src/extensions/records.ts) · [Source and route evidence](../../acceptance/feasibility-20261210.zh.md)

The [migration decoder](../../src/migration/session-placement.ts) reads historical placement. Migration builds candidates from native sections and verifiable historical data. The host’s confirmed execution evidence takes precedence. Old execution and decision fields in the compatibility ledger cannot establish host facts. Cloud record commits check the current workspace, conversation key, and prior revision, so a late cross-window read cannot save through an expired target. [Cloud commit](../../src/runtime/board/storage.ts) · [Workspace check](../../src/runtime/board/cloud-host.ts)

Native archive preflight checks recent turn evidence and available directory revisions. The [product archive contract](../product-principles.md#archive) defines responsibility for concurrent native actions. When confirmation is unavailable, the journal preserves what to read back before retrying. [Archive and rename readback tests](../../src/extensions/desktop/cloud-mutation.test.ts)

## Legacy title jobs

The decoder ignores old title jobs without a bulk rewrite. The next valid commit retains revision checks and saves current fields. A title may contain text that resembles a state label. Its origin is unknown, so the UI displays it in full. [Decoder](../../src/migration/session-placement.ts) · [Compatibility evidence](../../acceptance/session-architecture-20261210.zh.md#退役持久标题同步)
