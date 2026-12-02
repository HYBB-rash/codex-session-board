# Board pages and interactions

English | [中文](README.zh.md)

## Page entry and account changes

[Desktop](entry/desktop/mount.ts) mounts in Shadow DOM and opens native conversations. [Web](entry/standalone/web.ts) and [MCP](entry/standalone/mcp.ts) preview replies. All share [mount](mount.tsx), [page](BoardPage.vue) and [controller](controller.ts). All Tasks highlights the [main conversation](../../docs/subsystems/desktop-requests.md). [Card placement](../../docs/subsystems/session-board.md)

The controller coalesces same-generation reads, rejects stale results, and reports read and refresh failures together. Editing can defer same-account refreshes. Archive history and SSH availability use the accepted snapshot. [Remounting](mount.tsx) isolates dialogs and receipts across known account scopes.

One [health reading](health/banner.tsx) updates empty-column hints, the connection summary, and open details.

[Shared CSS](page.css) serves the board and sidebar. Register scoped styles in [Vue](entry/vue.mts) and [the mount](mount.tsx) for Shadow DOM.

Sort, priority and TODO share [menu markup and positioning](shared/positioned-menu.tsx). [TODO settings](todo-run-settings.ts) project labels and choices together. Each control owns writes.

New sessions and TODOs share [project lookup](connection/new/target.ts). New-session recovery reuses the original operation or request ID.

The [project panel](projects/ProjectManager.vue) shares text-field controls, discards reads after close and restores list focus.

## Edit drafts

The board and task sidebar share the [editor](edit/SessionEditor.vue). Capturing the edit before saving protects later drafts from old receipts. Rechecking refreshes state and revision while retaining notes and deferral reasons. Success clears the draft. Cancel restores the opening draft or the value retained after failure. [Draft keys](edit/drafts.ts) include host, conversation and available account scope. Reading and clearing legacy keys follow one rule. Unavailable browser storage falls back to memory. [Edit confirmation](../../docs/subsystems/board-edits.md) · [Record recovery](../../docs/subsystems/recovery.md)

The [browser regression](../../acceptance/board-interaction.test.mjs) `session placement follows confirmed data and keeps save internals off the board` covers stale receipts and edited notes. A failed save during a switch between accounts sharing host and conversation IDs still needs coverage.

## Previews, native routes and focus

[Columns](SessionColumns.vue) share counts, jumps and sorting. Only session columns accept drops. [Session cards](card.tsx) handle pointer and keyboard activation in both placements. [TODO buttons](todo-card.tsx) share markup with separate availability rules.

The [reply preview](preview/ReplyPreview.vue) ties each receipt to the opening that requested it and derives the displayed status from that receipt. Closing and reopening the same card starts another read. A late receipt cannot replace the text currently being read. The newer-reply action remains available if a later snapshot reports the older turn. The [board controller](controller.ts) manages session navigation and allows only one open request at a time. A failed request leaves the preview open for retry. When closing a preview requires focus restoration, it looks up the current visible, enabled title by card ID and falls back to the host filter. The [window host](../runtime/host.ts) owns routing and focus for a native desktop overlay.

The editor, previews and board layout use one [card ID selector](session.ts) for focus and scroll restoration. Dismissal and native navigation use different [focus rules](../../docs/subsystems/session-board.md#native-overlay-focus).

The browser cases `preview accepts an empty reply, retries failures and ignores closed requests` and `preview keeps the newer reply offer after a stale snapshot and gates session navigation` cover empty replies, retries, late receipts, stale directory snapshots and navigation confirmation. The [route test](../extensions/desktop/conversation-route.test.ts) `native navigation invalidates a reused conversation even when the router returns to it` covers leaving the target and returning. The [host mount fixture](../../acceptance/verify-host-mount.mjs) checks focus after close when the card DOM has been replaced. An account change or reconnect during that sequence still needs verification on a real desktop.
