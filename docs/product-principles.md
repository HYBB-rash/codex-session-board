# Codex Enhancer product principles and invariants

English | [中文](product-principles.zh.md)

Purpose: This document serves as a long-term product contract for Codex analysis, design, development, and review. It records product intent that cannot be inferred from the current code alone. It describes target behavior. When the implementation differs, investigate the cause before considering a change to the product definition. The current implementation alone does not justify such a change.

## 1. Product boundaries

- Enhancer is an optional enhancement layer for official Codex Desktop. It does not replace the client or introduce a team collaboration platform or a separate task system.
- Keep the official launch entry point independent. Only the designated Enhancer entry point loads the enhancements and their management mechanisms. Do not introduce a service that stays running after Enhancer exits merely to keep state current without authorization.
- Within an app launched through Enhancer, Codex, ChatGPT, and Enhancer are UI modes of the same app. The modes do not create separate session spaces or state systems. Switching modes or opening or closing the board must preserve session execution, identity, and management ownership.
- Prefer official sessions, official operations, and existing Enhancer capabilities. Preserve behavior outside the requested scope. Redesigns of the custom sidebar, board, session overlay, focus mode, or other independent features require confirmation.

## 2. Session identity and management ownership

- The managed entity is the actual session. A card is its management view. The existing standalone to-do functionality is outside the scope of this definition.
- The same session must have the same identity and authoritative state across the sidebar, board, native list, archive history, and local and remote access. Isolate identities across sources, accounts, session spaces, and owning hosts. Titles and unverified IDs alone are insufficient for matching.
- Each session has exactly one authoritative state record. The owning host maintains the record for a local Codex session and can operate independently. Remote devices read and submit changes to that host. Chat and Work require equally reliable shared records under their respective accounts and conversations. Their storage mechanisms still require validation.
- For every source that meets the capability requirements, manage all accessible unarchived sessions regardless of creation entry point, project, age, or whether they have been opened in the current run. Filters such as project only affect presentation.
- Existing sessions and sessions created through the native UI or Enhancer follow the same management rules. A session must never acquire a second state record or a duplicate card.

## 3. A single lifecycle state

A session has one lifecycle state while under active management. Read status and independent manual task labels are separate from the lifecycle.

| State | Meaning and criteria |
| --- | --- |
| In progress | Reliable evidence shows that the agent is executing. |
| Blocked | Reliable evidence shows that the agent cannot continue because it is waiting for approval or input, encountered a failure, or faces a similar interruption. |
| To review | The run ended normally or a user-initiated stop was confirmed. The user needs to decide what happens next. Use this conservative classification when first admitting a historical session whose records are inconclusive, without claiming that execution finished. |
| To do | The user chose to defer a session that has stopped executing and has no unresolved execution blocker. A reason is optional. |

- Do not add active lifecycle states such as "Needs classification", "Unknown", or "Done". Insufficient historical evidence, unconfirmed synchronization, and recovery concern the available evidence or eligibility for management.
- Users can affect state through permitted operations. Dragging or labeling a card cannot override confirmed execution facts. A running session cannot move directly to To do, To review, or Blocked by manual action. Confirm that it has stopped before allowing manual disposition. A manual label, submitted approval, or submitted reply alone does not establish that a blocked session has resumed execution.
- Distinguish normal completion, a user-initiated stop, and an unexpected interruption. A confirmed user stop leads to To review, a failure leads to Blocked, and a confirmed resumption leads to In progress. Leave the cause unresolved if the evidence cannot distinguish it.
- Opening, viewing, or closing a session does not complete its review or change its lifecycle state automatically. An unread operation notification is independent of the session's read status.
- Automatic management is a decision mechanism. A permitted manual choice supersedes earlier events. A later, verified execution phase can drive state again. Late, duplicate, or stale events cannot override a newer valid decision. When the user reenables automatic management, immediately check the facts. Keep the state if those facts cannot be verified.

## 4. Native UI and state consistency

- The native UI should represent the same lifecycle state that Enhancer manages. Evaluate title prefixes first and enable them only if they work reliably. If reliable synchronization cannot be established, leave the capability unsupported.
- Users may freely edit, rename, or delete native sections. Native sections cannot serve as the authoritative state source or a required dependency of state management. Remove the old native section picker from the UI launched through Enhancer. The official standalone launch keeps its own UI.
- The title prefix reflects the authoritative state. Show it in the native UI. The Enhancer board and custom sidebar show the title body and use their existing state indicators. User edits to a title cannot establish the session's state.
- Enhancer maintains prefixes it explicitly owns. The user owns the title body. Edits, repairs, concurrent updates, and recovery must preserve user text and valid text that resembles a prefix. Checking before writing and reading back afterward are required verification steps, but do not by themselves make a write concurrency-safe. Do not force a title overwrite without reliable safeguards.
- Optimistic UI feedback is allowed. Present an admissible change immediately and retain unconfirmed intent, causality, versions, and recovery information internally. Confirmation depends on reliable acknowledgments, readback, and appropriate retries. After a definite failure and exhaustion of the retry policy, verify the current state, correct the optimistic display, and explain the failure in a lightweight toast.
- Rollback, compensation, delayed acknowledgments, and retries must preserve newer authoritative records, user operations, agent execution facts, and user title text. If a fact has already occurred and its projection fails, preserve the fact. Validate the boundaries of compensation and surface conflicts instead of silently discarding them.
- Concurrent submissions use conditional validation against the authoritative record. The first valid submission succeeds. A stale submission must reread and reconcile with the current record. A conflict requires renewed user confirmation and cannot be resolved through last-write-wins. Retries must not repeat the underlying operation. Unrelated operations should continue normally.

