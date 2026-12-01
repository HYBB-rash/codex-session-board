# Input, manual placement and titles

English | [中文](board-edits.zh.md)

## Observing and confirming input

Legacy projections and live turns use the same [persistent key encoding](../../src/extensions/activity.ts). It sorts user-item IDs without removing duplicates or reordering the source. An empty stored list has a historical key; a live turn needs at least one observed user item. Changing the encoding could make an existing input look new after import. [SQLite and live comparison](../../src/migration/legacy.test.ts)

A background scan and an edit can discover the same input. Both must arrive at the same input revision and advance it once. If the save sees new input first, persist the observation and reject the stale form before saving its note, moving the card or confirming the input. Only a successful manual save confirms the input it saw. Thus `inputKey` and `confirmedInputKey` can differ. A note or a native section change alone can also invalidate a form. Check `newInputRevision`, `resolveEdit`, `manualRecord` and all three comparisons in `sameCardRevision`. [Service](../../src/extensions/service.ts) · [Revision comparison](../../src/extensions/placement.ts) · [Comparison test](../../src/extensions/title-sync.test.ts) `first native input advances the same revision before a save or a history scan`

## When a phase supersedes a selection

Repeated observation, assistant output and reopening must preserve manual placement. A genuine new phase can take over while retaining the manual note. One turn can pause for approval and resume. Suppressing the whole turn by ID misses both changes. Native-section mode records intent before moving and reconciles the actual position after a lost reply. Host mode captures the phase at selection and rereads the host before writing a new phase. For a same-turn terminal phase, `followsHostSelection` also requires a known completion after selection and no later than observation. An unproven order preserves the selection. The comparison assumes comparable clocks. Clock skew and interleaved reconnects on two devices await field evidence. [Phase implementation](../../src/extensions/service.ts) · [AUTO-005 and bound fixtures](../../acceptance/candidate-map.json) · [Host reopen and late-reply tests](../../src/extensions/discovery.test.ts)

For host completion ordering, use `reopening a manual host task distinguishes older completions from a new completion`.

## A saved state can still have a pending title

State and note are persisted first. A rename failure cannot undo an edit, and an old reply cannot clear a newer intent. `syncTitle` derives the prefix from the current native title, skips an already matching title, and reads back the full title after issuing a rename. `resolveTitle` settles only the job for the current account, record and revision. A failure retains work for retry. A lost reply to an applied rename must not cause another write on reopen. Check the [service](../../src/extensions/service.ts), [record updates](../../src/extensions/records.ts) and `restart reconciles a lost rename receipt without repeating an applied write` in the [title regressions](../../src/extensions/title-sync.test.ts). The implementation can skip a write when native placement no longer matches. A cleared intent alone does not prove a rename occurred.

The title regressions cover both an applied rename with a lost response and a successful RPC followed by a stale native title. In the latter case the intent remains pending until a later read confirms the requested title.
