# Codex Enhancer product principles and invariants

English | [中文](product-principles.zh.md)

This document and its Chinese translation are the project’s sole product definition. Architecture, development, and acceptance documents refer to this contract. It defines target behavior. Investigate divergences from the implementation as separate work.

## 1. Product boundaries

- Codex is an independent product entry point and development environment. ChatGPT is another product entry point offering experiences such as Chat and Work.
- Enhancer is an optional interface over official Codex Desktop for managing agent sessions across sources. It does not replace the client or introduce a team collaboration platform or a separate task system.
- The official entry point does not load Enhancer. Only the designated enhanced entry point loads it. Do not introduce a separate server. Do not introduce an observer that outlives Enhancer merely to keep state current without authorization.
- The official client handles execution. Window modes control presentation without creating separate session spaces or state systems. Switching modes or opening or closing the board must preserve execution, session identity, and ownership of both execution and management.
- Prefer official sessions, official operations, and existing Enhancer capabilities. Preserve behavior outside the requested scope. Redesigns of the custom sidebar, board, session overlay, focus mode, or other independent features require confirmation.

<a id="session-ownership"></a>

## 2. Session identity and management ownership

- Enhancer manages actual sessions. Cards are management views. Sessions contributing to the same work retain individual identities, execution facts, and lifecycles. Keep retired to-dos solely for [preservation, verification and migration](../scripts/session-retirement.md).
- Verify Chat, Work, and Codex session sources and identities against the official client’s session and ownership records. Entry point or window mode alone is insufficient. Identity is independent of execution environment and resource permissions.
- For a session within its ownership scope, the sidebar, board, native list, archive history, and verified local and remote routes use the same identity and authoritative state. Isolate identities across sources, accounts, session spaces, and owning hosts. Titles and unverified IDs alone are insufficient for matching.
- The owning host is authoritative for each Codex session’s single lifecycle record. The local host can operate independently. Verify whether local, SSH, and Remote Control routes reach that record. Disable relevant management writes wherever ownership is unproven.
- Chat and Work use one persistent directory and management record per installation, user, account, workspace, origin and canonical session. The official client supplies execution facts. Manual management state has no cross-device consistency guarantee. Do not add shared infrastructure for such consistency.
- For each supported operation, include accessible unarchived sessions that meet its requirements. Creation entry point, project, age, and previous viewing do not determine eligibility. Filters affect presentation.
- Existing sessions and sessions created through the native UI or Enhancer follow the same management rules. A session must never acquire a second state record or a duplicate card.

<a id="3-a-single-lifecycle-state"></a>

## 3. Session management and execution facts

Model management state separately from execution facts. Facts describe actual turns and phases. Neither an environment’s capabilities nor a card’s state proves that execution started or ended.

Each active Codex session has one lifecycle state. Automatic placement follows current execution facts. Check deferral and archive eligibility separately.

| Fact | State | Deferrable | Archivable |
|---|---|---|---|
|Executing|In progress|No|No|
|Waiting for approval or input|Blocked|No|No|
|Terminal failure or interruption with unknown cause|Blocked|Yes|Yes|
|Normal completion or confirmed user stop|To review|Yes|Yes|
|Execution fact cannot be verified|Recovery area|No|No|

- Only valid user deferral creates the fourth state, Deferred. Opening, reading, or closing a session preserves its state. Do not add states such as “Unknown” or “Done”.
- Once turn identity, ordering, and readback confirm termination, the table applies even without `completedAt`. Normal completion means To review. Unattributed interruption means Blocked. Only unverifiable execution facts require recovery.
- Deferral preserves execution facts. Duplicate or late events cannot undo a manual decision. A new execution phase can take over.
- When active automatic management is restored, immediately verify the latest execution facts before clearing a manual decision.

### Chat and Work

- Confirmed active sessions with valid access are manageable. Historical sessions without a decision or execution evidence start in To review as a management choice only. Users can choose any of the four states and edit notes, priority and available tags. Moving a card preserves execution and its evidence.
- Automatic placement follows known facts in the table. Missing detail, eviction and restart preserve placement. Only a new turn or a subsequent phase of the same turn proven later than the decision can supersede it. Distinguish occurrence, observation and decision times. Rereads, syncs, catalog timestamps and read markers cannot establish progression. Preserve decisions when ordering is unclear.
- Native opening, sending, renaming, archiving and restoration each require their own official capability. Archive also requires current terminal evidence. Manual placement and historical summaries confer no such authority.
- Only the user’s Sync history action initiates enumeration of the current directory scope. Support stopping, resuming and repeating it. Report actual scope, counts and incomplete coverage. Merge batches without inferring deletion or archive from gaps. Retire old access on identity change.
- Browse, filter, search and sort the ledger. Normal observation consumes client data and checks locally. Only explicit sync and native user operations may add cloud requests. Sync never fetches individual transcripts, trees or turns.

<a id="visual-projection"></a>

## 4. Visual projection and state consistency

- Show the authoritative management state through runtime visuals in the enhanced UI. The user owns the full session title. State changes never persist changes to that title or derive state from it.
- Optimistic UI feedback is allowed. Present an admissible change immediately and retain unconfirmed intent, causality, versions, and recovery information internally. Confirmation depends on reliable acknowledgments, readback, and appropriate retries. After a definite failure and exhaustion of the retry policy, verify the current state, correct the optimistic display, and explain the failure in a lightweight toast.
- Rollback, compensation, delayed acknowledgments, and retries must preserve newer authoritative records, user operations, agent execution facts, and user title text. If a fact has already occurred and its projection fails, preserve the fact. Validate the boundaries of compensation and surface conflicts instead of silently discarding them.
- Concurrent Enhancer ledger submissions use conditional validation against the authoritative record. The first valid submission succeeds. A stale submission must reread and reconcile with the current record. A conflict requires renewed user confirmation and cannot be resolved through last-write-wins. Retries must not repeat the underlying operation. Unrelated operations should continue normally.

