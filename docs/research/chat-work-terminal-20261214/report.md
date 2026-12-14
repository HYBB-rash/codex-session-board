# Recognizing a completed Chat or Work turn without an end time

English | [中文](report.zh.md)

December 14, 2026, Shanghai time. This feasibility study leaves [product principles](../../product-principles.md) and production behavior unchanged. See the [initial diagnosis](../../../acceptance/chat-work-completion-detection-20261214.zh.md), [execution signal experiments](../../../acceptance/codex-events-20261214.zh.md) and [test account availability](../../../acceptance/product-release-final-20261214.zh.md).

## Findings and limits of the evidence

**A normal outcome can be established without `update_time` under specific conditions.** Link the acknowledged input, attempt and live request to the selected successful reply. Require normal request settlement and no unresolved wait, later phase, transfer or conflicting observation throughout the attempt. Recheck before recording a completed execution with unknown time. A manual decision still governs placement. A static reply and remnants of the last request lack a dependable link.

**The highest-risk example was a blocking question.** In the isolated official client, both sources showed a native blocking question alongside a successful reply, stream marker and request result. The newer implementation projected review with and without a timestamp. The dated case also passed the simulated archive check. An intermediate handoff flag missing from the final message also led to review. No actual archive or external send took place.

| Evidence | Observations and purpose | Limits |
|---|---|---|
| Read-only daily window | Two loaded conversations, 19 Chat segments and 10 Work segments. Two short watches and selected log fields | **Zero** signed-in turns observed from before sending through independently confirmed completion. No online error rate, frequency of missing times or latency estimate |
| Isolated official RPM | Native parsers, state updates, submission and callbacks. 14 primary trials and 14 additional controls per source. Synthetic identity, inputs, transport and local catalog | Server reachability of these combinations, receipt durability after login, real reconnects and notification delivery remain unverified |
| Offline replay | 44 paired dated and undated scenarios per source, compiled board, temporary ledger and local read stubs. Another 13 background sequences and 12 manual ordering cases | Synthetic labels carry no prevalence information. Injected states may include combinations the server disallows |

**Versions.** Local `main` started at `5bc08591` / 0.9.83. A concurrent development effort independently merged [completion changes and acceptance results](../../../acceptance/chat-work-completion-fix-20261214.zh.md). The measured product code was `539e7e66` / 0.9.95. A comparison through `12915be6` / 0.9.96 found no changes in `src/`. `4dbb7241` changed the version and map. Results for 0.9.95 retain their original labels. Earlier acceptance used the `_async` input format. The additional synchronous blocking widget explains the different outcomes.

The daily Linux process used `0.9.80-local.20261214050416291566103`. The `release.json` SHA-256 was `849eef875a386d2a8183023564fa6ac1ffb004ed7e3903d1a2a560b644ccea26`. We checked the active pointer, service path and single official window. The official package was `chatgpt-26.1209.21633-1.x86_64`. SHA-256 values were `2f513b0d51c3e036e17a65f789f0fa2e684846bace0ffe52943f76e3af618fb3` for `app.asar` and `5bd861060bc9b6e195b392b5d400358c588e16884948af171eb443cbd5b9f323` for `webview.asar`. This directory holds experiments and redacted evidence. The experiment did not replace the installation, write to the user's ledger, copy credentials or request cloud history.

## A · Daily observations and native decisions

### Signed-in window

The [read-only probe](observe.mjs) requires the pinned build, checks identity, local catalog revision, origin, project and conversation, and reads two local pages with `sourceHistory=false` per invocation. It matches previously known conversation digests. Numeric aliases apply within each file only. It partitions the selected path at visible user inputs, then runs the native classifier and baseline guard on the last node of each segment in memory. Stored fields cover flags, structure and temporary aliases. Removing timestamps and excluding old leaves only affect in-memory variants.

| [Initial snapshot at 14:40](receipts/quick.json) | Chat C | Work W |
|---|---:|---:|
| Has `update_time` | 17/19 | 10/10 |
| `is_complete=true` and `finish_details.type=stop` | 19/19 | 0/10 |
| `working_turn_id` matches input | 19/19 | 10/10 |
| `turn_exchange_id` matches input | 19/19 | 8/10 |
| `CG6G.X` succeeds on the last message, original → masked | 19 → 19 | 10 → 10 |
| 0.9.83 `isLoadedCloudActivity` accepts, original → masked | 17 → 0 | 10 → 0 |
| Native success after excluding the existing last message | 0 | 0 |

