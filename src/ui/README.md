# Board pages and interactions

English | [中文](README.zh.md)

## Page entry and account changes

[Desktop](entry/desktop/mount.ts) mounts in Shadow DOM and opens native conversations. [Web](entry/standalone/web.ts) and [MCP](entry/standalone/mcp.ts) preview replies. All share [mount](mount.tsx), [page](BoardPage.vue) and [controller](controller.ts). All Tasks highlights the [main conversation](../../docs/subsystems/desktop-requests.md). [Card placement](../../docs/subsystems/session-board.md)

Account changes, service loss and browser history restoration [remount](mount.tsx) the board. Web rechecks network changes and revokes access on snapshot 401/403. [Desktop subscriptions](../../acceptance/board-interaction-publishing.mjs) coalesce notifications. Four-second checks skip reads for twelve seconds after a healthy subscribed snapshot.

The [controller](controller.ts) uses unfiltered active and archived visits. Revocation or same-ID reconnection clears editors, previews, transcripts, links, [results](archive/recent-results.ts), pending reads and notices. Draft ownership survives. Sorting copies published preferences and ignores superseded receipts.

Leave empty columns blank. One [health reading](health/banner.tsx) drives error hints, summary and open details.

Theme variables cannot cross between board and sidebar roots. Register scoped styles in [Vue](entry/vue.mts) and [the mount](mount.tsx).

[Desktop builds](entry/desktop/vite.config.mts) exclude Vue DevTools [timers](../../acceptance/preload-reentry-fixture.cjs).

[Attention](browse/attention.ts) uses unfiltered, confirmed snapshots. Optimistic project removal cannot establish projectless status. The open [switcher](browse/project-switcher.tsx) preserves targets as pages arrive. [Scoped searches](browse/filters.ts) can reuse keywords across projects. Query history cache and archives separately.

The [dropdown boundary](../../scripts/check-dropdown-boundary.mjs) shares presentation and focus handling. Searching [host and directory facts](browse/project-choices.ts) supplied by callers never grants eligibility. Drafts can select an existing project. Use the native menu for project moves. The form or immediate action retains its own confirmation and recovery boundary.

[Target selection](connection/new/target.ts) opens native Composer. Users send there. Recovery reuses the operation or request ID. Remote connection opens Codex settings. Closing the [project panel](projects/ProjectManager.vue) discards pending reads. Returning restores list focus.

## Edit drafts

[Dictation](../extensions/desktop/sticky-dictation.ts) borrows an idle recorder on [verified builds](../extensions/desktop/fedora-modules.ts), leaving Composer untouched. Each [press](edit/board-voice.ts) binds one deferral and account grant. Never replay it or retain partials. Only explicit [card stops](shared/card/StickyRecorder.tsx) save final speech. Editors require confirmation.

[Deferral](edit/edits.ts) and [reasons](edit/StickyEditor.vue) save separately. Local [prompts](shared/card/sticky-prompts.ts) and [colors](shared/card/sticky-color.ts) survive refresh without session writes.

Desktop [editors](edit/SessionEditor.vue) and sticky editors await receipts. Other Web and MCP forms close on submission. Disconnect closes forms. Late receipts cannot end newer edits.

Keep [drafts](edit/drafts.ts) separate by field, account, host and session. Work also checks origin. Ordinary notes have memory fallback. [Interrupted reasons](../runtime/board/cloud-drafts.test.ts) require matching record and input versions and manual review. [Placement tests](../../acceptance/board-interaction.test.mjs) · [Confirmation](../../docs/subsystems/board-edits.md) · [Recovery](../../docs/subsystems/recovery.md)

## Previews, native routes and focus

[Columns](SessionColumns.vue) count confirmed placements. A [title](card.tsx) can still open independently. Both [drag targets](session.ts) recheck eligibility and return deferred sessions to their native placement. Columns [sort by time](sorting.ts) independently.

The [reply preview](preview/ReplyPreview.vue) accepts receipts only for its current opening. A stale snapshot preserves the newer-reply option. The [controller](controller.ts) serializes navigation and keeps failed previews retryable. Focus returns to the card title or project switcher. The [window host](../runtime/host.ts) owns native overlays.

The editor, previews and board layout use one [card ID selector](session.ts) for focus and scroll restoration. Dismissal and native navigation use different [focus rules](../../docs/subsystems/session-board.md#native-overlay-focus).

[Browser cases](../../acceptance/board-interaction.test.mjs) exercise empty replies, retries and stale receipts. [Route tests](../extensions/desktop/conversation-route.test.ts) cover returning to a conversation. The [mount fixture](../../acceptance/verify-host-mount.mjs) checks focus after DOM replacement. A simultaneous account or connection change still needs verification on a real desktop.

[Archive controls](archive/controls.ts) share attempts across board and sidebar. Preserve pressed targets through refresh and explain failures. Only explicit archival advances [focus](layout.ts) to the next card’s archive button when enabled, otherwise its title.