<a id="archive"></a>

## 5. Archiving is separate from completion

- Archiving removes a session from active management on a separate dimension. It does not add a lifecycle state, signal task success, or delete the session.
- The user initiates archiving. Agent completion never triggers automatic archiving. Enhancer checks eligibility against the latest verifiable execution facts before dispatch. Archive and restore use the actual native operation and require reliable confirmation.
- Eligibility checks and native archiving are separate. The native system resolves concurrent external operations. Enhancer verifies its own outcomes without inferring external intent, arbitrating globally or compensating for external changes.
- Sidebar and board share eligibility and one archive attempt. The board may remove rows optimistically. The sidebar shows progress or uncertainty until confirmation. Authoritative changes, recovery and revocation take precedence.
- Retain identity, prior state and restoration data. History unifies safely discoverable archives.
- Archived sessions allow viewing only. Restore before continuing or managing them. Preserve prior valid state where current evidence and newer decisions permit.

<a id="connectivity-and-recovery"></a>

## 6. Capabilities, connectivity, and recovery

- Sessions from the same source can differ in execution environment and resource permissions. Work can use a cloud environment. Depending on its environment and authorization, Work may also read files, write files, or run programs within restricted local directories. Neither source nor window mode establishes the environment or permissions.
- File reads, file writes, program execution, and execution monitoring are independent capabilities, each with a defined resource scope. Permissions never transfer automatically between sessions. Enhancer does not automatically inherit Work’s local access.
- Respect management ownership. Enhancer may offer operations only after verifying its own current authorization and capability per session, source, route, operation, and target resource. Insufficient evidence means the capability is unknown. Absence requires confirmation, as does loss of a previously valid capability.
- Routes without management writes may retain existing non-management uses. Discoverability is independent of normal management eligibility. Show sessions with missing prerequisites only at the level their verified capabilities support, without presenting them as fully managed.
- Isolate temporary failures to the smallest possible scope. When permissions change or capabilities degrade, suspend affected operations, preserve data, and recheck eligibility before resuming. Other operations and hosts continue operating.
- When the owning client is offline, show only its offline status and hide all its sessions. Do not show stale cached sessions or allow offline edits or state drafts. Preserve authoritative state and history. An online indicator alone does not establish that the data is available.
- After the owning client reconnects, read the authoritative record and current facts, then reconcile unresolved operations. Restore normal display independently for each session so that one failure does not block the others.
- When online, if Codex execution cannot be verified or identity conflicts, access faults, ledger damage or uncertain native writes prevent reliable Chat or Work management, keep it discoverable in a separate recovery area outside the normal state columns.
- The recovery area is separate from lifecycle states and board columns. Hide its entry point when there are no failures. When needed, let the user expand "Recovering · N". Retain the title, identity, owning client, and last confirmed state and time. Mark historical information as such and show recovery progress. Reduce the retry frequency after automatic attempts fail, allow a manual retry, and show a lightweight failure notice.
- Use a native read-only overlay only after verifying that every write entry point, including sending, state edits, and archiving, is reliably restricted. Otherwise, use a history viewer where safe, or show the session identity alone. A native read-only overlay is optional for each source. Once verification succeeds, return the session to its column automatically and lift any read-only restriction in an open native overlay.
- When restarting through Enhancer, verify native changes that occurred while it was inactive. Persisted records alone do not establish current facts. Within the running app, switching modes or collapsing the board keeps existing observation and management mechanisms running without duplicate registration or interrupting the agent.

## 7. Interaction continuity

- Enhancer mode replaces only the sidebar. On first entry, leave the board closed. On subsequent entries, the drawer defaults to collapsed. Mode changes preserve the main content and the current native session.
- Prioritize single-line sidebar titles. Hover reveals snapshot details without requests. Offer direct archive only when eligible, recheck the original target before dispatch and preserve native navigation afterwards.
- The board is an overlay drawer. Its unobtrusive handle is always visible, vertically centered on the sidebar's right edge. Close it with the handle or Escape. Clicking outside leaves it open. While open, freeze interaction beneath it and preserve mounted content and agent execution.
- Reuse the existing session overlay, focus mode, and open and close animations. Keep interactions consistent and reuse native session content within each source’s verified capabilities. Only one session overlay may be open at a time. While an overlay or focus mode is open, prevent mode changes and closing the underlying drawer with either mouse or keyboard. Preserve the return path, filters, sort order, scroll position, and view state.
- A session overlay can close on an outside click, its close button, or Escape. In focus mode, Escape first exits focus and a subsequent Escape closes the overlay. Inner popups and edits handle Escape first. Preserve unsaved edits until the user saves or cancels. Mode changes must respect that decision.
- Provide one entry point for creating sessions. After source selection, reuse the native new-session experience inside the overlay. Do not create a card for an empty draft. Admit the session after the first message is sent successfully and the identity is confirmed. Use In progress when execution starts, and keep the session overlay open.

## 8. Development and review constraints

- Prioritize reliability over feature coverage. Support fewer sources when that is the scope the evidence supports.
- Distinguish product rules, technical proposals, current implementation, and verification results. Only report interface capabilities as implemented when verified. Do not weaken invariants to match the current code.
- When types, checks, tests, or runtime constraints can express a rule, favor an executable contract during implementation. This document preserves product semantics and the rationale for tradeoffs. Do not rely solely on prompts to enforce mechanically verifiable rules.
- Determine file layout, tables, frameworks, retry counts, timeouts, and internal algorithms through investigation and acceptance checks. When product goals conflict, present the evidence and options for the product owner to decide. Do not revise the product semantics without approval.