- In the [first 225 seconds](receipts/live.json), C retained its input, output, attempt and stream aliases at 8 and 116488 ms. Its last message acquired a timestamp. [Local logs](receipts/refetch.json) show official `missed_messages` reads starting at 14:42:36.900 and finishing for W and C at 14:42:37.925 and 14:42:37.946, both `idle → idle`. This establishes temporal proximity only. The first watch ended with `valid=false`. That probe revision combined the access and catalog checks. The reason is unknown and the interval cannot support a write or continuous authorization claim. The 116 seconds do not measure execution latency.
- At the [14:46 recheck](receipts/recheck.json), access was valid. All 19 and 10 segment ends were dated. Both older replies from the original investigation matched their digests as dated ancestors. Segment totals alone cannot establish backfill for every individual message. The [second 235 seconds](receipts/watch2.json) had stable access and catalog revision and only an initial observation. No new submission occurred. Both watches detached in `finally`. We have no natural case proving a timestamp will never arrive.
- Both successful detail queries initially disagreed with the current head and catalog time. At the [last structural read](receipts/last.json) both had been evicted while the selected branches remained. `fY.requestId = fY.promptMessageId = user message ID` and `rG.streamRequestId = i4.requestId = MS` formed distinct groups. Neither had `LT`, `i4.terminalMessageId` or a matching `Dm` acknowledgment. Direct message IDs and metadata values in these segments did not contain the stream ID. W passed a strict linear chain check back to the input. C failed for an unknown reason. Only earlier refetch evidence was available for W2, leaving its previous invalidation unexplained.

### When the official client changes state

The [build index](receipts/renderer.json) lists asset names, hashes and UTF-16 offsets. The [locator](renderer.mjs) executes the original Composer control function. The [native step experiment](receipts/native.json) records 31 checkpoints per source, six acknowledgment steps and saved-reply controls in isolation. All module identifiers are specific to this build.

| Surface or fact | Decision and limitation |
|---|---|
| Activity and native lists | `fwnP.F1` combines raw state, origin, selected path and async state. An unloaded conversation can be `idle`. Work also checks the current `working_turn_id`, terminal message and successors. A final leaf can expose the raw state. `Kktf.QN` accepts `streaming`, `active-tpp-turn` and `active-async-turn`. `jc31` also checks pending submission. Spaces `Hm7q` uses pending or `xG`. `H` requires activity and either no `LT` or `MS≠LT`. `xG` accepts activity or async 7. We observed `H=false, xG=true`, and both false in Work with async 3 |
| Stop, input and send | `vCWX` prefers `execution.isBusy` and falls back to `VyHF.ar`, which also handles Chat interruption recovery. `Ei33.c2` is true while `LT` remains and `H` is false, affecting Work submission. Nine cases executed the control function from `676334`. A streaming response can allow steering or queueing with no stop button. Uploads can disable both. Submitting can allow stopping with `streaming=false`. Read-only idle can disable sending. Controls provide no independent truth label |
| Acceptance and request identity | Native `zPtK.S` uses `eg` to establish `PFzG.R1` and an optimistic input. `mC` sets `fY`. `C9` records `LT`. On echoed input `xI` clears `Dm[input].isOptimistic`. `iU` can already be empty while optimistic. This is the time to associate the input and request |
| Accepted reply | Strict `CG6G.X` starts at the given input on the selected chain and checks exclusions, role, visible response, success, `end_turn`, later inputs and interruptions. Results include `success`, `terminal` or no match. A broader mode can include tools. No end time is required. A successful blocking question can pass. `current_node` expresses selection |
| Main stream, message stream and request | `jDdw.O8` routes `main_stream_complete` separately and normalizes `message_stream_complete` to `complete`. `O1GF.completeMessageStream` via `QeW0._E` sets `MS`, `i4=completed` and idle together. Stale and duplicate markers were rejected. `LT` remains and `rG` is unsettled. The request callback uses `FO` to write `rG` and `HW` to clear `LT`. Both completion results can exist without a marker. `MS`, `i4` and the activity indicator share provenance |
| Saving and async work | `KW2R` can receive only a conversation ID with `conversation-turn-complete`. The Chat fast path checks the selected message, no asynchronous or pending work, a successful reply and an active handler. `onSavedReply → O1GF.confirmSavedReply` checks stream ownership, no handoff, no prior termination, latest message, `X` and selected head. The original method rejected five mismatches and accepted both a normal reply and a blocking widget for `save`. These were simulated callbacks. No server save receipt was observed. `async-task-completed` can omit a message. Verify the task and branch again. Native `VyHF` recovery can set `terminalMessageId` after checking history. Consume existing results without starting cloud polling |
| Completion notification | `O1GF.notifyCompletion` can run at message completion or request settlement without a marker. It also checks Work website approval. `wnpN → FC5L` requires no pending state, unread status, a preview, and missing or completed `i4`. Silence cannot disprove completion and delivery cannot exclude approval |
| Closest turn classifier | `qoBe.rs` serves workspace agent previews. It checks error, cancellation, `J3Mi.T4` blocking questions, `lIsV.X_` non-preview approval and async 1/3/5/6/7 ahead of results or a successful leaf. It missed a standalone handoff flag, another async form and an interruption. It was unloaded in the daily window. Work `U9xR.Lw/$j/Fr` additionally checks attempt, prompt, response, descendants, stops and selection for follow-up input. `$j` alone can succeed during an active stream |

