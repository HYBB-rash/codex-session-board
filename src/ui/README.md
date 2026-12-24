# Board pages and interactions

English | [中文](README.zh.md)

## Page entry and account changes

[Desktop](entry/desktop/mount.ts) mounts in Shadow DOM and opens native conversations. [Web](entry/standalone/web.ts) and [MCP](entry/standalone/mcp.ts) preview replies. All share [mount](mount.tsx), [page](BoardPage.vue) and [controller](controller.ts). All Tasks highlights the [main conversation](../../docs/subsystems/desktop-requests.md). [Card placement](../../docs/subsystems/session-board.md)

Account changes, disconnection and history restoration [remount](mount.tsx). [Language changes](language.ts) preserve mounts. Web rechecks network changes, revoking access on snapshot 401/403. [Desktop subscriptions](../../acceptance/board-interaction-publishing.mjs) coalesce notifications. Four-second checks skip reads for twelve seconds after healthy subscribed snapshots.

The [controller](controller.ts) uses unfiltered active and archived visits. Revocation or same-ID reconnection clears editors, previews, transcripts, links, [results](archive/recent-results.ts), pending reads and notices. Draft ownership survives. Sorting copies published preferences and ignores superseded receipts.

Leave empty columns blank. [Board hints](browse/empty.tsx) share [connection status](health/banner.tsx) to distinguish failed reads from empty results. Preserve scope during directory reloads. Restore only displaced focus.

Theme variables cannot cross between board and sidebar roots. Register scoped styles in [Vue](entry/vue.mts) and [the mount](mount.tsx).

[Desktop builds](entry/desktop/vite.config.mts) exclude Vue DevTools [timers](../../acceptance/preload-reentry-fixture.cjs).

[Attention](browse/attention.ts) uses unfiltered, confirmed snapshots. Optimistic project removal cannot establish projectless status. The open [switcher](browse/project-switcher.tsx) preserves targets as pages arrive. [Scoped searches](browse/filters.ts) can reuse keywords across projects. Query history cache and archives separately.

[Dropdowns](../../scripts/check-dropdown-boundary.mjs) share presentation and focus. Searching caller-supplied [directory facts](browse/project-choices.ts) never grants eligibility. Drafts can select existing projects. Use native menus for moves. Forms and actions own confirmation and recovery.

[Target selection](connection/new/target.ts) opens native Composer. Users send there. Recovery reuses the operation or request ID. Remote connection opens Codex settings. Closing the [project panel](projects/ProjectManager.vue) discards pending reads. Returning restores list focus.

## Edit drafts

[Dictation](../extensions/desktop/sticky-dictation.ts) borrows idle recorders on [verified builds](../extensions/desktop/fedora-modules.ts), preserving Composer. Each [press](edit/board-voice.ts) binds one deferral and account grant. Never replay it or retain partials. [Cleanup](entry/desktop/assistance.ts) receives final speech only. Skipping keeps raw text. Only explicit [card stops](shared/card/StickyRecorder.tsx) save directly. Editors require confirmation.

[Deferral](edit/edits.ts) and [reasons](edit/StickyEditor.vue) save separately. Blank stickies invite later edits. Local [prompts](shared/card/sticky-prompts.ts) and [colors](shared/card/sticky-color.ts) survive refresh without session writes.

Desktop [editors](edit/SessionEditor.vue) and sticky editors await receipts. Other Web and MCP forms close on submission. Disconnect closes forms. Late receipts cannot end newer edits.

Keep [drafts](edit/drafts.ts) separate by field, account, host and session. Work also checks origin. Ordinary notes have memory fallback. [Interrupted reasons](../runtime/board/cloud-drafts.test.ts) require matching record and input versions and manual review. [Placement tests](../../acceptance/board-interaction.test.mjs) · [Confirmation](../../docs/subsystems/board-edits.md) · [Recovery](../../docs/subsystems/recovery.md)

## Previews, native routes and focus

[Columns](SessionColumns.vue) count confirmed placements and [sort independently](sorting.ts). [Titles](card.tsx) open sessions directly. [Menus](card-menu.tsx) and drags share [eligibility checks](session.ts). Native state determines where deferred sessions return.

The [reply preview](preview/ReplyPreview.vue) accepts receipts only for its current opening. A stale snapshot preserves the newer-reply option. The [controller](controller.ts) serializes navigation and keeps failed previews retryable. Focus returns to the card title or project switcher. The [window host](../runtime/host.ts) owns native overlays.

The editor, previews and board layout use one [card ID selector](session.ts) for focus and scroll restoration. Dismissal and native navigation use different [focus rules](../../docs/subsystems/session-board.md#native-overlay-focus).

[Browser cases](../../acceptance/board-interaction.test.mjs) exercise empty replies, retries and stale receipts. [Route tests](../extensions/desktop/conversation-route.test.ts) cover returning to a conversation. The [mount fixture](../../acceptance/verify-host-mount.mjs) checks focus after DOM replacement. A simultaneous account or connection change still needs verification on a real desktop.

Board and sidebar share [archive attempts](archive/controls.ts). Preserve pressed targets and explain failures. Explicit archives and menu moves pass [focus](layout.ts) to the next card’s equivalent control or title in the original column.
