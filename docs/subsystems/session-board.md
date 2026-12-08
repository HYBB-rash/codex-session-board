# Session board boundaries

English | [中文](session-board.zh.md)

The [navigation and layout contract](navigation.md) defines native mounts, route ownership, and overlay resources for the board.

## Desktop ownership

The current Codex window owns login, host connections, projects, threads, and native sidebar sections. Sessions, TODO handoffs, and legacy imports [encode card IDs](../../src/extensions/desktop/identity.ts) from the host and thread ID. The [desktop adapter](../../src/extensions/desktop/connection.ts) decodes the same IDs and distinguishes a logical section from its host replica. The [placement rules](../../src/extensions/placement.ts) project native section membership into board columns.

The board's **Codex remote connections** button opens the current window's native connection settings. [Connection entry point](../../src/ui/controller.ts)

SSH and paired Remote Control hosts use the same session discovery, navigation, editing, archive, and restore paths. In host-task mode, edits become available after the current connection confirms the remote task journal. If that read fails, the board can still display and open confirmed sessions and shows the journal error in connection details. With project management enabled, a verified Remote Control alias for an SSH owner can continue to open sessions after SSH disconnects. Edits to those cards resume when the owning SSH route is confirmed again.

## Cloud session pilot

In the desktop board, open **Details** and toggle **Manage Chat and Work on this workspace's board**. The feature defaults to off. The official window and the isolated copy use the same [workspace checks and write journal](../../src/runtime/board/cloud-host.ts). The desktop verifies the current App workspace when saving and stores the explicit choice per workspace in that launcher's board data. The previous `cloudSessionScopes` list in `session-board/config.json` applies until the user makes a choice. Disabling the feature hides cloud cards and stops new board requests for that workspace. Saved board records and operations already applied in the App are retained.

The desktop board first displays the local and remote sessions that are ready, then adds the first page of active cloud cards returned by the App. These cloud cards support opening, board record edits, rename, and archive. The App checks the individual conversation before dispatching a change, and the board keeps operation receipts received during the background catalogue read when it merges the results. The board and the enhanced task sidebar share the background read per window. Manual refresh waits for the catalogue check. The [native App bridge](../../src/extensions/desktop/cloud.ts) reads two rounds of active, archived, and visible project sessions and merges by ID. It attempts exact reads for differences, keeps confirmed data for the same identity, and reports read gaps. Standalone web, CLI, MCP, and the native task sidebar keep their existing entry points.

Cloud cards are keyed by workspace and session ID and appear with local and SSH sessions in the overview, with source tags and filters. Historical sessions start unplaced on discovery and can receive a note there. Dragging a card keeps its note. The [desktop record channel](../../src/runtime/board/storage.ts) stores cloud notes and placement. Users can save a title in the session editor, archive from a card, and restore from archive history. Restore keeps the saved note and any original column that is still available. Cloud cards open the same native overlay as local cards. The [route watcher](../../src/extensions/desktop/conversation-route.ts) uses the conversation ID and its project route. Closing the overlay returns to the board.

For active sessions across all hosts, the Project filter offers the cloud default workspace and the projects confirmed by the App catalogue. The source filter narrows that selection. Choosing Chat in the new-session picker carries over an explicitly selected cloud project. Codex remains the default session type.

When cloud sessions are enabled for the workspace, **New session** can open Chat or Work in the default workspace while history loads. Projects appear in an open Chat picker as the App confirms them, keeping the current selection. The [native composer bridge](../../src/extensions/desktop/cloud-composer.ts) opens an empty draft and leaves the first send to the user. With the full-width board open, the [route watcher](../../src/extensions/desktop/conversation-route.ts) follows that draft to its temporary conversation route and to the conversation ID assigned by the App. When the board receives the assigned ID, it reads that conversation immediately and keeps the confirmed card when it merges history already in flight. Dismissing the composer keeps the observation until the ID arrives, the board closes, or the next draft starts.

While the board or the task sidebar's status view is open, the [cloud observer](../../src/runtime/board/cloud-observation.ts) reads recently changed sessions through the App and verifies their current conversation branches by ID. It starts with the first active page and keeps confirmed card updates when merging the background catalogue. Older and archived pages join observation after the catalogue read. Running turns move to In progress, completed visible answers to Review, and verified interruptions or failures to Blocked. A visible assistant message on the current turn with the App's `server_error` interruption marker uses the same failure reason as a local Codex turn. The board determines the outcome of a turn from visible assistant results. Repeated phases and results older than a manual selection retain the selected column. New phases can advance it when their timestamps support the transition. On reopening, the observer prioritizes sessions last seen unfinished. Each cycle reads up to three details and pauses for one minute after an App rate limit.