**Reuse.** With build checks, already loaded strict message classifiers, wait selectors and request receipts can supply individual facts. An incompatible build should remain unconfirmed. We found no common official interface that captures input, request ownership, all outstanding async work and durable ordering. The daily probe read loaded modules only. It did not load the preview, invoke save callbacks or start recovery polls. Simulated input and state changes ran in temporary disconnected instances.

## B and C · Continuous observations, time controls and counterexamples

### Following a request in the official renderer

The [driver](events.inc.mjs) uses the test transport, native submission and `boardReader` pinned at `13e9b634` with four product builds. The controller specifies the expected work independently. A normal task has no outstanding work after the controller issues successful closure. Questions, approvals and transfers remain unresolved. Stop and failure are distinct outcomes. Neither `X`, `i4` nor the UI labels the trials. “Early” means before the controller issues transport closure. It makes no claim about actual server work. Rule A checks `cloudExecution`. A card in `state=review` alone does not count.

These relative milliseconds come from the short reply in the [0.9.95 event log](receipts/events-539e7e66.jsonl). The script waits about 28 ms after the marker and 1075 ms after the first board read. These are experimental intervals.

| Checkpoint | Chat | Work | Evidence |
|---|---:|---:|---|
| Input echo | 73.0 | 53.4 | Each input linked to its request and attempt, `streaming` and `active-tpp-turn` respectively |
| Final reply | 123.7 | 104.2 | `X=success` with the same live `LT`, still busy |
| Main stream ends | 125.0 | 104.7 | Still busy, no request completion |
| Message marker | 126.8 | 106.9 | Idle, matching `MS`, `i4=completed`, `LT` still present |
| Request settles | 158.3 | 137.6 | `rG=completed` and `LT` cleared. The previous state lasted about 31.5 and 30.7 ms |
| Same head reread | 159.6 | 138.3 | First acceptance by experimental F after 1.3 and 0.7 ms. Adjacent reads only catch changes already visible |
| Further reread | 1320.6 | 1312.0 | A has an undated terminal execution and denies archive |

**Rules.** A executes production code. B checks success and `end_turn` on the current assistant reply. Continuous `current` also requires `final/all`. C adds idle `F1/H/xG` and no async state. D combines the reply with the same input's bound request and completed `rG`. Continuous D also checks acknowledgment, attempt and in-flight selection. E calls native preview `qoBe.rs`. X uses the strict message classifier. Experimental continuous F tracks attempt, selection during the stream, exclusion of prior leaves, strict success, receipts, request exit, waits, observed handoffs and a repeated head check. Offline F also tests bidirectional linearity and explicit recovery. The two scores stay separate.

