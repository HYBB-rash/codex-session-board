# Board pages and interactions

English | [中文](README.zh.md)

## Page entry and account changes

[Desktop](entry/desktop/mount.ts) mounts in Shadow DOM and opens native conversations. [Web](entry/standalone/web.ts) and [MCP](entry/standalone/mcp.ts) preview replies. All share [mount](mount.tsx), [page](BoardPage.vue) and [controller](controller.ts). All Tasks highlights the [main conversation](../../docs/subsystems/desktop-requests.md). [Card placement](../../docs/subsystems/session-board.md)

Account changes, service loss and browser history restoration [remount](mount.tsx) the board. Web rechecks network changes and revokes access on snapshot 401/403. [Desktop subscriptions](../../acceptance/board-interaction-publishing.mjs) coalesce notifications. Four-second checks skip reads for twelve seconds after a healthy subscribed snapshot.

The [controller](controller.ts) uses unfiltered active and archived visits. Revocation or same-ID reconnection clears editors, previews, transcripts, links, [results](archive/recent-results.ts), pending reads and notices. Draft ownership survives. Sorting copies published preferences and ignores superseded receipts.

One [health reading](health/banner.tsx) updates empty-column hints, the connection summary, and open details.

[Shared CSS](page.css) serves the board and sidebar. Register scoped styles in [Vue](entry/vue.mts) and [the mount](mount.tsx) for Shadow DOM.

[Desktop builds](entry/desktop/vite.config.mts) exclude Vue DevTools [timers](../../acceptance/preload-reentry-fixture.cjs).

The [dropdown boundary](../../scripts/check-dropdown-boundary.mjs) shares presentation and focus handling. Project search uses [host and directory facts](browse/project-choices.ts) supplied by each caller, so narrowing a list cannot grant eligibility. ChatGPT Chat and ChatGPT Work identify origins only. Drafts can select an existing project. Use the native menu for project moves. The form or immediate action retains its own confirmation and recovery boundary.

For a new session, [target selection](connection/new/target.ts) asks the official client to open its composer. The user sends the first message there. Recovery reuses the original operation or request ID. The remote connection button only opens Codex settings. The [project panel](projects/ProjectManager.vue) discards reads after close and restores list focus.

## Edit drafts

Board and sidebar share the [editor](edit/SessionEditor.vue). Desktop awaits confirmation, allowing recheck, retry or cancellation after rejection. Disconnect closes the form. Late receipts cannot end newer edits. Web and MCP close on submission and recover rejected drafts. [Notes](edit/drafts.ts) bind account, host and session with memory fallback. Chat and Work drafts also bind origin. Reloaded choices require matching record and input versions and manual review. [Interrupted saves](../runtime/board/cloud-drafts.test.ts) · [Confirmation](../../docs/subsystems/board-edits.md) · [Recovery](../../docs/subsystems/recovery.md)

The [browser regression](../../acceptance/board-interaction.test.mjs) `session placement updates immediately and reconciles without internal status feedback` covers optimistic placement, lost confirmations, stale receipts and draft recovery.

## Previews, native routes and focus

[Columns](SessionColumns.vue) count real sessions in the four lifecycle states. Both placed and unplaced [session cards](card.tsx) support keyboard activation via the title. Desktop [priority controls](priority.tsx) require a record key matching the session. Optimistic edits and receipts belong to the current visit on its host. Web and MCP display priorities read-only.

The [reply preview](preview/ReplyPreview.vue) accepts receipts only for its current opening. A stale snapshot preserves the newer-reply option. The [controller](controller.ts) serializes navigation and keeps failed previews retryable. Focus returns to the card title or host picker. The [window host](../runtime/host.ts) owns native overlays.

The editor, previews and board layout use one [card ID selector](session.ts) for focus and scroll restoration. Dismissal and native navigation use different [focus rules](../../docs/subsystems/session-board.md#native-overlay-focus).

[Browser cases](../../acceptance/board-interaction.test.mjs) exercise empty replies, retries and stale receipts. [Route tests](../extensions/desktop/conversation-route.test.ts) cover returning to a conversation. The [mount fixture](../../acceptance/verify-host-mount.mjs) checks focus after DOM replacement. A simultaneous account or connection change still needs verification on a real desktop.

[Archive controls](archive/controls.ts) share attempts across cards, sidebar and verified recovery targets. Preserve the pressed target through refresh. Explain blocked clicks and pending results. Hide or explain unavailable controls.