The observer also walks archived and older active history one page at a time. If the App lists a conversation in a different archive state, the observer reads the same ID and moves the card after confirmation. The saved note and column survive an external archive and restore. Older changes may take a pass through the relevant pages to appear.

The [desktop write journal](../../src/runtime/board/cloud-write-journal.ts) records operations before invoking the App and limits concurrency by workspace and session. Pending receipts survive a restart. The [native write bridge](../../src/extensions/desktop/cloud.ts) passes the workspace identity and a check for the current board to the App dispatcher. An explicit rejection settles the operation. The observer includes unsettled session IDs in its detail reads even if history has yet to change. A matching result clears the receipt. Automatic and manual checks use reads only.

## Local state and public operations

See [board records and recovery](recovery.md) for commit ownership by storage mode and lost archive or restore replies.

The board stores its own annotations and column sorting preferences through the [runtime storage adapter](../../src/runtime/board/storage.ts). The [archive ledger](../../src/extensions/archive.ts) tracks individual archive and restore operations and continues checking previously submitted sessions in older batches on their respective hosts. Thread mutations go through the desktop connection. HTTP and MCP share operation definitions and parameter validation. The CLI reaches the runtime through the same local HTTP service, which serves cached reads when needed. [Operation definitions](../../src/compat/operation-registry.ts) · [Parameter validation](../../src/compat/operations.ts) · [Local service](../../src/compat/server.ts)

See the [compatibility service](../../src/compat/README.md) for the public operation inventory, request authorization and offline access.

Task, TODO, and priority journals share [host file naming, readback, and publication](../../src/extensions/task-store.ts). Each journal validates revisions and write receipts according to its own rules.

<a id="column-sort"></a>

## Column sorting

Session columns default to creation time, newest first. The owning host supplies `Thread.createdAt` in Unix seconds. Opening a session can update the directory's `Thread.updatedAt` without changing its creation order. Each account and column shares one preference across project and host filters. Existing `updated_at` preferences for session columns keep their direction and revision and read as creation time. Creation preferences keep the legacy field on disk so older binaries can still read their direction and revision. In either direction, missing times follow dated cards and ties use the stable host-qualified card ID. Priority grouping applies first when enabled.

During isolated acceptance, `"recentReplySort": true` in `session-board/config.json` adds **Latest reply** to the column menu. Switching the basis keeps the direction. The card shows the time used by its current order. The service persists the latest-reply choice separately from the legacy direction and revision. Setting the flag to `false` restores creation order and retains that choice for a later re-enable.

[Latest reply time](../../src/extensions/reply-time.ts) is the Unix seconds in `Turn.completedAt` from the newest visible completed main-thread turn with a nonblank `final_answer`. Reading a session, sending a message, unfinished turns and side chats leave the time unchanged. A rollback or edit-and-resend consults the surviving history. A retry advances the time when a new reply completes. An exhausted history with no trustworthy completion time yields a missing time.

Cloud sessions use `update_time` from the newest visible, nonblank final answer that completed successfully on the [selected App branch](../../src/extensions/cloud-activity.ts). Changing branches recalculates that time from the selected history. The desktop waits for both cloud and Codex cards in the column before switching the order. Each source uses its own read path.

The page [reports all filtered candidates](../../src/ui/reply-sort-scope.ts) in columns using latest-reply order, including cards below the viewport. A column switches after every candidate is confirmed. While waiting, it uses the last confirmed times for the same candidates when available, otherwise it uses creation time. The [read scheduler](../../src/extensions/reply-sort.ts) walks newest-first summaries under the existing host refresh budget. It retries failed reads, checks new, signaled and due cards, and revalidates a reconnected host without dropping the other hosts' values. The [column acceptance](../../acceptance/board-interaction.test.mjs) covers the atomic switch. The [operation acceptance](../../acceptance/public-operations.test.mjs) covers the completion signal and the preference after disabling and re-enabling.

Keep the flag off for general use until the isolated native desktop column passes mixed local and SSH acceptance. Completion must appear within two refreshes. A rollback without a delivered notification and changes on a reconnected host must converge within 30 seconds in the pilot. Pause expansion if a new reply lacks a completion time, restored archives show clustered gaps, or history reads keep overrunning their budget.

