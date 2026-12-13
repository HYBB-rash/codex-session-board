# Input and manual placement

English | [中文](board-edits.zh.md)

## When input counts as confirmed

Historical and live inputs share a persistent key. Changing its encoding can make an input look new after import. An empty legacy list already belongs to persisted history. An empty live list can mean input has yet to arrive. [Encoding](../../src/extensions/activity.ts) · [Migration comparison](../../src/migration/legacy.test.ts)

Whether the background scan or form save sees new input first, it must advance the version once. A save records the observation before rejecting a stale form and leaves confirmation to a successful manual save. Dropping the observation on rejection leaves the user with a stale snapshot until the background scan catches up. [First input and save regression](../../src/extensions/title-sync.test.ts)

## Lifecycle ownership

The ledgers share [lifecycle decisions](../../src/extensions/lifecycle.ts). Runtime adapters use the service contract. [Board authority](../../src/runtime/board/authority) owns policy and storage. Commits derive lifecycle from the current revision. Deferral retains the confirmed phase until a later phase is verified.

Codex flags identify phase kinds. Notifications trigger status and newest-first turn readback on the current connection. Deduplication compares consecutive confirmations. A different turn needs native history containing the prior turn. Conflicting reads or unknown order trigger recovery with the saved state.

Codex retains historical display rules without creating completion records. Chat and Work require evidence beyond catalog time to establish completion. Unverified turns preserve placement. Native actions follow [recovery rules](../product-principles.md#connectivity-and-recovery). [Host phases](../../src/extensions/service.ts) · [Client projection](../../src/runtime/board/authority/cloud-board.ts)

Codex confirms termination from turn identity, native ordering, and readback. Confirmed outcomes and eligibility for deferral or archiving stand even without `completedAt`. Only unverifiable facts require recovery. Late or duplicate observations preserve deferral until a new turn is confirmed. [Phase evidence](../../src/extensions/activity.ts) · [Timestamp regression](../../src/extensions/activity.test.ts) · [Lifecycle acceptance](../../acceptance/work-1-session-lifecycle.zh.md#原生等待期间的进程重启)

Host and cloud commits follow separate [ownership boundaries](../product-principles.md#session-ownership). The host rechecks ledger identity during publication because replacement can invalidate preflight. New directories publish host mode with their configuration. Existing directories keep their settings until migration is verified on each owning host. [Host commit](../../src/extensions/session-authority/task-store.ts) · [Installation-local commit](../../src/extensions/records.ts) · [Configuration initialization](../../src/runtime/board/authority/storage.ts)

The [migration decoder](../../src/migration/session-placement.ts) reads historical placement. Migration builds candidates from native sections and verifiable historical data. The host’s confirmed execution evidence takes precedence. Old execution and decision fields in the compatibility ledger cannot establish host facts. Within an installation, Chat and Work views share [one record](../../src/runtime/board/authority/cloud-ledger.test.ts) per client-confirmed user, workspace, and conversation. The main process returns only keys matching that workspace and leaves unassigned data on disk. Commits check the revision and derive the phase under the write lock. Preserve unordered legacy decisions until explicit resumption with fresh evidence. [Cloud commit](../../src/runtime/board/authority/storage.ts) · [Workspace check](../../src/runtime/board/authority/cloud-host.ts)

Codex checks the active directory for edits and archive because archived detail remains readable. Cloud edits verify active identity and revision. Preserve choices until proven phase progression. Rejections can trigger recovery. The journal keeps uncertain submissions for readback. [Native concurrency contract](../product-principles.md#archive) · [Host checks](../../src/extensions/service.ts) · [Cloud regression](../../src/runtime/board/authority/cloud-board.test.ts)

## Legacy title jobs

The decoder ignores old title jobs without a bulk rewrite. The next valid commit retains revision checks and saves current fields. A title may contain text that resembles a state label. Its origin is unknown, so the UI displays it in full. [Decoder](../../src/migration/session-placement.ts) · [Compatibility evidence](../../acceptance/session-architecture-20261210.zh.md#退役持久标题同步)
