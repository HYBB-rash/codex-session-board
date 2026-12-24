# Codex Enhancer product principles and invariants

English | [中文](product-principles.zh.md)

This bilingual contract alone defines target behavior for architecture, development and acceptance. Investigate deviations separately.

## 1. Product boundaries

**Give users their attention back. Work delegated to an agent should run quietly. Only ask for attention when users need to decide, provide input or review results.**

Make running work unobtrusive, recognizable and inspectable on demand. Show titles alone. Only confirmed native execution permits a slow, steadily rotating light gray ring, static under reduced motion.

Only the board’s **In progress** column defaults to five cards plus stacked edges. Show total and remaining counts. Search reveals every match. Reviews and blockers surface without expansion.

Deferred cards keep context and colored stickies, even blank. Reasons are optional. Skippable dictation cleanup preserves intent. Review and unblock sequentially using verified native details. Preserve reading positions and targets.

Start at **All sessions**. Remember deliberate project visits per window and account. **Daily sessions** spans confirmed projectless work across hosts and sources. Quietly show verified nonzero review and blocker counts outside the selected project or Daily sessions, regardless of filters.

- Codex and ChatGPT Work are distinct products with separate work environments.
- Enhancer preserves official Codex Desktop, adding optional cross-source session management. It provides neither a team platform nor an independent task system.
- Only the enhanced launcher loads Enhancer. No separate server. Live updates alone cannot justify post-exit observation.
- The official client owns execution. Modes affect presentation only. Mode and board changes preserve execution, session identity and both ownership scopes.
- Match each source client’s eligibility, semantics, confirmations and side effects. Preserve safeguards. Add no business restrictions or management-state gates. When uncertain, reuse the official action or direct users to its native controls.
- Reuse official sessions and existing features. Preserve unrelated behavior. Sidebar, board, overlay, focus and other redesigns require approval.

<a id="session-ownership"></a>

## 2. Session identity and management ownership

- Enhancer manages actual sessions. Cards are management views. Sessions contributing to the same work retain individual identities, execution facts, and lifecycles. Keep retired to-dos solely for [preservation, verification and recovery](../scripts/session-retirement.md).
- Verify Work and Codex session sources and identities against the official client’s session and ownership records. Entry point or window mode alone is insufficient. Identity is independent of execution environment and resource permissions.
- For a session within its ownership scope, the sidebar, board, native list, archive history, and verified local and remote routes use the same identity and authoritative state. Isolate identities across sources, accounts, session spaces, and owning hosts. Titles and unverified IDs alone are insufficient for matching.
- The owning host stores Codex decisions. The local host works independently. Verify ownership before local, SSH or Remote Control routes share decisions or allow the corresponding writes.
- Work uses one persistent directory and management record per installation, user, account, workspace, origin and canonical session. The official client supplies execution facts. Manual management state has no cross-device consistency guarantee. Do not add shared infrastructure for such consistency.
- Include every eligible accessible unarchived session per operation regardless of origin, project, age or prior viewing. Filters affect presentation only.
- Discover every in-scope Codex session. Automatically manage eligible history, including sessions predating installation. Prefer official capabilities without requiring users to choose a range, open sessions or send messages. Apply the same rules to existing, native and Enhancer-created sessions. Never duplicate cards or state.

<a id="3-a-single-lifecycle-state"></a>

## 3. Session management and execution facts

Model management state separately from execution facts. Facts describe actual turns and phases. Neither an environment’s capabilities nor a card’s state proves that execution started or ended.

The sidebar and board classify each Codex session once using current native facts about the main thread.

| Fact | State | Deferrable |
|---|---|---|
|Executing|In progress|No|
|Waiting for approval or input|Blocked|No|
|Confirmed terminal failure|Blocked|Yes|
|Confirmed interruption of unknown cause|Blocked|No|
|Normal completion or confirmed user stop|To review|Yes|
|Insufficient evidence|Keep the session accessible without assigning a column|No|

- Only user deferral creates Deferred. Opening, reading, renaming and refreshing preserve that choice for the same turn. Canceling deferral restores automatic placement. Users cannot force In progress or Blocked.
- Verify current branch, turn and terminal status even if earlier turns or `completedAt` are absent. Unloaded data, icons and error text cannot prove termination. Follow native unread and side chat indicators. Side chats never determine main thread placement.
- Confirmed new execution supersedes deferral. Rollback, restart, out-of-order notifications and late replies cannot revive a superseded decision.
- Verify scope, session, current task and decision revision before writing. Preserve user data, necessary stop evidence and unresolved receipts.

### Work

- Confirmed active sessions with valid access are manageable. Historical sessions without a decision or execution evidence start in To review as a management choice only. Users can choose any of the four states and edit notes and available tags. Moving a card preserves execution and its evidence.
- Automatic placement follows known facts in the table. Missing detail, eviction and restart preserve placement. Only a new turn or a subsequent phase of the same turn proven later than the decision can supersede it. Distinguish occurrence, observation and decision times. Rereads, syncs, catalog timestamps and read markers cannot establish progression. Preserve decisions when ordering is unclear.
- Verify native access separately for opening, sending, renaming, archiving and restoring. A verified historical summary can initiate archive without another send, history backfill or management change. Questions, approvals and handoffs inform placement and concurrency checks.
- Only user-initiated Sync history enumerates accessible sessions. Users can stop, resume and repeat it. Report actual scope, counts and incomplete coverage. Merge batches without inferring deletion or archive from gaps. Retire old access on identity change.
- Browse, filter, search and sort the ledger. Observe client data passively. Only explicit sync and native user actions permit cloud requests, including bounded archive/restore readback by receipt without replay. Sync excludes individual transcripts, trees and turns.

