# Codex Enhancer product principles and invariants

English | [中文](product-principles.zh.md)

This bilingual contract defines all target behavior. Investigate deviations separately.

## 1. Product boundaries

**Give users their attention back. Delegated work runs quietly. An extra alert costs less than missing a decision, approval, question, failure or result requiring review.**

Make running work unobtrusive, recognizable and inspectable on demand. Show titles alone. Only confirmed native execution permits a slow, steadily rotating light gray ring, static under reduced motion.

Only the board’s **In progress** column defaults to five cards plus stacked edges. Show total and remaining counts. Search reveals every match. Reviews and blockers surface without expansion.

Deferred cards keep context and colored stickies, even blank. Reasons are optional. Skippable dictation cleanup preserves intent. Review and unblock sequentially using verified native details. Preserve reading positions and targets.

Start at **All sessions**. Remember deliberate project visits per window and account. **Daily sessions** spans confirmed projectless work across hosts and sources. Quietly show verified nonzero review and blocker counts outside the selected project or Daily sessions, regardless of filters.

- Codex and ChatGPT Work have separate environments.
- Enhancer adds optional cross-source management to official Codex Desktop. Team platforms and standalone tasks are excluded.
- Only enhanced launches load Enhancer. Preserve native entry and connections. No extra servers or post-exit observers.
- The client owns execution. Modes only affect presentation. Preserve execution, identity and ownership across mode and board changes.
- Match each source client’s eligibility, semantics, confirmations and side effects. Preserve safeguards. Add no business restrictions or management-state gates. When uncertain, reuse the official action or direct users to its native controls.
- Reuse official sessions and features. Preserve unrelated behavior. Redesigns require approval.

<a id="session-ownership"></a>

## 2. Session identity and management ownership

- Cards represent real sessions. Related sessions retain distinct identities, facts and lifecycles. Retired to-dos allow only [preservation, verification and recovery](../scripts/session-retirement.md).
- Verify source and ownership against official records. Entry and mode cannot establish identity. Identity is independent of environment and permissions.
- Share authoritative identity and state across sidebar, board, native lists, archives and verified routes. Separate sources, accounts, spaces and hosts. Titles and unverified IDs never suffice.
- Owning hosts store Codex decisions. Local management works independently. Verify ownership before sharing or writing decisions across local, SSH and Remote Control routes.
- Work persists one directory and management record per installation, user, account, workspace, origin and canonical session. Official clients supply execution facts. No cross-device consistency guarantee or infrastructure for manual decisions.
- Within authorized, verified scope, include all eligible accessible unarchived sessions regardless of origin, project, age or prior viewing. Filters only affect display.
- Discover all in-scope Codex sessions. Manage eligible sessions automatically, including preinstallation history. Prefer native capabilities. Require no range selection, opening or sending. Treat existing, native and Enhancer-created sessions alike without duplicate cards or state.

<a id="3-a-single-lifecycle-state"></a>

## 3. Session management and execution facts

Separate management from execution. Capabilities and placement cannot establish actual turns, phases or completion.

Classify each Codex session once per surface using current native main-thread facts. Never let running work or old deferrals hide required attention. Notifications prompt verification. Recheck on opening without depending on it. Avoid guesses, extra states and repeated alerts.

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
- Retain identity, prior state and restoration data. Unify safely discoverable in-scope archives.
- Archived sessions allow viewing only. Restore before continuing or managing them. Preserve prior valid state where current evidence and newer decisions permit.

<a id="connectivity-and-recovery"></a>

## 6. Capabilities, connectivity, and recovery

Local Codex management stays enabled by default despite individual independent runtimes. Apply identical local and remote standards for current turns, execution, pending approvals, input, failures, interruptions and completion.

Remote Codex management defaults off. Ask once on explicit opt-in. Remember consent. Skip first-launch prompts. After upgrade, prompt existing users once upon encountering a connected remote. Preserve data regardless of consent.

Verify coverage per device. Prefer official shared execution, including headless CLI without remote Enhancer. Connectivity, history and service availability cannot prove coverage. Refuse remote management when necessary changes are declined, fail or are incompatible, or coverage remains unverified. Preserve native functionality.

Explain post-exit execution, account and workspace switching effects, and reversal. Obtain separate per-device consent before local or remote execution changes. Limit changes to authorized enhanced launches. Preserve original configuration. Never silently install services, restart or interrupt work. Disable management immediately, retain data and remove launch changes on next normal startup.

- Work may run remotely or read, write and execute within authorized local directories. Source and mode establish neither environment nor rights.
- Scope reads, writes, execution and observation independently. Sessions and Enhancer inherit no permissions automatically.
- Verify current authority and capability per owner, session, source, route, action and resource. Uncertainty proves neither absence nor loss.
- Discovery alone cannot authorize management. Preserve verified non-management uses. Present sessions only within proven capabilities.
- Isolate transient faults and automatically recheck. Suspend affected actions on degradation. Confirmed loss of essential capability suspends that device’s management. Explain in device settings, retain data and automatically resume after verification. Reuse valid consent unless changes require new approval.
- Offline, show status alone. Hide sessions, prohibit edits and drafts, preserve records and history.
- Reconcile authoritative records, current facts and pending operations on reconnect. Restore sessions independently.
- Online, preserve safe in-scope visibility and native actions including eligible archives despite unknown execution. Unverified targets or access block writes.
- Prioritize running and waiting sessions. Preserve decisions, notes and pending receipts. Back off retries. Omit recovery panels, extra states and technical progress. Explain action failures in place.
- If verified history lacks facts after compatibility checks, stop repeated reads and alerts. Recheck on relevant events, catalog or execution changes, opening, continuation, refresh, permission changes or restart. Never infer termination or borrow child input.
- Optional native read-only overlays require verified restrictions on all writes, including sends, edits and archive. Otherwise show safe history or identity alone. Successful verification automatically restores placement and lifts restrictions in place.
- Recheck native changes after restart. Persistence alone cannot prove current facts. Mode changes and drawer toggles preserve observation and management without duplicate registration or interrupting agents.

## 7. Interaction continuity

- Ship Simplified Chinese (zh-CN) and English (en-US) offline. Remember Follow client (default), 简体中文 or English. Follow verified client language, then system language, then English. Verify native compatibility independently.
- Update Enhancer presentation instantly without restart or reload. Preserve sessions, execution, identities, data, eligibility, drafts, filters, scroll, disclosures, focus, overlays, user content, model output and official language.

- Enhanced launches default to Enhancer after mode control verification. Preserve window choices across remounts. Enter with drawer closed and native content unchanged.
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
- Enforce rules through types, checks, tests and runtime constraints. Keep semantics and tradeoffs here. Prompts alone cannot enforce rules.
- Investigate and verify implementation choices. Present conflicts, evidence and options to the product owner for approval before product changes.
