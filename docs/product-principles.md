# Codex Enhancer product principles and invariants

English | [中文](product-principles.zh.md)

This bilingual contract alone defines target behavior for architecture, development and acceptance. Investigate deviations separately.

## 1. Product boundaries

- Codex is an independent product and development environment. ChatGPT Work is a separate product and work experience.
- Enhancer adds optional session management across sources to official Codex Desktop. It preserves the official client and provides neither a team platform nor a separate task system.
- Only the enhanced launcher loads Enhancer. Do not introduce a separate server. Maintaining real-time status alone does not authorize keeping observers running after exit.
- The client owns execution. Modes change presentation without creating separate session spaces or state systems. Mode changes and board visibility preserve execution, session identity and both execution and management ownership.
- Match each source client’s eligibility, semantics, confirmations and side effects for every native operation. Preserve all safeguards. Add no business restrictions or management-state gates. Where faithful behavior is uncertain, reuse the official action or guide users to the target’s native controls.
- Reuse official sessions and existing features. Preserve unrelated behavior. Sidebar, board, overlay, focus and other redesigns require approval.

<a id="session-ownership"></a>

## 2. Session identity and management ownership

- Enhancer manages actual sessions. Cards are management views. Sessions contributing to the same work retain individual identities, execution facts, and lifecycles. Keep retired to-dos solely for [preservation, verification and migration](../scripts/session-retirement.md).
- Verify Work and Codex session sources and identities against the official client’s session and ownership records. Entry point or window mode alone is insufficient. Identity is independent of execution environment and resource permissions.
- For a session within its ownership scope, the sidebar, board, native list, archive history, and verified local and remote routes use the same identity and authoritative state. Isolate identities across sources, accounts, session spaces, and owning hosts. Titles and unverified IDs alone are insufficient for matching.
- The owning host is authoritative for each Codex session’s single lifecycle record. The local host can operate independently. Verify whether local, SSH, and Remote Control routes reach that record. Disable relevant management writes wherever ownership is unproven.
- Work uses one persistent directory and management record per installation, user, account, workspace, origin and canonical session. The official client supplies execution facts. Manual management state has no cross-device consistency guarantee. Do not add shared infrastructure for such consistency.
- Include every eligible accessible unarchived session per operation regardless of origin, project, age or prior viewing. Filters affect presentation only.
- Discover every in-scope Codex session. Automatically manage eligible history, including sessions predating installation. Prefer official capabilities without requiring users to choose a range, open sessions or send messages. Apply the same rules to existing, native and Enhancer-created sessions. Never duplicate cards or state.

<a id="3-a-single-lifecycle-state"></a>

## 3. Session management and execution facts

Model management state separately from execution facts. Facts describe actual turns and phases. Neither an environment’s capabilities nor a card’s state proves that execution started or ended.

Each active Codex session has one lifecycle state. This table governs automatic placement and deferral only.

| Fact | State | Deferrable |
|---|---|---|
|Executing|In progress|No|
|Waiting for approval or input|Blocked|No|
|Terminal failure or interruption with unknown cause|Blocked|Yes|
|Normal completion or confirmed user stop|To review|Yes|
|Execution fact cannot be verified|Recovery area|No|

- Only valid user deferral creates the fourth state, Deferred. Opening, reading, or closing a session preserves its state. Do not add states such as “Unknown” or “Done”.
- Once turn identity, ordering, and readback confirm termination, the table applies even without `completedAt`. Normal completion means To review. Unattributed interruption means Blocked. Only unverifiable execution facts require recovery.
- Deferral preserves execution facts. Duplicate or late events cannot undo a manual decision. A new execution phase can take over.
- When active automatic management is restored, immediately verify the latest execution facts before clearing a manual decision.

### Work