[Continuous results](receipts/continuous.json) cover 7 normal trials, including 5 undated, and 7 other outcomes per source. Counts match across sources in the table. Hits, misses and false positives use the last checkpoint. Latency in milliseconds starts at closure and ends at the first positive sample at or after it. A includes board reads, test sleeps and mock eligibility checks. Others use in-memory checkpoints. Zero means already positive at closure. We did not read A at every pre-closure event.

| Rule | Chat hits / misses / false | Work hits / misses / false | Undated per 5 | Early per 14 | Wrong archive per source | Chat / Work latency |
|---|---|---|---:|---:|---:|---|
| A 0.9.83 | 0/7/0 | 0/7/0 | 0 | n/a | 0 | no hits |
| A 0.9.95 | 4/3/2 | 4/3/2 | 2 | n/a | 1 | 103–1169 / 98–1174 |
| B | 7/0/4 | 7/0/4 | 5 | 11 | 1 | 0 / 0 |
| C | 7/0/3 | 7/0/3 | 5 | 9 | 1 | 0 / 0 |
| D | 7/0/4 | 7/0/4 | 5 | 0 | 1 | 0 / 0 |
| E | 7/0/1 | 7/0/1 | 5 | 7 | 0 | 0 / 0 |
| X | 7/0/4 | 7/0/4 | 5 | 11 | 1 | 0 / 0 |
| F continuous | 7/0/0 | 7/0/0 | 5 | 0 | 0 | 0.7–2.2 / 0.6–1.3 |

- A's normal detection rate in this background path went from 0% to 57.1%. The other rules reached 100% on these positives. [0.9.91](receipts/events-d941cc5c.jsonl) and [0.9.93](receipts/events-d756ee69.jsonl) reproduced the main 0.9.95 counts. The 0.9.83 baseline lacked this background binding. Results do not generalize to every open page.
- A counts actual dispatches to a stub once per scenario. The stub reads the row, calls `validateCloudChange` and rejects transmission. Shadow counts indicate how many of A's wrong dispatches would survive an additional check. No shadow rule entered the write path. `J3Mi.T4` reported blocking for `question` and `datedWait`. A accepted both and allowed the dated archive. E missed only `handoffFlag`. Async 7 and a standalone transfer flag can coexist with a complete reply and completed receipts. Both tool steps preceded the final reply. Native stop gave `interrupted/cancelled`. Failure gave `failed` without a successful result.
- [Additional controls](receipts/edges-539e7e66.jsonl) cover 14 separate trials per source. Three deltas spaced about 740 ms apart gave review both for in-place updates and for a new reply following the same intermediate message. Three sibling messages under the input caused A to withhold confirmation. Branch shape confounded the `long` miss. The continuous F variant still accepts the selected chain. Production would need branch and attempt checks. About 2.2 seconds cannot cover very long tasks.
- Independently removing `is_complete`, removing `finish_details` or deleting `update_time` instead of setting it to `null` produced `X=success` without confirmation by A in both sources. Explicit `is_complete=false` also passed X and deserves a veto. In `clearedHandoff` only an intermediate delta had `trigger_async_ux`. A accepted the unmarked final message. Continuous F retained the transfer. The test issued no separate async completion, so a clean last read cannot prove the transfer resolved.
- After a subsequent turn, retry or regeneration began, replaying the prior completion callback left both sources on the new stream. Both `R1` and the stream ID changed. Retry and regeneration reused the input and produced two children. A withdrew the projection. Continuous F established only selected-request success. `R1` distinguishes attempts without establishing order or persistence across reconstruction.

### Paired time controls

The [fixtures](cases.mjs) duplicate each scenario, changing only the target reply's `update_time` between 21 and `null`. Summary-only inputs expose neither value. Section A separately masks real history in memory. Each half per source contains 12 normal and 32 other cases including two hypothetical indistinguishable worlds. Native classifiers ran in the official instance on the same inputs. The [scorer](score.mjs) and [individual outcomes](receipts/score.json) retain misses, false positives and ablations.

Each cell gives **hits / misses / false positives**. Background and recovery columns show undated positive hits for Chat then Work. Background covers leaving the page, detail eviction and the next check after a missed wake. Recovery covers a bound result after reconstruction, summary only, history only, a leftover stream and an explicit result alone. Positive matches in these columns do not cancel false positives elsewhere.