The TODO column uses its own sort direction in the account ledger. It defaults to newest first and can switch to oldest first using the TODO's recorded update time. A priority edit keeps that timestamp. The [board test](../../acceptance/board-interaction.test.mjs) verifies that refresh and reopening preserve the direction and the priority display preference.

The [sort preference](../../src/extensions/column-sort.ts) defines accepted values and the initial revision for public requests, import and the page. The menu submits its opening revision. Across current services sharing one ledger file and account, at most one request wins for the same column and revision. Different columns share a sort map and can conflict explicitly. The service takes the latest ledger and can retry if its column revision still matches. See [ledger writes](recovery.md#ledger-writes). [One service and reopen](../../acceptance/public-operations.test.mjs) · [Independent services and drafts](../../src/extensions/project-assignment.test.ts) · [Independent processes](../../acceptance/shared-ledger.test.mjs) · [Legacy regression](../../src/migration/legacy.test.ts)

## Priority

The [priority journal](../../src/extensions/priority.ts) lives in the account's private directory on the owning host. Clearing a priority writes a new revision, and cards with no record are unset. Writes check the priority revision and use the operation ID to verify retries. Task contents, notes, state, and update times stay intact. A session resolves its priority through the durable TODO handoff on the same host. Confirmed handoffs share the TODO record, while independent sessions have their own records.

On desktop, the [priority field](../../src/ui/priority.tsx) opens an anchored menu from the card's properties when the current snapshot carries a write revision. Unset editable cards invite a selection. Cards without write access display the priority or unset as text, including on the standalone web and MCP boards. A session's priority write access comes from its host and thread binding. TODO writes also require an available draft or retryable TODO.

Cloud cards use the same desktop menu and column sorting. Their priority is saved with the [cloud board record](../../src/runtime/board/cloud-board.ts), scoped to the workspace and session. Note edits, placement, and archive or restore preserve the priority.

A priority choice updates the tag and column order immediately. TODO and session cards sharing a priority record update together. After an error, the board reads that record before it restores the latest confirmed priority and reports the failure.

Each entry point defaults to priority sorting off and remembers the choice across ordinary refreshes. With priority sorting on, both TODOs and sessions are grouped as high, medium, low, then unset. Each group follows its column's time direction. [Column sorting](../../src/ui/sorting.ts)

## Session cards and placement

When changing saves, automatic task updates or title retries, read [input, manual placement and titles](board-edits.md).

The [filters](../../src/ui/browse/filters.tsx) initially show active sessions across all hosts and projects. Refreshing data keeps manual selections. Reopening the board returns to the overview. From the overview, **New session** opens the [location picker](../../src/ui/connection/new/target.ts) with the local default workspace selected. Users can choose another host or project before opening the composer.

The [shared session card](../../src/ui/card.tsx) shows project and side-chat activity tags. Dragging or submitting an edit updates the card, note and counts ahead of the receipt. [Shared session state](../../src/ui/session-changes.ts) overlays writes by account and conversation and restores the latest confirmed data on rejection. Archive and restore move cards immediately between the board and [archive history](../../src/ui/archive/ArchiveHistory.vue).

Archived Chat and Work sessions open the native conversation from the archive list. Closing the overlay returns to the same search and row in the archive list. An open failure returns to the list and shows the error there. If the row left the archive while the conversation was open, focus goes to the archive search.

The [desktop task sidebar](../../src/ui/entry/desktop/TaskSidebar.vue) supports dragging writable local tasks between groups. Dropping into Deferred requires a reason before submission, and other drops preserve notes. Submitting opens the destination and preserves its sort order. A [native desktop send](../../src/runtime/board/native-send.ts) shows In progress when it observes the request for a known main conversation. It reconciles against the matching receipt, message and connection. Side-chat activity stays separate.

The desktop and standalone web boards offer a copy-link icon beside Archive on active local and SSH session cards, including unplaced cards. The [board snapshot](../../src/extensions/service.ts) enables the link once the current connection for its exact host and thread has confirmed the session. A readable Remote Control alias alone does not make an SSH link available. Cached or unconfirmed Codex cards keep the icon disabled. Active Chat and Work cards on the desktop board use the same icon and copy the App's **Open in ChatGPT** destination. The destination uses the conversation ID and requires access to the original workspace. Copying it leaves the conversation's sharing settings untouched. The [clipboard flow](../../src/ui/session-link.ts) selects the entire link for manual copying if the browser cannot write it.

Opening a Codex link from outside the App relies on the running desktop's native protocol handler. SSH links use the target desktop's existing connection with the same host ID. During disconnection Codex provides the connection feedback. After reconnecting users can click the original link again.

The [side-chat scan](../../src/extensions/side-chat-scan.ts) keeps a unique native parent or an unresolved conflict. Repeated rows for the same parent agree. Root lookup starts from the checked parent.

The desktop board and standalone web board show **In progress** by default and each remember the choice in local storage. The [board page](../../src/ui/BoardPage.vue) keeps the toggle next to the column shortcuts. The status counts and match total reflect the current filters and include sessions in hidden columns. While the **In progress** column is hidden, its count appears as text. Sessions still update and appear in a visible column when they move there and match the current filters.

Online desktop cards open the [native conversation overlay](../../src/runtime/host.ts). Its title bar expands the same conversation into the right content area, keeping the sidebar visible and the board mounted and hidden. Restoring and closing the overlay returns to the original card with the board's filters and scroll position. The host [route subscription](../../src/extensions/desktop/conversation-route.ts) tracks the overlay by the host and thread IDs actually opened. The interface follows host navigation when it opens another thread or goes back. The overlay keeps its original close control when host markers or the subscription are missing. Losing the conversation identity or layout markers while expanded reveals the host's current page. Standalone web previews, new desktop sessions, and TODOs use their own entry points.

<a id="native-overlay-focus"></a>

The desktop task sidebar opens the existing board across the workspace. The host hides the navigation rail and sidebar while leaving the native conversation mounted. Closing the board returns focus to the sidebar's expand button. After opening a card, closing its overlay returns to the card and collapsing the board reveals the newly opened conversation. The workspace route watcher accepts navigation from the current board mount. While a new-session overlay is open, the workspace route watcher accepts the native first-message submission marker. The draft thread and its resulting conversation appear in the same overlay. Before sending an archive request, the board checks the native conversation and its host. If Codex replaces the active conversation route with the home route `/` while the current board is archiving that conversation, the board stays open. This protection ends when the request settles. Other native navigation closes both surfaces and keeps focus with the destination. An unfinished card or composer request from the old board cannot replace that destination.

Closing the desktop board unmounts it. The desktop mount remembers host, project, history and search per window and account. The board restores that selection after it accepts the current account's snapshot, including a selected project whose host catalogue is still loading. Standalone web openings start at the overview.

In the desktop task sidebar, the project scope and open status groups belong to the sidebar. They survive board collapse and reset when the account changes. When the workspace enables Chat and Work, the status view shows both sources with their badges in the existing task groups. Clicking a cloud card opens the native conversation. Dragging it uses the same saved placement as the full board. Follow matches the rendered main conversation in the shared snapshot by account, source and thread, using the host for Codex conversations. A confirmed project key filters before its catalogue label arrives. While membership is unconfirmed, Follow temporarily lists all active sessions. The projectless scope includes only currently confirmed empty membership. Fixed projects can still show cached sessions. Project management can remain disabled.

When the user dismisses a native overlay, the host can return focus to the card, looking it up by ID if its DOM node was replaced. When `syncCardRoute` finds that native navigation has left the target, it calls `closePage`. Respect the user's new page and leave focus there. Check the [window host](../../src/runtime/host.ts), [route tests](../../src/extensions/desktop/conversation-route.test.ts) and the [mount fixture that replaces the card node](../../acceptance/verify-host-mount.mjs).

## Recent results

To enable the desktop pilot, set `"recentResults": true` in the board state's `session-board/config.json`. It covers desktop board archive and restore operations for local, Chat and Work sessions. Set the value to `false` to return to the previous feedback on the next board refresh. The archive ledger and restore intents remain available throughout.

The originating window keeps up to 20 confirmed outcomes in memory. Closing the board hides its bubble. Reopening the board in the same window retains the existing list, including after a same-document bridge reconnect. Changing accounts or closing the window ends retention. Local archive receipts are matched by attempt and session ID. After a lost local response, Refresh checks the archive ledger and can retry with the original attempt ID. Results arriving with the board closed enter the list without opening a bubble. A still-open archive dialog shows its own restore result and saves the same outcome to the list. Unconfirmed local restores can still be checked through the archive dialog or the card's finish-restore action.

Cloud outcomes display the source label. After a lost response, the originating window reads the actual archive state by session ID and records the confirmed outcome.

## Project management

The [project management service](../../src/extensions/project-management.ts) updates the native catalog and target App Server through the current window and confirms changes by reading them back. The board stores native and target project IDs and unconfirmed operations per account. SSH and Remote Control share a board identity after both return the same project and a member thread. Remote Control alone can read and link native entries, while remote project writes require SSH to the same data source. The board mirrors external deletion once the original target ID is confirmed absent and the linked native entry still matches.

The [board service](../../src/extensions/service.ts) confirms routes and new session targets against the catalog read on the current connection. The [project manager](../../src/ui/projects/ProjectManager.vue) updates the list immediately after submitting creation, rename, directory change, linking or removal. Project tags and filters use the projected catalog. A definite rejection brings back the confirmed catalog and preserves editable drafts. Remote session assignment shows the selected project immediately and restores the confirmed assignment after a failure.

Direct submission and background reconciliation store both receipts in one completed journal entry. A native path match or a local target name-and-path match must be unique when no project ID is known.

Project management is disabled by default. For isolated acceptance, set `"projectManagement": true` in `session-board/config.json` under the board state directory. To roll back, set it to `false` and retain `session-board/project-journal.json` for reconciliation. Release requires live acceptance of both connection types and native entries.

## TODO launch validation

Before creating a thread, the [TODO launch service](../../src/extensions/todo/service.ts) verifies the execution host, project, and working directory and prepares saved attachments and explicitly selected skills. The [TODO journal](../../src/extensions/todo/store.ts) verifies attachments by hashing their decoded bytes with the [shared SHA-256 implementation](../../src/extensions/encoding.ts) used for account scopes and migration confirmations. Inline file references retain their original paths and line numbers in the prompt. The running thread determines whether those files are readable and their line numbers are valid.

Saving a TODO in the local default workspace records the host's absolute home directory for execution and keeps the native `~` for reopening the editor.
Project directories are resolved by a read-only command on the target host. For a symlinked project, execution uses the physical path and the editor keeps the registered path.

Card choices stay in the current window until Run. Refresh drops unsubmitted changes. Legacy cards keep the saved model and follow the host for missing settings. Explicit Standard and Follow host are stored separately. Run moves the TODO to In progress immediately. The [launch claim](../../src/extensions/todo/run-claim.ts) uses the version and operation ID to allow one launch. Readback replaces the provisional TODO with its session when the handoff is confirmed. Definite rejection or non-delivery restores the retryable TODO.

[Run options](../../src/extensions/todo/selection.ts) use the [shared host paginator](../../src/extensions/desktop/connection.ts). A repeated cursor discards the partial catalog. The service combines directory configuration, policy and verifiable tiers, then checks the final worktree directory. [First-turn preparation](../../src/extensions/todo/execution.ts) verifies the project, directory, model and explicit speed in the thread receipt, then checks editor effort against the actual model. Explicit speed travels on both requests. A correlated settings notice adds first-turn evidence. The turn receipt enables the TODO handoff. Host task mode initializes an untracked session to In progress in the task journal. The handoff leaves native section membership to Codex.

A proven unsent request or a definite host rejection allows retry with different settings. Retry prefills the complete model and speed confirmed by the host, falling back to the whole submitted selection. If the message may have been sent and its receipt is missing, the card waits for confirmation and blocks Run and Delete. Recovery looks up the user message ID on its original host and thread, then resumes placement once it finds the message.

Model and speed identify a [run selection](../../src/extensions/todo/types.ts). UI retries, host replay and first-turn observation compare both values. Each still checks its own card version, operation ID or turn. Disconnection invalidates the options read and preserves the card's draft selection. A delayed response cannot replace options read after reconnection. [Late-response regression](../../src/ui/todo-run-settings.test.ts)

## TODO deletion

The [TODO service](../../src/extensions/todo/service.ts) rechecks the account and connection on writes and readbacks. Deletion, edits, and launch claims compete for the next [journal sequence](../../src/extensions/todo/store.ts). Deleting hides the card immediately. After a lost response, the board checks the same operation ID and restores the card once it confirms that deletion failed. Deletion records a terminal marker. Native threads, worktrees, and shared attachments retain their existing owners.
