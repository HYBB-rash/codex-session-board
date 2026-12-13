# Session board contract

English | [中文](session-board.zh.md)

## Desktop ownership

The same session ID can belong to different Codex journals. Project evidence identifies possible pairs. Remote Control lacks live host write and replay evidence, so it supports discovery and verified reads only. In host mode, unmatched active sessions enter recovery. Archived content remains available after catalog verification. SSH management eligibility is checked independently. [Route eligibility](../../src/extensions/service.ts) · [Product capability rules](../product-principles.md#connectivity-and-recovery) · [Evidence scope](../../acceptance/cross-route-authority.zh.md)

Local and SSH journals for the same account may be independent copies with identical markers. When markers match, SSH must read fresh random content written locally before background observation or management writes. Proof binds both connection epochs. If either changes before publication, the SSH route pauses until the shared directory and previously confirmed revision contents are checked again. Hosts with different markers verify their own journals independently. A shared session found on both routes uses its local identity and still accepts verified SSH execution evidence. SSH-only sessions keep their SSH identity. Remote Control only reads existing markers and temporary probes from local or SSH journals. It reuses the verified route’s card only for sessions confirmed on both live routes. [Shared storage verification](../../src/extensions/session-authority/task-store.ts) · [Merge and isolation regression](../../src/extensions/discovery.test.ts)

<a id="client-data"></a>

## Chat and Work client data

The [window entry point](../../src/runtime/board/authority/ports/window.ts) binds the board and sidebar to one workspace visit. Background observation and manual refresh inspect the local catalog, loaded queries and native message branches. This path bypasses legacy full scans, first-page requests and disk catalog restore. An account change or document replacement retires the visit. An offline client hides its sessions and preserves the ledger. [Board](../../src/runtime/board/authority/cloud-board.ts)

The [catalog reader](../../src/extensions/desktop/cloud-client-catalog.ts) selects the current account and user and checks the revision across pages. It disables history recovery because that can trigger native synchronization. The last local page cannot establish cloud completeness. Active entries missing from a later page retain their identity for recovery during this online visit. Omission cannot establish archive or deletion.

Cursors bind host, filters and ordering without freezing a snapshot. A revision change triggers one fresh pass from the head. Identities seen only in the previous pass or without a verified closing revision provide recovery summaries only. When pagination stops at a stable revision, returned rows remain eligible for individual checks and missing rows follow recovery rules. Page failures and incomplete client synchronization are reported separately. See [coverage](../../acceptance/session-directory.zh.md#分页中断与版本变化).

The client host key includes the workspace and user. A conversation ID within that host maps to one native route and [installation card key](../../src/extensions/desktop/identity.ts). Page position and project membership can change. For duplicates of the same origin the newer summary wins. Conflicting summaries with equal timestamps suspend management of that session. Incompatible Chat and Work origins establish neither shared identity nor two independently addressable routes. Neither row can authorize card creation or writes. See [directory regressions](../../acceptance/session-directory.test.mjs).

The same key can return conflicting origins across refreshes. The window checks the preceding directory and acknowledged submissions. New management writes bind the origin in the [ledger](../../src/extensions/records.ts) within the same version update so it can be checked after restart. Discovery alone writes nothing. Legacy records without an origin retain their key and turn checks until the next valid commit binds an origin. Earlier origins cannot be reconstructed from those records.

Some query keys omit workspace identity. Active sessions require local membership. Cached detail must match origin, project, timestamp and archive status. Project names are limited to linked projects. The displayed native branch can lead the detail cache. When the [main page](navigation.md) retains a draft ID, its client mapping, selected node, turn phase and timestamp must agree with the assigned conversation. A pending prompt withdraws archive eligibility from the previous reply. If only an older detail remains after navigation, the ledger keeps the newer confirmed record pending verification. [Cache matching](../../src/extensions/desktop/cloud-client-data.ts) · [Native branch](../../src/extensions/desktop/cloud-loaded-activity.ts)

Summary-only sessions use [recovery](../product-principles.md#connectivity-and-recovery). Placement resumes after client evidence reconciles with the ledger. Older sessions may stay in recovery indefinitely when the client lacks details. The window returns status summaries and supplies loaded text on demand for archive reading. [Projection tests](../../src/runtime/board/authority/cloud-client-board.test.ts) · [Receipts](recovery.md)

User-initiated renames, archives and restores use [native actions](../../src/extensions/desktop/cloud-native-actions.ts). The client may go online for those actions. Archive rechecks the terminal turn and accepts explicit native confirmation. Renames and restores require matching local readback. Uncertain outcomes retain their [write intent](../../src/runtime/board/authority/cloud-write-journal.ts). Project moves stay in the native interface because its menu may load permissions.

Archive history uses loaded pages for the current account. Conflicting active and archived entries suspend management. The [read-only viewer](../../src/ui/archive/ArchiveHistory.vue) requires loaded detail matching the archive entry. Codex independently verifies its catalog and transcript. [Isolated checks and coverage in a signed-in window](../../acceptance/cloud-client-probe-20261212.zh.md)

<a id="column-sort"></a>

## Column sorting

Opening a session can advance its Codex catalog update time. The legacy `updated_at` preference therefore reads as creation time, with its original direction and revision. Recent conversation activity uses the completed reply visible in the main session. Mixing confirmed reply times with temporary creation times would reshuffle the column, so it switches once the selected scope is verified. See the [write boundary](recovery.md#ledger-writes) for contention with other ledger operations. [Legacy projection](../../src/extensions/column-sort.ts) · [Reply-time reads](../../src/extensions/reply-sort.ts) · [Whole-column regression](../../acceptance/board-interaction.test.mjs)

Chat and Work sorting uses reply times the client has already confirmed. Sorting, searching and rechecking do not request missing cloud data. [Window regression](../../src/runtime/board/authority/cloud-client-board.test.ts)

<a id="native-overlay-focus"></a>

## Focus after an overlay closes

When the user closes an overlay opened by the board, focus returns to the originating card. If the card was replaced, look up its current node by identity. Native navigation leaves focus with the destination so the old board cannot steal it. [Navigation and layout](navigation.md) · [Replaced-node regression](../../acceptance/verify-host-mount.mjs)

## TODO launch validation

The native editor uses the path registered by the user, while execution needs the working directory resolved by the target host. These paths can differ for the default workspace or a symlinked project. Validate model, reasoning effort, and explicit speed against the final execution target, especially when the host chooses a different model during session creation. [Launch service](../../src/extensions/todo/service.ts) · [First-turn preparation](../../src/extensions/todo/execution.ts)

Successful session creation confirms the execution container. If the first turn may have been sent and its receipt is missing, check the user message ID on the original host and session before completing the TODO handoff. A rerun can send again, and deletion would discard the evidence for readback. [Launch claim](../../src/extensions/todo/run-claim.ts) · [Launch and recovery regressions](../../src/extensions/todo/service.test.ts)