| Rule | Chat dated | Chat undated | Work dated | Work undated | Background per 3 | Recovery per 5 | Dated wrong archive per source |
|---|---|---|---|---|---|---|---:|
| A 0.9.83 | 6/6/20 | 0/12/0 | 6/6/20 | 0/12/0 | 0,0 | 0,0 | 20 |
| A 0.9.86 | 9/3/16 | 0/12/0 | 9/3/16 | 0/12/0 | 0,0 | 0,0 | 16 |
| A 0.9.87, 88, 90, 91 | 9/3/16 | 6/6/5 | 9/3/16 | 0/12/0 | 3,0 | 0,0 | 16 |
| A 0.9.93, 95 | 9/3/13 | 6/6/5 | 9/3/13 | 0/12/0 | 3,0 | 0,0 | 13 |
| B | 11/1/27 | 11/1/27 | 11/1/27 | 11/1/27 | 3,3 | 4,4 | 18 |
| C | 11/1/23 | 11/1/23 | 11/1/23 | 11/1/23 | 3,3 | 4,4 | 18 |
| D | 7/5/19 | 7/5/19 | 7/5/19 | 7/5/19 | 3,3 | 0,0 | 11 |
| E | 11/1/19 | 11/1/19 | 11/1/19 | 11/1/19 | 3,3 | 4,4 | 14 |
| X | 11/1/23 | 11/1/23 | 11/1/23 | 11/1/23 | 3,3 | 4,4 | 16 |
| F offline | 9/3/2 | 9/3/2 | 9/3/2 | 9/3/2 | 3,3 | 2,2 | 2 |
| G explicit recovery only | 2/10/1 | 2/10/1 | 2/10/1 | 2/10/1 | 0,0 | 2,2 | 1 |

A uses `canArchive`. Shadow rules intersect their hits with fixed 0.9.83 eligibility. All undated wrong eligibility counts were zero. No dispatch occurred in this matrix. The main experiment supplied the same success fields to both sources by default. Here Work omits two optional fields as in the observed data. This accounts for the difference in A's undated results. Its 0.9.95 undated hit rates are 50% and 0%. F reached 75% for each. The 20 dated false positives on the baseline include conflicting and counterfactual inputs. Static checks provide no natural latency estimate.

**Minimum evidence.** Offline F tests nine groups under a fixed account, access scope, origin and conversation. Dropping each group admits the examples on the right. Among 512 subsets per source and 42 scenarios with visible differences, only the full combination avoided all 30 visible negative cases while detecting 9 of 12 normal cases. This result is limited to conjunctions of these groups. It establishes neither the necessity of every field within a group nor the absence of a more direct server signal.

| Fact | Counterexample admitted by removal |
|---|---|
| Current successful reply, strict X, selected leaf, `final/all`, no explicit incomplete flag | Tool tail, analysis, interruption, provisional message, previously seen leaf |
| Idle with no outstanding async responsibility | Running phase, background 7, async 3 |
| Non-optimistic input and bidirectional linear path to it | Optimistic draft, sibling responses |
| Input, attempt, access generation, stream and settlement match the live binding, or experimental recovery by explicit result | Stale access, attempt, input, request, failure after marker |
| `LT` cleared | Matching receipts with the request still active |
| Successful `i4` and no mismatch in an explicit terminal message | Failed result with completed request record |
| No blocking question, form or approval | Synchronous question and async form. The reply check also rejects a tool approval |
| No outstanding transfer | Standalone `trigger_async_ux`. Continuous trials also require remembering a prior transfer |
| Same selected head on reread | Head switch after first positive read |

Requiring `MS` also misses `completed-without-marker`. Equal safety under real marker loss remains unverified. Retain a positive completion requirement. `working_turn_id` supports cross-checking without replacing a request. `turn_exchange_id` differed in Work. Missing `is_complete` or `finish_details` cannot alone disprove success. Explicit counterevidence still takes precedence.

