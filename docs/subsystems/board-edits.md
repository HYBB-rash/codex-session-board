# Input, manual placement, and titles

English | [中文](board-edits.zh.md)

## When input counts as confirmed

Historical and live inputs share a persistent key. Changing its encoding can make an input look new after import. An empty legacy list already belongs to persisted history. An empty live list can mean input has yet to arrive. [Encoding](../../src/extensions/activity.ts) · [Migration comparison](../../src/migration/legacy.test.ts)

Whether the background scan or form save sees new input first, it must advance the version once. A save records the observation before rejecting a stale form and leaves confirmation to a successful manual save. Dropping the observation on rejection leaves the user with a stale snapshot until the background scan catches up. [First input and save regression](../../src/extensions/title-sync.test.ts)

## When manual placement gives way

Repeated observation and reopening can both surface an old outcome from the same turn. Host-task mode uses the ordering of the manual selection and stage evidence to distinguish that outcome from a later change. Same-turn terminal outcomes depend on comparable host times. Cross-device clock skew and reconnect interleaving still require native checks. [Stage logic](../../src/extensions/service.ts) · [Host-task acceptance cases](../../acceptance/candidate-map.json)

## Local edits and native rename

A saved edit and its native rename are separate commits. A successful native response can precede a readable title change, and an applied rename can lose its receipt. Full-title readback resolves the current intent so reopening can recover confirmation and an older receipt cannot clear a newer intent. [Title synchronization regressions](../../src/extensions/title-sync.test.ts)

When App detail reads are rate limited, a cached active Chat or Work card can still save a board note. The save checks the App workspace and the board revision, then changes only the note in the board ledger. Placement and native edits still require their normal confirmation because a cached card can lag an archive or a new turn. [Cloud board edits](../../src/runtime/board/cloud-board.ts)