- Confirmed active sessions with valid access are manageable. Historical sessions without a decision or execution evidence start in To review as a management choice only. Users can choose any of the four states and edit notes, priority and available tags. Moving a card preserves execution and its evidence.
- Automatic placement follows known facts in the table. Missing detail, eviction and restart preserve placement. Only a new turn or a subsequent phase of the same turn proven later than the decision can supersede it. Distinguish occurrence, observation and decision times. Rereads, syncs, catalog timestamps and read markers cannot establish progression. Preserve decisions when ordering is unclear.
- Verify native access separately for opening, sending, renaming, archiving and restoring. A verified historical summary can initiate archive without another send, history backfill or management change. Questions, approvals and handoffs inform placement and concurrency checks.
- Only the user’s Sync history action initiates enumeration of the current directory scope. Support stopping, resuming and repeating it. Report actual scope, counts and incomplete coverage. Merge batches without inferring deletion or archive from gaps. Retire old access on identity change.
- Browse, filter, search and sort the ledger. Normal observation consumes client data and checks locally. Only explicit sync and native user operations may add cloud requests. Sync never fetches individual transcripts, trees or turns.

<a id="visual-projection"></a>

## 4. Visual projection and state consistency

- Show the authoritative management state through runtime visuals in the enhanced UI. The user owns the full session title. State changes never persist changes to that title or derive state from it.
- Optimistic UI feedback is allowed. Present an admissible change immediately and retain unconfirmed intent, causality, versions, and recovery information internally. Confirmation depends on reliable acknowledgments, readback, and appropriate retries. After a definite failure and exhaustion of the retry policy, verify the current state, correct the optimistic display, and explain the failure in a lightweight toast.
- Rollback, compensation, late receipts and retries must preserve newer authority, user actions, execution facts and titles. Never fabricate history after projection failure. Verify compensation boundaries and surface conflicts.
- Use conditional ledger writes. The first valid commit wins. Reread stale versions and obtain renewed confirmation for conflicts. Never overwrite blindly, duplicate operations on retry or block unrelated work.

<a id="archive"></a>

## 5. Archiving is separate from completion

- Archiving removes a session from active management on a separate dimension. It does not add a lifecycle state, signal task success, or delete the session.
- Only users initiate archive. Never auto-archive or clean up completed sessions. Follow native behavior for running, waiting, handed-off, unknown and scheduled sessions. Missing records, turns, ordinary user input, details or end times alone never disqualify a session.
- Recheck target, access and concurrent changes before dispatch. Preserve native confirmations, execution and descendant handling, schedules, worktrees, navigation, drafts and undo. Cancellation sends nothing. Direct users to native controls when confirmation is unavailable. Verify archive and restore outcomes.
- Checks and dispatch are separate. Native systems resolve external races. Verify our outcomes without inferring intent, arbitrating or compensating for external changes.
- Board, sidebar and eligible recovery entries share eligibility and one attempt. Respond immediately. Keep sidebar progress visible. Verify uncertain outcomes before retrying. Explain failures and next steps. Hide or explain unavailable actions.
- Retain identity, prior state and restoration data. History unifies safely discoverable archives.
- Archived sessions allow viewing only. Restore before continuing or managing them. Preserve prior valid state where current evidence and newer decisions permit.

<a id="connectivity-and-recovery"></a>

## 6. Capabilities, connectivity, and recovery