**Limits of identification.** `normal ↔ opaque-handoff` and `exact-result-only ↔ opaque-after-recovery` provide identical visible objects and native results, with an assumed hidden task in the second member of each pair. The scorer asserts equality and opposing labels. Both F false positives come from these pairs. This demonstrates an information limit under an assumption. We have no evidence that the real service admits such invisible tasks. Neither a date nor a message ID distinguishes the pairs. A guarantee covering all turn responsibilities or a verifiably complete event chain would resolve this ambiguity.

## D · Recovery without continuous observation

The [runner](run.mjs) drives compiled code with a [temporary ledger and local catalog](production.mjs). Compare `background.chat/work` in the [baseline](receipts/log-5bc08591.json) and [newer build](receipts/log-539e7e66.json). Reconstruction recreates the observer and board while retaining the temporary ledger. Time advances are simulated and the driver initiates each check.

| Observation | Results for both sources | Boundary |
|---|---|---|
| Acknowledged and bound before leaving the page, stale or evicted detail | 0.9.83 read no tree in either check at 280 seconds. 0.9.95 read once per check and projected the dated outcome | Stale detail grants no authority and should not block an eligible local binding |
| Missing notification | A forced catalog check at 32 seconds recovered after one tree read with an existing binding | This tests the next check. Natural wake latency was unmeasured. Native notifications should trigger targeted revalidation only |
| Running previously known, window rebuilt or binding over 30 minutes old | A tree alone in the background yielded no current projection. Opening a currently dated branch after reconstruction worked | Old receipts cannot cross access generations. Without a live binding or matching detail, a successful answer in memory is insufficient |
| Observer starts after execution, conversation unopened | `afterStart` read zero trees without a binding. Exact detail with an undated reply failed until it acquired a timestamp | A matching `i4.terminalMessageId` could shorten the evidence chain. G matched constructed cases only. Persistence across restart remains unverified |
| Exact detail supplies time before the same tree message | `cacheVsTree` took 21. Conflicting valid values 21 and 22 in `cacheTimeConflict` set `branch` and remained invalid even after reversion | Keep the previous record and isolate conflicts. A different time from a single source in `delayed` only suspended projection until the original value returned |
| Summary remains after a confirmed outcome | `summary` retained ledger v1, withheld execution and archive, did not invalidate permanently and recovered on matching branch evidence | Historical placement gives no present proof |
| Optimistic input invalidates a terminal observation, same key recurs | `invalidated` reached v2 and remained unconfirmed after two stable rereads. `fork` rejected sibling branches | [Targeted tests](receipts/targeted-539e7e66.log) passed for both sources on an ordered successor resolving async conflict and a stale prior phase being rejected. An unexplained W2 flag cannot be cleared by replaying the old key |

Deployment can use authorized existing bindings and loaded branches. Each window holds at most 16 bindings, with a 500-node input-to-leaf limit and a 12-second short retry window for a missing branch. Live execution offers the most complete linkage. After switching away, recovery depends on the observer, binding, readable tree and a subsequent wake. Revoke old access on disconnect. Require trustworthy linkage under current access after reconnect. With no execution-time observations, ordinary static history supplies a candidate only. Live reconnects, cross-device task ownership, truly long background work and process crashes were untested.

## E · Manual decisions, time and operation eligibility

The [ordering experiment](order.mjs) supplies verified phases to the actual `decideCloudWrite` and `observeCloudRecord` functions without using the UI or writing an installed ledger. Each source has 12 cases on [0.9.83](receipts/order-5bc08591.json), [0.9.93](receipts/order-d756ee69.json) and [0.9.95](receipts/order-539e7e66.json). A separate synthetic common authority orders a manual decision at position 3 and phases at 2, 4 or incomparable positions. No equivalent official sequence has been verified.

