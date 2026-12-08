# Input, manual placement and titles

English | [中文](board-edits.zh.md)

## Observing and confirming input

Legacy projections and live turns use the same [persistent key encoding](../../src/extensions/activity.ts). It sorts user-item IDs without removing duplicates or reordering the source. An empty stored list has a historical key; a live turn needs at least one observed user item. Changing the encoding could make an existing input look new after import. [SQLite and live comparison](../../src/migration/legacy.test.ts)

A background scan and an edit can discover the same input. Both must arrive at the same input revision and advance it once. If the save sees new input first, persist the observation and reject the stale form before saving its note, moving the card or confirming the input. Only a successful manual save confirms the input it saw. Thus `inputKey` and `confirmedInputKey` can differ. A note or a native section change alone can also invalidate a form. Check `newInputRevision`, `resolveEdit`, `manualRecord` and all three comparisons in `sameCardRevision`. [Service](../../src/extensions/service.ts) · [Revision comparison](../../src/extensions/placement.ts) · [Comparison test](../../src/extensions/title-sync.test.ts) `first native input advances the same revision before a save or a history scan`

## When a phase supersedes a selection

Host task mode updates the board journal from execution phases. Repeated observation, assistant output and reopening preserve manual placement. A genuine new phase can update state and retain the note. The board captures the phase with a manual selection and rereads the host before writing a new phase. For a same-turn terminal phase, `followsHostSelection` requires a known completion after selection and no later than observation. The comparison assumes comparable host clocks. Clock skew and interleaved reconnects await field evidence. In legacy native-section mode, background scans observe input and replies, while explicit user operations set native placement. [Phase implementation](../../src/extensions/service.ts) · [Host and legacy regressions](../../acceptance/candidate-map.json)

For host completion ordering, use `reopening a manual host task distinguishes older completions from a new completion`.

## A saved state can still have a pending title

State and note are persisted first. A rename failure cannot undo an edit, and an old reply cannot clear a newer intent. `syncTitle` derives the prefix from the current native title, skips an already matching title, and reads back the full title after issuing a rename. `resolveTitle` settles only the job for the current account, record and revision. A failure retains work for retry. A lost reply to an applied rename must not cause another write on reopen. Check the [service](../../src/extensions/service.ts), [record updates](../../src/extensions/records.ts) and `restart reconciles a lost rename receipt without repeating an applied write` in the [title regressions](../../src/extensions/title-sync.test.ts). The implementation can skip a write when native placement no longer matches. A cleared intent alone does not prove a rename occurred.

The title regressions cover both an applied rename with a lost response and a successful RPC followed by a stale native title. In the latter case the intent remains pending until a later read confirms the requested title.

Chat and Work can display an entered title immediately. The editor marks it saved after App confirmation or a matching confirmed snapshot. The open editor retains title and note drafts during readback, including titles entered after submission.