- Sessions from the same source can differ in execution environment and resource permissions. Work can use a cloud environment. Depending on its environment and authorization, Work may also read files, write files, or run programs within restricted local directories. Neither source nor window mode establishes the environment or permissions.
- File reads, file writes, program execution, and execution monitoring are independent capabilities, each with a defined resource scope. Permissions never transfer automatically between sessions. Enhancer does not automatically inherit Work’s local access.
- Respect management ownership. Enhancer may offer operations only after verifying its own current authorization and capability per session, source, route, operation, and target resource. Insufficient evidence means the capability is unknown. Absence requires confirmation, as does loss of a previously valid capability.
- Routes without management writes may retain existing non-management uses. Discoverability is independent of normal management eligibility. Show sessions with missing prerequisites only at the level their verified capabilities support, without presenting them as fully managed.
- Isolate temporary failures to the smallest possible scope. When permissions change or capabilities degrade, suspend affected operations, preserve data, and recheck eligibility before resuming. Other operations and hosts continue operating.
- Offline, show only client status. Hide its sessions, disallow edits and drafts, and preserve authoritative state and history. Connectivity alone cannot establish availability.
- On reconnection, verify authoritative records and current facts, reconcile unresolved operations and restore each session independently.
- Keep online sessions discoverable in recovery when Codex execution is unverifiable or identity, access, ledger or pending writes prevent reliable management. Unknown execution permits native archive. Unverified target or access blocks writes.
- Show outstanding startup or reconnection checks as progress, separate from failures. Prioritize running sessions and those awaiting approval or input. Enable verified operations per session and hide progress when done. Outside lifecycle columns, offer expandable “Recovering · N” only for failures. Show progress, title, identity, owner and labeled historical state and time. Back off temporary failures, allow manual retries and report failures discreetly. Recheck lost eligibility while preserving decisions, execution, priorities, notes, pending operations and archive records.
- When verified, never-managed Codex history still lacks evidence after available compatibility checks, explain the gap. Preserve discovery and independent operations. Stop periodic rereads and repeated alerts. Recheck on relevant events, catalog or execution changes, opening, continuation, manual retry, access or capability changes and restart. Silent external repairs can wait until that next check. Never infer termination or borrow child input.
- Optional native read-only overlays require verified restrictions on all writes, including sends, edits and archive. Otherwise show safe history or identity alone. Successful verification automatically restores placement and lifts restrictions in place.
- Recheck native changes after restart. Persistence alone cannot prove current facts. Mode changes and drawer toggles preserve observation and management without duplicate registration or interrupting agents.

## 7. Interaction continuity

- The enhanced launcher defaults to the Enhancer sidebar after verifying the mode control. Preserve later choices across remounts in that window. Enter with the drawer closed and keep the current conversation and main content.
- Show presses, departures, moves and rollbacks without delaying actions, implying success or losing reading position. Respect reduced motion.
- Prioritize single-line sidebar titles. Hover reveals snapshot details without requests. Offer direct archive only when eligible, recheck the original target before dispatch and preserve native navigation afterwards.
- The board overlays the workspace. Its handle extends from the sidebar’s right edge at the project selector, stays visible during scrolling and yields to the mode menu. Center the return handle vertically at the board’s usable right edge. The handle or Escape closes it. Outside clicks keep it open. Freeze underlying interactions and preserve mounted content and agent execution.
- Reuse the existing session overlay, focus mode, and open and close animations. Keep interactions consistent and reuse native session content within each source’s verified capabilities. Only one session overlay may be open at a time. While an overlay or focus mode is open, prevent mode changes and closing the underlying drawer with either mouse or keyboard. Preserve the return path, filters, sort order, scroll position, and view state.
- A session overlay can close on an outside click, its close button, or Escape. In focus mode, Escape first exits focus and a subsequent Escape closes the overlay. Inner popups and edits handle Escape first. Preserve unsaved edits until the user saves or cancels. Mode changes must respect that decision.
- Provide one entry point for creating sessions. After source selection, reuse the native new-session experience inside the overlay. Do not create a card for an empty draft. Admit the session after the first message is sent successfully and the identity is confirmed. Use In progress when execution starts, and keep the session overlay open.

## 8. Development and review constraints

- Prioritize reliability over feature coverage. Support fewer sources when that is the scope the evidence supports.
- Distinguish product rules, technical proposals, current implementation, and verification results. Only report interface capabilities as implemented when verified. Do not weaken invariants to match the current code.
- When types, checks, tests, or runtime constraints can express a rule, favor an executable contract during implementation. This document preserves product semantics and the rationale for tradeoffs. Do not rely solely on prompts to enforce mechanically verifiable rules.
- Determine file layout, tables, frameworks, retry counts, timeouts, and internal algorithms through investigation and acceptance checks. When product goals conflict, present the evidence and options for the product owner to decide. Do not revise the product semantics without approval.
