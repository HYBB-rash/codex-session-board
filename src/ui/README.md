# Board pages and interactions

English | [中文](README.zh.md)

## Page entry and account changes

The [desktop entry](entry/desktop/mount.ts) mounts the board in the window's Shadow DOM and opens native conversations. The [web page](entry/standalone/web.ts) and [MCP page](entry/standalone/mcp.ts) open reply previews from cards. All share the [mount](mount.tsx), [page](BoardPage.vue), and [controller](controller.ts). The [desktop task sidebar](entry/desktop/TaskSidebar.vue) subscribes separately. The [board contract](../../docs/subsystems/session-board.md) covers card actions and placement.

A read can outlive an edit, refresh or page unmount. The controller rejects old snapshots by generation and shares one Promise between concurrent reads of the same generation. Same-account refreshes can wait during editing. When both snapshots carry account scopes and those scopes differ, the [mount entry](mount.tsx) recreates the page for the new account so old dialogs and receipts cannot act on it.

One [health reading](health/banner.tsx) updates empty-column hints, the connection summary, and open details.

The [shared picker](connection/new/target.ts) chooses new-session and TODO locations. New-session recovery reuses the original operation or request ID.

The [project panel](projects/ProjectManager.vue) restores focus when returning from menus and forms.

## Edit drafts

The [editor](edit/SessionEditor.vue) captures the edit before saving. A late success cannot clear the next edit's draft. Rereading the card can update its state and revision while retaining an edited note and deferral reason. A successful save clears the note draft. Cancel restores the last retained value. Initially this is the draft at open. After a failed save `retainFailedNote` can make the edited note the new retained value. Only the note enters [draft storage](edit/drafts.ts), keyed by host, conversation and account scope when available. An in-memory copy keeps input accessible when browser storage is unavailable. See [edit confirmation](../../docs/subsystems/board-edits.md) and [record recovery](../../docs/subsystems/recovery.md) for the service rules.

The [browser regression](../../acceptance/board-interaction.test.mjs) `session placement follows confirmed data and keeps save internals off the board` covers a stale save receipt and the edited note. It does not exercise a failed save coinciding with a switch between accounts that share the same host and conversation IDs.

## Previews, native routes and focus

The [reply preview](preview/ReplyPreview.vue) ties each receipt to the opening that requested it and derives the displayed status from that receipt. Closing and reopening the same card starts another read. A late receipt cannot replace the text currently being read. The newer-reply action remains available if a later snapshot reports the older turn. The [board controller](controller.ts) manages session navigation and allows only one open request at a time. A failed request leaves the preview open for retry. When closing a preview requires focus restoration, it looks up the current visible, enabled title by card ID and falls back to the host filter. The [window host](../runtime/host.ts) owns routing and focus for a native desktop overlay.

Dismissal and native navigation use different [focus restoration rules](../../docs/subsystems/session-board.md#native-overlay-focus) for the desktop overlay.

The browser cases `preview accepts an empty reply, retries failures and ignores closed requests` and `preview keeps the newer reply offer after a stale snapshot and gates session navigation` cover empty replies, retries, late receipts, stale directory snapshots and navigation confirmation. The [route test](../extensions/desktop/conversation-route.test.ts) `native navigation invalidates a reused conversation even when the router returns to it` covers leaving the target and returning. The [host mount fixture](../../acceptance/verify-host-mount.mjs) checks focus after close when the card DOM has been replaced. An account change or reconnect during that sequence still needs verification on a real desktop.