<a id="visual-projection"></a>

## 4. Visual projection and state consistency

- Project authoritative state at runtime. Users own titles and confirm suggestions after initial naming. Never encode or infer state through titles.
- Optimistic feedback may show eligible changes immediately. Retain intent, causality, versions and recovery data until reliable receipts, readback and appropriate retries confirm them. On definitive failure after retries, verify current state, correct the display and show a brief toast.
- Rollback, compensation, late receipts and retries must preserve newer authority, user actions, execution facts and titles. Never fabricate history after projection failure. Verify compensation boundaries and surface conflicts.
- Use conditional ledger writes. The first valid commit wins. Reread stale versions and obtain renewed confirmation for conflicts. Never overwrite blindly, duplicate operations on retry or block unrelated work.

<a id="archive"></a>

## 5. Archiving is separate from completion

- Archiving removes a session from active management on a separate dimension. It does not add a lifecycle state, signal task success, or delete the session.
- Only users initiate archive. Never auto-archive or clean up completed sessions. Follow native behavior for running, waiting, handed-off, unknown and scheduled sessions. Missing records, turns, ordinary user input, details or end times alone never disqualify a session.
- Recheck target, access and concurrent changes before dispatch. Preserve native confirmations, execution and descendant handling, schedules, worktrees, navigation, drafts and undo. Cancellation sends nothing. Direct users to native controls when confirmation is unavailable. Verify archive and restore outcomes.
- Checks and dispatch are separate. Native systems resolve external races. Verify our outcomes without inferring intent, arbitrating or compensating for external changes.
- Board and sidebar share eligibility and one archive attempt. Respond immediately. Keep sidebar progress visible. Verify uncertain outcomes before retrying. Explain unavailable actions, failures and next steps.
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
- Online, show each safely identifiable session with its permitted native actions. Unknown execution permits native archive. Unverified target or access blocks writes.
- Prioritize running and waiting sessions in the background. Preserve decisions, notes and unresolved operations. Back off on temporary failures. Omit recovery panels, extra states and technical progress. Explain problems only on affected actions.
- If verified history lacks facts after compatibility checks, stop repeated reads and alerts. Recheck on relevant events, catalog or execution changes, opening, continuation, refresh, permission changes or restart. Never infer termination or borrow child input.
- Optional native read-only overlays require verified restrictions on all writes, including sends, edits and archive. Otherwise show safe history or identity alone. Successful verification automatically restores placement and lifts restrictions in place.
- Recheck native changes after restart. Persistence alone cannot prove current facts. Mode changes and drawer toggles preserve observation and management without duplicate registration or interrupting agents.

## 7. Interaction continuity

- On enhanced launch, verify the mode control before defaulting to the Enhancer sidebar. Preserve window choices across remounts. Enter with the drawer closed and native conversation and content unchanged.
- Show presses, departures, moves and rollbacks immediately. Preserve reading position, respect reduced motion and never imply confirmation.
- Use the sidebar for scanning and switching, the board for project management. Put **Blocked** first, **To review** beside **Deferred** for dragging, and **In progress** last. Keep empty headings. Update counts without moving pressed or dragged targets. After keyboard archive, focus a neighboring title unless focus moved.
- Local pins follow session identities across states, newest pin first per group. Preserve unread status, placement, native pins and board order. Prefer single-line titles. Reveal shortcuts on hover or keyboard focus, with touch access. Hover uses cached details without requests.
- Sidebar and overlay share board eligibility. Check links and archiving independently. Copy without navigating. Recheck archive targets. If archiving returns home, dismiss only that overlay.
- Slide the board over the workspace from the left. Fix its handle to the sidebar’s right edge, yielding to the mode menu. Align the return handle opposite on the board’s usable right edge. On hover or focus, expand handles within available space to explain navigation. Slide back on return or Escape. Ignore outside clicks. Freeze underlying interactions while preserving mounts and execution.
- Reuse native content, focus mode and transitions within verified capabilities. Allow one session overlay. During overlay or focus mode, block mouse and keyboard mode changes and drawer collapse. Preserve navigation, filters, order, scroll and view state.
- Keep fixed overlay margins for external controls. Leave summaries, subagent details and panes to native layout. On persistent frame failure, retain the verified session’s native page and board return until exit.
- Close overlays by outside click, close button or Escape. Escape dismisses inner popups and edits before focus mode, then the overlay. Preserve edits until save or cancellation, including during mode changes.
- Use one creation entry. After source selection, reuse native creation in the overlay. Require successful first send and confirmed identity before adding a card. Enter In progress on execution. Keep the overlay open.

## 8. Development and review constraints

- Limit coverage to reliably supported sources.
- Distinguish requirements, proposals, implementation and verification. Verify capabilities before claiming support. Never weaken invariants to match code.
- Encode enforceable rules in types, checks, tests and runtime constraints. Keep product semantics and tradeoffs here. Prompts alone cannot enforce these rules.
- Determine file layout, tables, frameworks, retry counts, timeouts, and internal algorithms through investigation and acceptance checks. When product goals conflict, present the evidence and options for the product owner to decide. Do not revise the product semantics without approval.