- Deferring after completion, an older receipt arriving after deferral, rewind, regeneration, edited branches, duplicate windows and a previous connection all preserved manual placement. Execution facts may still change. Repeated identical outcomes did not increment the version. Version, attempt and access generation checks belong to the outer model. The reducer alone cannot authenticate a real connection.
- A verified descendant beginning at 31 after a decision at 30 took over while running. Receiving only the new descendant's undated result or a later phase on the same input preserved manual placement in both cases. An old delayed phase may present identical fields. Only a trustworthy shared order proving the new phase was later can authorize takeover. Arrival order, different windows' clocks, a ledger version alone or random attempt IDs cannot do this.
- **First dated observation of a delayed result differs from backfilling a saved result.** The fixture places execution before a decision but exposes only running to the board. After manual choice at 30 the first observed reply has `update_time=40`. All three implementations moved deferred to review, one wrong override per source under that assumption. We have not established that the service actually rewrites timestamps this way. A saved terminal phase followed by a time backfill did preserve the decision. The `292cbabb` path advanced the version once without moving the card again.
- Nine cases isolate undated terminal phases. Seven should hold. The actual reducer produced zero wrong overrides in seven per source, also withholding both new phases for lack of comparable order. Passing each detector's `normal` hit from A 0.9.95, B, C, D, E, X and F through the shared ordering model produced 0/7 wrong overrides per rule and source and allowed both provably newer phases. Replacing the ordering check with arrival order yielded 7/7. A 0.9.83 missed `normal` and moved nothing in either model. This isolates management logic without claiming live multi-window writes for each detector.

### Which time dependencies can change

| Purpose | Code and evidence | Recommendation |
|---|---|---|
| Normal completion | [Message parsing](../../../src/extensions/cloud-activity.ts) and [request verification](../../../src/extensions/desktop/cloud-stream.ts) distinguish `pendingReply` and `verifiedReply`. Baseline parsing allowed missing time but loaded checks rejected it. Newer code has a separate route | Allow a proven outcome with `at=null` and `replyAt=null`. Avoid weakening `isLoadedCloudActivity` globally. Failure has an existing `create_time` fallback. Do not extend it to success or treat it as authoritative failure end time |
| Current turn | [Branch binding](../../../src/extensions/desktop/cloud-bound-turns.ts) checks input creation time, parent, project and source | Scope, acknowledged input, attempt, request, selected chain and result identity establish membership. Creation time can check consistency only |
| Order and manual choice | [Lifecycle](../../../src/extensions/lifecycle.ts) uses `laterCloudTurn`, `supersededPhase`, `applyCloudPhase` and `completeTerminalTime` | Preserve `selectedAt`, verified order and ancestry. Be conservative without a common sequence. Ancestry may order inputs without placing a phase after a manual choice |
| Stale observations and backfill | [Catalog](../../../src/extensions/desktop/cloud-client-data.ts), [records](../../../src/extensions/records.ts) and [projection](../../../src/runtime/board/authority/cloud-board.ts) | Preserve `updatedAt` freshness checks, conflict handling, conditional version writes and access generations. Missing time does not imply equality. One-second rereads, expiry and retries are scheduling controls |
| Archive | [Mutation protocol](../../../src/extensions/desktop/cloud-mutation.ts) requires real `turnId + endedAt`. The board also checks projection, version, access and write eligibility. Same input and time with a changed message passed `validateCloudChange` in isolation. A changed time failed | **An undated outcome alone cannot authorize archive.** A unit result cannot establish end-to-end eligibility. Keep it closed. A future proof must also bind message, branch and request or authoritative version, then recheck access, permissions, new input and waits immediately before dispatch |
| Presentation and sorting | [Catalog times](../../../src/extensions/cloud-directory.ts) and the board distinguish `recentReplyAt`, `updatedAt` and `confirmedAt` | An actual end time or sorting across sessions by end time requires the corresponding absolute time. Leave it absent otherwise. Preserve catalog sorting semantics. Never substitute creation, catalog or local observation time |

### Cost, minimal changes and field gaps

