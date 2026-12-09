# Codex Enhancer product principles and invariants

English | [中文](product-principles.zh.md)

This document and its Chinese translation are the project’s sole product definition. Architecture, development, and acceptance documents refer to this contract. It defines target behavior. Investigate divergences from the implementation as separate work.

## 1. Product boundaries

- Enhancer is an optional enhancement layer for official Codex Desktop. It does not replace the client or introduce a team collaboration platform or a separate task system.
- The official entry point does not load Enhancer. Only the designated enhanced entry point loads it. Do not introduce a separate server. Do not introduce an observer that outlives Enhancer merely to keep state current without authorization.
- Within an app launched through Enhancer, Codex, ChatGPT, and Enhancer are UI modes of the same app. The modes do not create separate session spaces or state systems. Switching modes or opening or closing the board must preserve session execution, identity, and management ownership.
- Prefer official sessions, official operations, and existing Enhancer capabilities. Preserve behavior outside the requested scope. Redesigns of the custom sidebar, board, session overlay, focus mode, or other independent features require confirmation.

<a id="session-ownership"></a>

## 2. Session identity and management ownership

- The managed entity is the actual session. A card is its management view. The existing standalone to-do functionality is outside the scope of this definition.
- For a session within its ownership scope, the sidebar, board, native list, archive history, and verified local and remote routes use the same identity and authoritative state. Isolate identities across sources, accounts, session spaces, and owning hosts. Titles and unverified IDs alone are insufficient for matching.
- Each session has one authoritative lifecycle record within its ownership scope. The owning host is authoritative for Codex and can operate independently. Verify whether local, SSH, and Remote Control routes reach the same authoritative record. Disable the relevant management writes on any route that cannot establish ownership.
- Chat and Work retain limited management within the current Enhancer installation, scoped to the appropriate account and workspace. Manual management state has no cross-device consistency guarantee. Do not add shared infrastructure for such consistency.
- For each supported operation, include accessible unarchived sessions that meet its requirements. Creation entry point, project, age, and previous viewing do not determine eligibility. Filters affect presentation.
- Existing sessions and sessions created through the native UI or Enhancer follow the same management rules. A session must never acquire a second state record or a duplicate card.

## 3. A single lifecycle state

A session under active management has exactly one of four lifecycle states, derived from agent execution facts and user intent. Read status and independent manual labels are separate.

| State | Meaning and criteria |
| --- | --- |
| In progress | Reliable evidence shows that the agent is executing. |
| Blocked | Reliable evidence shows that the agent cannot continue because it is waiting for approval or input, encountered a failure, or faces a similar interruption. |
| To review | The run ended normally or a user-initiated stop was confirmed. The user needs to decide what happens next. Use this conservative classification when first admitting a historical session whose records are inconclusive, without claiming that execution finished. |
| To do | The user chose to defer a session that has stopped executing and has no unresolved execution blocker. A reason is optional. |

- Do not add active lifecycle states such as "Needs classification", "Unknown", or "Done". Insufficient historical evidence, unconfirmed synchronization, and recovery concern the available evidence or eligibility for management.
- Users can affect state through permitted operations. Dragging or labeling a card cannot override confirmed execution facts. Ordinary manual operations cannot defer or archive a session while the agent is running or waiting for approval or input. They also cannot move a running session directly to To review or Blocked. Confirm that it has stopped before allowing manual disposition. A manual label, submitted approval, or submitted reply alone does not establish that a blocked session has resumed execution.
- Normal completion and a confirmed user stop lead to To review. An execution failure leads to Blocked. Confirmed resumption leads to In progress. Leave the cause unresolved if the evidence cannot distinguish it.
- Opening, viewing, or closing a session does not complete its review or change its lifecycle state automatically. An unread operation notification is independent of the session's read status.
- Automatic management is a decision mechanism. A permitted manual choice supersedes earlier events. A later, verified execution phase can drive state again. Late, duplicate, or stale events cannot override a newer valid decision. When the user reenables automatic management, immediately check the facts. Keep the state if those facts cannot be verified.

<a id="visual-projection"></a>

## 4. Visual projection and state consistency

- Show the authoritative lifecycle state through runtime visuals in the enhanced UI. The user owns the full session title. State changes never persist changes to that title or derive state from it. Legacy title synchronization is compatibility work pending cleanup. Its success is outside the product contract.
- Users may freely edit, rename, or delete native sections. Native sections cannot serve as the authoritative state source or a required dependency of state management. Remove the old native section picker from the UI launched through Enhancer. The official standalone launch keeps its own UI.
- Optimistic UI feedback is allowed. Present an admissible change immediately and retain unconfirmed intent, causality, versions, and recovery information internally. Confirmation depends on reliable acknowledgments, readback, and appropriate retries. After a definite failure and exhaustion of the retry policy, verify the current state, correct the optimistic display, and explain the failure in a lightweight toast.
- Rollback, compensation, delayed acknowledgments, and retries must preserve newer authoritative records, user operations, agent execution facts, and user title text. If a fact has already occurred and its projection fails, preserve the fact. Validate the boundaries of compensation and surface conflicts instead of silently discarding them.
- Concurrent Enhancer ledger submissions use conditional validation against the authoritative record. The first valid submission succeeds. A stale submission must reread and reconcile with the current record. A conflict requires renewed user confirmation and cannot be resolved through last-write-wins. Retries must not repeat the underlying operation. Unrelated operations should continue normally.