## 5. Archiving is separate from completion

- Archiving removes a session from active management on a separate dimension. It does not add a fifth lifecycle state or delete the session.
- The user initiates archiving. Agent completion must never archive a session automatically. Archive and restore require the actual native operation and reliable confirmation. Guard against submissions based on stale session state or versions.
- Retain the session identity, its pre-archive state, and other information needed for restoration. Archive history provides a single entry point for accessible archived sessions from eligible sources.
- Opening an archived session is for viewing. Restore it to active management before continuing the conversation or operating on it. On restoration, preserve its prior valid state where possible, subject to the latest verifiable facts and any newer decisions.

## 6. Capability requirements, connectivity, and recovery

- Codex, Chat, and Work share the same semantics and can use different implementations. Qualify each source independently. Verify identity, discovery, lifecycle detection, authoritative state, native projection, concurrency, and archive and restore. Sources that fall short stay out of the normal board, including as read-only sources.
- Source eligibility is distinct from temporary per-session recovery. Contain temporary failures in eligible sources to the smallest possible scope. When an interface or capability is confirmed to have regressed, suspend normal management for the affected scope, preserve its data, and resume when the capability is verified again. Other sources and hosts continue operating.
- When the owning client is offline, show only its offline status and hide all its sessions. Do not show stale cached sessions or allow offline edits or state drafts. Preserve authoritative state and history. An online indicator alone does not establish that the data is available.
- After the owning client reconnects, read the authoritative record and current facts, then check unfinished synchronization work. Restore normal display independently for each session so that one failure does not block the others.
- A session with confirmed authoritative state and a temporary title synchronization failure may appear normally while retries run in the background. If the client is online and the session identity is confirmed but its state cannot be verified, keep it discoverable in a separate recovery area outside the normal state columns.
- The recovery area is separate from lifecycle states and board columns. Hide its entry point when there are no failures. When needed, let the user expand "Recovering · N". Retain the title, identity, owning client, and last confirmed state and time. Mark historical information as such and show recovery progress. Reduce the retry frequency after automatic attempts fail, allow a manual retry, and show a lightweight failure notice.
- Allow read-only history access from the recovery area in a native session overlay only if writes can be reliably disabled. Prevent sending, state changes, archiving, and other management or conversation actions. Once verification succeeds, return the session to its column automatically and lift read-only restrictions in any open overlay. If the restriction cannot be enforced reliably, leave read-only access unsupported.
- When restarting through Enhancer, verify native changes that occurred while it was inactive. Persisted records alone do not establish current facts. Within the running app, switching modes or collapsing the board keeps existing observation and management mechanisms running without duplicate registration or interrupting the agent.

## 7. Interaction continuity

- Enhancer mode replaces only the sidebar. On first entry, leave the board closed. On subsequent entries, the drawer defaults to collapsed. Mode changes preserve the main content and the current native session.
- The board is an overlay drawer. Its unobtrusive handle is always visible, vertically centered on the sidebar's right edge. Close it with the handle or Escape. Clicking outside leaves it open. While open, freeze interaction beneath it and preserve mounted content and agent execution.
- Reuse the existing session overlay, focus mode, and open and close animations. Keep interactions consistent across the three sources and reuse the corresponding native session content. Only one session overlay may be open at a time. While an overlay or focus mode is open, prevent mode changes and closing the underlying drawer with either mouse or keyboard. Preserve the return path, filters, sort order, scroll position, and view state.
- A session overlay can close on an outside click, its close button, or Escape. In focus mode, Escape first exits focus and a subsequent Escape closes the overlay. Inner popups and edits handle Escape first. Preserve unsaved edits until the user saves or cancels. Mode changes must respect that decision.
- Provide one entry point for creating sessions. After source selection, reuse the native new-session experience inside the overlay. Do not create a card for an empty draft. Admit the session after the first message is sent successfully and the identity is confirmed. Use In progress when execution starts, and keep the session overlay open.

## 8. Development and review constraints

- Prioritize reliability over feature coverage. Support fewer sources when that is the scope the evidence supports.
- Distinguish product rules, technical proposals, current implementation, and verification results. Only report interface capabilities as implemented when verified. Do not weaken invariants to match the current code.
- When types, checks, tests, or runtime constraints can express a rule, favor an executable contract during implementation. This document preserves product semantics and the rationale for tradeoffs. Do not rely solely on prompts to enforce mechanically verifiable rules.
- Determine file layout, tables, frameworks, retry counts, timeouts, and internal algorithms through investigation and acceptance checks. When product goals conflict, present the evidence and options for the product owner to decide. Do not revise the product semantics without approval.
