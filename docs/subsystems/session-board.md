# Session board contract

English | [中文](session-board.zh.md)

## Desktop ownership

The same session ID can belong to different Codex data directories. A verified fallback route can open a session from the same source. Task-state writes require the current connection to verify the target journal. Remote project writes also require SSH to that source. A successful read or open only establishes read access for that route. [Host and session identity](../../src/extensions/desktop/identity.ts) · [Project directory](../../src/extensions/project-management.ts) · [Public access](../../src/compat/README.md#public-access)

## Cloud catalog and write confirmation

App workspace caches and catalog pages can lag individual details and write receipts. Merging results preserves updates confirmed after the read began, and an absent ID in an incomplete catalog cannot establish removal. Windows verify their own workspace before sharing reads or coordinating writes. A window can share another window’s in-flight background detail read of the same conversation. Writes invalidate those shared reads, and interactive checks request their own details. A limit reported by an App detail, history, project, or directory read pauses those reads in the same workspace until one shared deadline. A window that encounters the pause later uses the existing deadline. An uncertain write needs per-session readback first so a stale catalog or retry cannot overwrite a change already applied in the App. [Workspace operations](../../src/runtime/board/cloud-host.ts) · [Cloud observation](../../src/runtime/board/cloud-observation.ts) · [Write journal](../../src/runtime/board/cloud-write-journal.ts)

If the first active-history page fails at startup, subsequent board refreshes can retry it at the normal history interval. The first page and the full catalog advance independently and share workspace rate limiting. A late first page cannot replace a catalog that has already arrived. [Startup reads](../../src/runtime/board/cloud-board.ts)

After a rate limit expires, the full catalog waits for the workspace to complete a new App read. A current activity or detail read can confirm recovery. When it needs its own check, the scan reads the active-history head and shares the workspace's existing request for that page. Reads started before the limit cannot confirm recovery. [Catalog scheduling](../../src/runtime/board/cloud-catalog-refresh.ts)

The host can briefly retain an interrupted scan and its completed first pass for the verified workspace. Before continuing a list by offset, it repeats the last successful page. A changed boundary restarts that list. An interruption in the project stage can reuse both completed history lists and starts the project stage again. A write invalidates this progress, and catalog completion still requires two independent passes. [Directory reads](../../src/extensions/cloud-directory.ts) · [Catalog reconciliation](../../src/runtime/board/cloud-catalog.ts)

Background windows can share older history receipts for one polling interval. Active and archived pages are tracked separately, and the receiving window still verifies its workspace. Manual pagination keeps its shorter freshness limit, and writes invalidate prior receipts.

Native UI activity can signal a new turn before App details are ready and prompt an earlier read. Submission reads and background discovery progress independently under the same workspace rate limit. Each window bounds concurrent observations and keeps one in-flight detail read per conversation. A fresh change on the first active history page can use the spare detail slot and the same per-pass budget while another conversation waits. The regular detail pass and the intervening check of a running conversation can also use separate slots. The board can check App memory for a terminal result while detail is pending. It applies observations in order for each conversation and uses the newest hint and verified phase to validate delayed detail. Observation can continue after the overlay closes. On reopening, saved automatic running phases in the current workspace can prompt an exact read before the catalog is ready. The App receipt supplies the card details, and a complete catalog limits further recovery to listed rows or unresolved conflicts. A terminal result can resolve an automatically placed running card when the App confirms that a different turn started after the last known phase, including while the board was closed. [Session observation](../../src/runtime/board/cloud-observation.ts)

The App can confirm a running turn or a finished reply from the loaded branch of the visible conversation in the same workspace. An optimistic prompt for that turn gets a brief App-only acknowledgement wait. The wait ends if the route or workspace changes. A fast reply and progressively rendered history can look the same, so an appended finished reply only checks App memory. A new turn needs an acknowledged prompt that began after the last known phase. Verified completion can publish the reply time immediately. Later detail reads check that same turn. Rename, archive and restore require their catalog or mutation receipts. [Native activity read](../../src/extensions/desktop/cloud-loaded-activity.ts)

When the App confirms a turn has ended, the card updates its column and archive availability together. For a card manually placed in In Progress, archive availability follows the observed execution state. Before archiving, the App reads the last turn again. A known turn is checked by prompt ID and completion time, which distinguishes catalog timestamp changes, regenerated replies, and new inputs. [Archive preflight](../../src/extensions/desktop/cloud-mutation.ts)

The Chat and Work draft picker starts with the board’s cloud project filter and retains the selection when switching between the two modes. The App confirms access to the project before opening the draft. A Chat or Work draft started from the board can appear once the App assigns its server conversation ID. While the entry is missing from the catalog and detail, the card uses the source and project selected at creation and accepts board notes keyed by conversation ID. Native catalog or detail metadata takes over on the same card. The catalog cache and cloud mutations use verified conversation metadata. [Draft submission receipt](../../src/extensions/desktop/cloud-composer.ts) · [Board intake](../../src/runtime/board/cloud-board.ts)

While the App can verify the draft-to-conversation assignment, the board can read the first turn from the same workspace's message cache. It waits briefly for acknowledgement and places the card based on observed running or completed state. Later detail checks follow that same turn to keep older results from replacing a verified phase. Closing the composer overlay still permits readback from the first-turn messages the App retains. [First-turn readback](../../src/extensions/desktop/cloud-loaded-activity.ts) · [Observation timing](../../src/runtime/board/cloud-observation.ts)

The App's completion marker can also appear on failure or during a state transition. An ambiguous completion marker on a previously observed running turn first checks App memory for explicit terminal evidence of that turn. A verified interruption or failure can move the card to Blocked. Reply order still uses the last successful reply time. [Terminal evidence](../../src/extensions/cloud-activity.ts) · [Interface hints](../../src/extensions/desktop/cloud-turn-watch.ts)

For an existing cloud conversation, the board uses the App’s enabled project destinations, including the option to leave a project when available. It rechecks the conversation’s current project and the target’s eligibility before dispatch. The confirmed conversation receipt determines the project shown across windows and retained in the catalog.

Recent results use write receipts while archive history may still be loading. If a receipt points to an unlisted archive, the board reads the conversation by ID from the current App workspace and retains the same card and note. An older catalog response cannot replace this readback. [Archive lookup](../../src/runtime/board/cloud-board.ts) · [UI regression](../../acceptance/board-interaction.test.mjs)

When the App archive list supplies only the archived flag, the host records when it confirms an archive requested from the board. A confirmation can survive a reopen before the first complete catalog. A confirmed restore clears the earlier confirmation time. History joins these receipts to the same workspace and conversation and uses the App's update time to order cloud entries with unknown archive times. [Archive receipts](../../src/runtime/board/cloud-catalog-store.ts) · [Archive history](../../src/ui/archive/ArchiveHistory.vue)

The App can supply a writable composer on an archived route. The board uses its shared archive reader for all three sources. For Chat and Work it confirms the workspace, conversation and archive flag through the App and reads visible text from the selected branch. The reader keeps navigation within history, and returning restores the list position and focus. [App archive read](../../src/extensions/desktop/cloud.ts) · [History reader](../../src/ui/archive/ArchiveHistory.vue)

<a id="column-sort"></a>

## Column sorting

Opening a session can advance its Codex catalog update time. The legacy `updated_at` preference therefore reads as creation time, with its original direction and revision. Recent conversation activity uses the completed reply visible in the main session. Mixing confirmed reply times with temporary creation times would reshuffle the column, so it switches once the selected scope is verified. See the [write boundary](recovery.md#ledger-writes) for contention with other ledger operations. [Legacy projection](../../src/extensions/column-sort.ts) · [Reply-time reads](../../src/extensions/reply-sort.ts) · [Whole-column regression](../../acceptance/board-interaction.test.mjs)

Cloud sorting fills missing reply times and reuses confirmed values, including a confirmed absence of a reply. Changes in history and live turns are checked by observation. This keeps an unchanged sorted column from competing with other App operations for repeated detail reads. [Cloud detail scheduling](../../src/runtime/board/cloud-observation.ts)

<a id="native-overlay-focus"></a>

## Focus after an overlay closes

When the user closes an overlay opened by the board, focus returns to the originating card. If the card was replaced, look up its current node by identity. Native navigation leaves focus with the destination so the old board cannot steal it. [Navigation and layout](navigation.md) · [Replaced-node regression](../../acceptance/verify-host-mount.mjs)

## TODO launch validation

The native editor uses the path registered by the user, while execution needs the working directory resolved by the target host. These paths can differ for the default workspace or a symlinked project. Validate model, reasoning effort, and explicit speed against the final execution target, especially when the host chooses a different model during session creation. [Launch service](../../src/extensions/todo/service.ts) · [First-turn preparation](../../src/extensions/todo/execution.ts)

Successful session creation confirms the execution container. If the first turn may have been sent and its receipt is missing, check the user message ID on the original host and session before completing the TODO handoff. A rerun can send again, and deletion would discard the evidence for readback. [Launch claim](../../src/extensions/todo/run-claim.ts) · [Launch and recovery regressions](../../src/extensions/todo/service.test.ts)