<a id="archive"></a>

## 5. Archiving is separate from completion

- Archiving removes a session from active management on a separate dimension. It does not add a lifecycle state, signal task success, or delete the session.
- The user initiates archiving. Agent completion never triggers automatic archiving. Enhancer checks eligibility against the latest verifiable execution facts before dispatch. Archive and restore use the actual native operation and require reliable confirmation.
- The eligibility check and native archive are separate, non-atomic steps. The native system decides the outcome of concurrent operations initiated by other native clients after the check. Enhancer is responsible for its own operations and their verifiable outcomes. It does not infer other clients’ user intent, arbitrate globally, or compensate for external operations on its own.
- Retain the session identity, its pre-archive state, and other information needed for restoration. Archive history provides one entry point for archived sessions that the available routes can safely discover.
- Opening an archived session is for viewing. Restore it to active management before continuing the conversation or operating on it. On restoration, preserve its prior valid state where possible, subject to the latest verifiable facts and any newer decisions.

<a id="connectivity-and-recovery"></a>

## 6. Capabilities, connectivity, and recovery

- Apply the same product semantics across sources. Verify capabilities per source, route, and operation. Routes without management writes may retain existing non-management uses. Discoverability is independent of normal management eligibility. Show sessions with missing prerequisites only at the level their verified capabilities support, without presenting them as fully managed.
- Isolate temporary failures to the smallest possible scope. On confirmed capability regression, suspend the affected management operations, preserve their data, and resume once verified. Other operations and hosts continue operating.
- When the owning client is offline, show only its offline status and hide all its sessions. Do not show stale cached sessions or allow offline edits or state drafts. Preserve authoritative state and history. An online indicator alone does not establish that the data is available.
- After the owning client reconnects, read the authoritative record and current facts, then reconcile unresolved operations. Restore normal display independently for each session so that one failure does not block the others.
- When the client is online and the session identity is confirmed but its state cannot be verified, keep it discoverable in a separate recovery area outside the normal state columns.
- The recovery area is separate from lifecycle states and board columns. Hide its entry point when there are no failures. When needed, let the user expand "Recovering · N". Retain the title, identity, owning client, and last confirmed state and time. Mark historical information as such and show recovery progress. Reduce the retry frequency after automatic attempts fail, allow a manual retry, and show a lightweight failure notice.
- Use a native read-only overlay only after verifying that every write entry point, including sending, state edits, and archiving, is reliably restricted. Otherwise, use a history viewer where safe, or show the session identity alone. A native read-only overlay is optional for each source. Once verification succeeds, return the session to its column automatically and lift any read-only restriction in an open native overlay.
- When restarting through Enhancer, verify native changes that occurred while it was inactive. Persisted records alone do not establish current facts. Within the running app, switching modes or collapsing the board keeps existing observation and management mechanisms running without duplicate registration or interrupting the agent.

## 7. Interaction continuity

- Enhancer mode replaces only the sidebar. On first entry, leave the board closed. On subsequent entries, the drawer defaults to collapsed. Mode changes preserve the main content and the current native session.
- The board is an overlay drawer. Its unobtrusive handle is always visible, vertically centered on the sidebar's right edge. Close it with the handle or Escape. Clicking outside leaves it open. While open, freeze interaction beneath it and preserve mounted content and agent execution.
- Reuse the existing session overlay, focus mode, and open and close animations. Keep interactions consistent and reuse native session content within each source’s verified capabilities. Only one session overlay may be open at a time. While an overlay or focus mode is open, prevent mode changes and closing the underlying drawer with either mouse or keyboard. Preserve the return path, filters, sort order, scroll position, and view state.
- A session overlay can close on an outside click, its close button, or Escape. In focus mode, Escape first exits focus and a subsequent Escape closes the overlay. Inner popups and edits handle Escape first. Preserve unsaved edits until the user saves or cancels. Mode changes must respect that decision.
- Provide one entry point for creating sessions. After source selection, reuse the native new-session experience inside the overlay. Do not create a card for an empty draft. Admit the session after the first message is sent successfully and the identity is confirmed. Use In progress when execution starts, and keep the session overlay open.

## 8. Development and review constraints

- Prioritize reliability over feature coverage. Support fewer sources when that is the scope the evidence supports.
- Distinguish product rules, technical proposals, current implementation, and verification results. Only report interface capabilities as implemented when verified. Do not weaken invariants to match the current code.
- When types, checks, tests, or runtime constraints can express a rule, favor an executable contract during implementation. This document preserves product semantics and the rationale for tradeoffs. Do not rely solely on prompts to enforce mechanically verifiable rules.
- Determine file layout, tables, frameworks, retry counts, timeouts, and internal algorithms through investigation and acceptance checks. When product goals conflict, present the evidence and options for the product owner to decide. Do not revise the product semantics without approval.
