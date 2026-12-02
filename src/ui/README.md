# Board pages and interactions

English | [中文](README.zh.md)

## Page entry and account changes

The [desktop board](entry/desktop/mount.ts) mounts in Shadow DOM and opens native conversations. [Web](entry/standalone/web.ts) and [MCP](entry/standalone/mcp.ts) open reply previews. All share the [mount](mount.tsx), [page](BoardPage.vue) and [controller](controller.ts). The [task sidebar](entry/desktop/TaskSidebar.vue) subscribes separately. [Card actions and placement](../../docs/subsystems/session-board.md)

The controller rejects stale reads by generation and shares one Promise per generation. Same-account refreshes can wait during editing. Archive history and SSH availability read the accepted snapshot. When both snapshots carry different account scopes, the [mount entry](mount.tsx) recreates the page so old dialogs and receipts cannot act on the new account.

One [health reading](health/banner.tsx) updates empty-column hints, the connection summary, and open details.

The [shared stylesheet](page.css) defines spacing, separators, list resets, line wrapping, visibility and interaction outlines across the board, dialogs and task sidebar.

New sessions and TODOs share [project lookup](connection/new/target.ts). New-session recovery reuses the original operation or request ID.

The [project panel](projects/ProjectManager.vue) discards reads after close and restores focus when returning to the list.

## Edit drafts

The [editor](edit/SessionEditor.vue) builds save requests for the board and task sidebar. Capturing the edit before saving protects later drafts from old receipts. Rechecking updates the state and revision while retaining edited notes and deferral reasons. Success clears the note draft. Cancel restores the draft from open or the value retained by `retainFailedNote` after a failed save. [Draft storage](edit/drafts.ts) keys notes by host, conversation and account scope when available. The in-memory copy works when browser storage is unavailable. [Edit confirmation](../../docs/subsystems/board-edits.md) · [Record recovery](../../docs/subsystems/recovery.md)

The [browser regression](../../acceptance/board-interaction.test.mjs) `session placement follows confirmed data and keeps save internals off the board` covers stale receipts and edited notes. A failed save during a switch between accounts sharing host and conversation IDs still needs coverage.

## Previews, native routes and focus

[Session columns](SessionColumns.vue) route clicks on session cards. Titles remain keyboard entry points, and nested controls retain their actions.

The [reply preview](preview/ReplyPreview.vue) ties each receipt to the opening that requested it and derives the displayed status from that receipt. Closing and reopening the same card starts another read. A late receipt cannot replace the text currently being read. The newer-reply action remains available if a later snapshot reports the older turn. The [board controller](controller.ts) manages session navigation and allows only one open request at a time. A failed request leaves the preview open for retry. When closing a preview requires focus restoration, it looks up the current visible, enabled title by card ID and falls back to the host filter. The [window host](../runtime/host.ts) owns routing and focus for a native desktop overlay.

The editor, previews and board layout use one [card ID selector](session.ts) for focus and scroll restoration. Dismissal and native navigation use different [focus rules](../../docs/subsystems/session-board.md#native-overlay-focus).

The browser cases `preview accepts an empty reply, retries failures and ignores closed requests` and `preview keeps the newer reply offer after a stale snapshot and gates session navigation` cover empty replies, retries, late receipts, stale directory snapshots and navigation confirmation. The [route test](../extensions/desktop/conversation-route.test.ts) `native navigation invalidates a reused conversation even when the router returns to it` covers leaving the target and returning. The [host mount fixture](../../acceptance/verify-host-mount.mjs) checks focus after close when the card DOM has been replaced. An account change or reconnect during that sequence still needs verification on a real desktop.