- [Counters](receipts/score.json) include setup and rereads for 88 samples per source. A recorded 168 catalog pages and 154 tree property reads on 0.9.83, 186 and 469 on 0.9.93, and 186 and 409 on 0.9.95. Each source entered `checking` 19 times on 0.9.95. Continuous trials used four local board reads including initialization, excluding the separate mock dispatch recheck. B, C, D, E, X, F and G used shared observations with zero incremental catalog or cloud calls offline. Continuous F requires one additional current-state read. CPU and native property counts for each rule deployed separately remain unknown.
- Each primary continuous run recorded two HTTP attempts, zero matching conversation endpoints and zero WebSockets. The native step measurement recorded zero HTTP and WebSocket attempts. Network namespaces had only loopback. Zero requests reached the external cloud. The daily probe only read available state. Logged native refetches came from the client.
- **Minimum repair order.** Start with both input-wait formats and approval vetoes across dated, undated and exact-detail paths in `cloud-activity.ts` and `desktop/cloud-loaded-activity.ts`. Reuse the existing nonterminal waiting state. In `desktop/cloud-stream.ts` and `cloud-bound-turns.ts`, remember unresolved handoffs and previous outputs for the attempt, reusing acknowledgments and selected-head rechecks. Idle cannot clear contradictory or missing proof. Only on this strong path study relaxing absent `is_complete`, `finish_details` and missing properties while keeping explicit failure and incomplete vetoes. Keep `MS`, invalidation and archive checks conservative.
- Then investigate whether a late first observation can cross a manual decision in `lifecycle.ts`. Align wait vetoes and message identity between `cloud-board.ts` and `cloud-mutation.ts`. Keep same-key backfill and targeted reads. Prioritize `question`, mock dispatch for `datedWait`, `clearedHandoff`, missing Work fields, same-ID updates vs siblings, old callbacks, unordered manual choices, same-time message replacement and access invalidation. No new management object, polling service or UI change is needed. This study integrated no prototypes.
- **Minimal help for field work.** The existing dedicated Linux profile had an empty `account/read`. Both prior isolated Mac logins had expired. Sign in to an existing dedicated test space with Chat and Work and designate two disposable conversations. Leave credentials in the client. Short and consecutive turns in each can test actual capture of `Dm → LT → selected reply → settlement`. A Work wait or observable async transfer followed by a page switch can test outstanding responsibility after closure and recovery of the same attempt after reconnect. If test permissions preclude approval or background work, retain that gap. Use independent task completion records or unresolved requests for labels. Production work awaits confirmation.

## Reproduction

Run from the repository root. `verify.py` uses Python 3 and Node to recompute statistics and ablations offline without attaching to a window. `replay.sh` uses the existing project `node_modules`, builds in a temporary checkout and removes it on exit. Rebuilds of `5bc08591` and `539e7e66` reproduced matrix and ordering receipts byte for byte. Pinned official instance runs also require the Linux RPM above, user and network namespaces, Xvfb and D-Bus. Compare sequence and flags across runs. Relative milliseconds depend on the host.

```sh
lab="$PWD/docs/research/chat-work-terminal-20261214"
(cd "$lab" && sha256sum --quiet -c SHA256SUMS)
python3 -B "$lab/verify.py"
node "$lab/score.mjs" | cmp - "$lab/receipts/score.json"
node "$lab/continuous.mjs" | cmp - "$lab/receipts/continuous.json"
for rev in 5bc08591 60c1a17f 1270c45a 57034ab7 458968dd d941cc5c d756ee69 539e7e66; do
    bash "$lab/replay.sh" "$rev" || break
done
node "$lab/renderer.mjs" | cmp - "$lab/receipts/renderer.json"
bash "$lab/replay.sh" 539e7e66 native
bash "$lab/replay.sh" 539e7e66 events
bash "$lab/replay.sh" 539e7e66 edges
```

Targeted regressions against the `539e7e66` build passed 148/148 with no skips. The [output](receipts/targeted-539e7e66.log) replaces synthetic identity fields in two test names with `[fixture]`. The build reported existing Vite module format warnings and succeeded. Startup timeouts, pilots and incomplete exports during harness development are excluded.

```sh
node --test dist/extensions/cloud-{activity,management}.test.js \
  dist/extensions/desktop/cloud-{client-data,loaded-activity,mutation,stream}.test.js \
  dist/runtime/board/authority/cloud-{client-board,ledger}.test.js \
  dist/runtime/board/cloud-observation.test.js
```

Real sampling is independent of these commands. Only on the authorized original host with the matching build, `node "$lab/observe.mjs" --read-existing 0` optionally reads existing state. Run from the compiled `5bc08591` root to reproduce the baseline classifier. The second argument is observation duration in seconds, capped at 240. `python3 -B "$lab/logs.py" --read-existing` extracts only known sample refetches. The first two records use the earlier probe schema. Later probes separate access checks. Live state can change. See [SHA256SUMS](SHA256SUMS) for file integrity.
