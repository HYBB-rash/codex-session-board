# Input and manual placement

English | [中文](board-edits.zh.md)

## When input counts as confirmed

Historical and current [input keys](../../src/extensions/activity.ts) share an encoding across imports. Empty legacy lists are durable. Live lists may be unloaded. [Migration](../../src/migration/legacy.test.ts)

The visit tracks [input revisions and reminders](../../src/extensions/host-input.ts). Cached hints require matching ledger, session, turn and revision. They cannot establish input or authorize writes. Scans and saves recheck the head. A stale form cannot target another turn even without user items. [Tests](../../src/extensions/title-sync.test.ts)

## Lifecycle ownership

Both stores share [lifecycle rules](../../src/extensions/lifecycle.ts). Codex commits user actions and durable evidence such as superseded deferrals and confirmed stops. Routine phases, input and reply previews come from the current visit.

Editing a note or deferral reason must preserve the original decision time and turn. Otherwise, a [new execution reported after the edit](../../src/extensions/defer-reason.test.ts) may appear to predate the decision and lose its chance to take over. Clearing the reason keeps the deferral. Recheck the original deferral before saving a reason so a stale editor cannot reinstate it. [Isolated desktop check](../../acceptance/live/board-sticky.mjs)

Editing can replace the active branch. Codex checks branch, main status, latest turn and input twice within one account visit and connection. Agreement permits takeover. Same-turn terminal facts cannot regress. Conflicts suspend affected actions. [Branch tests](../../src/extensions/host-attention.test.ts)

Work cannot infer completion from catalog time. Unverified turns preserve choices. Check native actions [independently](../product-principles.md#connectivity-and-recovery). [Projection](../../src/runtime/board/authority/cloud-board.ts)

An unconfirmed takeover shows current execution while blocking management writes across verified peer routes. Only the original connection retries within the same visit and revision. Newer decisions win. Restart checks committed host versions and current facts. [Race tests](../../src/extensions/discovery.test.ts)

Host and cloud commits follow separate [ownership boundaries](../product-principles.md#session-ownership). The host rechecks ledger identity during publication because replacement can invalidate preflight. New directories publish host mode with their configuration. Existing directories keep their settings until migration is verified on each owning host. [Host commit](../../src/extensions/session-authority/task-store.ts) · [Installation-local commit](../../src/extensions/records.ts) · [Configuration initialization](../../src/runtime/board/authority/storage.ts)

The [migration decoder](../../src/migration/session-placement.ts) reads historical placement. Migration builds candidates from native sections and verifiable historical data. The host’s confirmed execution evidence takes precedence. Old execution and decision fields in the compatibility ledger cannot establish host facts. Within an installation, Work views share [one record](../../src/runtime/board/authority/cloud-ledger.test.ts) per client-confirmed user, workspace, and conversation. The main process returns only keys matching that workspace and leaves unassigned data on disk. Commits check the revision and derive the phase under the write lock. Preserve unordered legacy decisions until explicit resumption with fresh evidence. [Cloud commit](../../src/runtime/board/authority/storage.ts) · [Workspace check](../../src/runtime/board/authority/cloud-host.ts)

Codex checks the active directory for edits and archive because archived detail remains readable. Cloud edits verify active identity and revision. Preserve choices until proven phase progression. Rejections can trigger recovery. The journal keeps uncertain submissions for readback. [Native concurrency contract](../product-principles.md#archive) · [Host checks](../../src/extensions/service.ts) · [Cloud regression](../../src/runtime/board/authority/cloud-board.test.ts)

## Title ownership

[Initial naming](../../src/extensions/desktop/title-generation.ts) adapts recognized prompts. Desktop owns persistence and sync. Confirm [drafts](../../src/ui/edit/title-edits.ts) against the original title to protect concurrent edits.

[Work context](../../src/extensions/desktop/work-detail.ts) follows the selected branch. Passive display requires cache hits. Only explicit requests fetch missing history.

[Decoding](../../src/migration/session-placement.ts) ignores legacy title jobs without bulk rewrites. Commits retain revision checks and current fields. Keep prefixes of uncertain origin. [Evidence](../../acceptance/session-architecture-20261210.zh.md#退役持久标题同步)
