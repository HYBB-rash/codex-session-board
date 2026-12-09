import { errorText } from "../../error-text.js";
import { emptyRecord, type Phase, phaseIsFromTurn } from "../../extensions/activity.js";
import {
    type CloudActivity,
    type CloudTurnHint,
    cloudTime,
    isLoadedCloudActivity,
    type LoadedCloudActivity,
} from "../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    type CloudHistoryWindow,
    cloudReplyTime,
    sameCloudTime,
} from "../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import type { CardRecord } from "../../extensions/records.js";
import { cloudReadRateLimitMessage, createCloudReadCooldown } from "./cloud-read-cooldown.js";

interface ActivityPorts {
    history(archived: boolean, offset: number, observe?: true): Promise<CloudHistoryWindow>;
    read(id: ThreadId): Promise<CloudConversation | undefined>;
    current(): void;
    accept(row: CloudConversation): Promise<boolean>;
    loadedActivity?: {
        read(
            id: ThreadId,
            hint: CloudTurnHint,
            waitForTerminal?: true,
        ): Promise<CloudActivity | null>;
        readSubmitted?(id: ThreadId, draftId: string): Promise<CloudActivity | null>;
        accept(
            id: ThreadId,
            activity: LoadedCloudActivity,
            requireNewTurn?: true,
        ): Promise<boolean>;
    };
    writeTargets?(): Iterable<ThreadId>;
    published?(): void;
}

interface DetailBatch {
    rows: Map<ThreadId, CloudConversation>;
    sorting: ReadonlySet<ThreadId>;
    unfinished: ReadonlySet<ThreadId>;
    scan: "details" | "recent" | "full";
    remaining: number;
    recheckedRunning: boolean;
}

export const cloudHeadIntervalMs = 3500;
export const cloudOlderHistoryIntervalMs = 12000;
const detailInterval = 8000;
const detailBudget = 3;
const concurrentDetails = 2;
const runningRecheckDelay = 4000;
const runningReadGap = 2500;
const submittedLifetime = 120000;
const earlySubmissionRecheck = 3500;
const minimumRecheckAfterReply = 1000;

interface FollowedSubmission {
    expiresAt: number;
    hint: CloudTurnHint | undefined;
    draftId?: string;
    visibleOnly?: true;
    earlyRecheckAt?: number | null;
    loadedAt?: number;
    lastRow?: CloudConversation;
}

function hasLoadedCompletion(submission: FollowedSubmission | undefined, turnId: string) {
    return (
        submission?.loadedAt !== undefined &&
        submission.hint?.turnId === turnId &&
        submission.hint.terminal
    );
}

function awaitingFirstPhase(row: CloudConversation, submission: FollowedSubmission) {
    return !submission.visibleOnly && !submission.hint && !row.archived && !row.activity?.phase;
}

function pendingDraftPhase(submission: FollowedSubmission) {
    return submission.hint?.terminal !== true ? submission.draftId : undefined;
}

function draftPhaseHint(activity: CloudActivity | null, submission: FollowedSubmission) {
    const { hint, loadedAt } = submission;
    const phase = activity?.phase;
    if (!phase || !activity.turnId || (hint && hint.turnId !== activity.turnId)) return;
    if (loadedAt !== undefined && hint?.terminal === phase.terminal) return;
    return { turnId: activity.turnId, terminal: phase.terminal };
}

function matchesSubmission(row: CloudConversation, submission?: FollowedSubmission) {
    const hint = submission?.hint;
    if (!hint || row.archived) return true;
    const { activity } = row;
    return (
        activity?.turnId === hint.turnId &&
        activity.phase !== null &&
        (!hint.terminal ||
            (activity.phase.terminal && (activity.phase.at ?? 0) >= (submission.loadedAt ?? 0)))
    );
}

function summaryChanged(row: CloudConversation, previous?: CloudConversation) {
    return (
        !previous ||
        row.archived !== previous.archived ||
        !sameCloudTime(row.updatedAt, previous.updatedAt) ||
        row.title !== previous.title ||
        row.running !== previous.running ||
        row.projectId !== previous.projectId ||
        row.origin !== previous.origin
    );
}

function cardChanged(row: CloudConversation, previous?: CloudConversation) {
    return (
        summaryChanged(row, previous) ||
        row.activity?.turnId !== previous?.activity?.turnId ||
        row.activity?.phase?.key !== previous?.activity?.phase?.key ||
        row.activity?.replyAt !== previous?.activity?.replyAt
    );
}

function supersededPhase(
    activity: CloudActivity,
    phaseAt: number | null,
    latest: number,
    freshInput: boolean,
) {
    const observedAt = phaseAt ?? cloudTime(activity.promptAt);
    return (freshInput || activity.phase?.terminal) && observedAt !== null && observedAt < latest;
}

export function wasCloudRunning(
    record?: CardRecord,
): record is CardRecord & { state: "in_progress" } {
    return record?.state === "in_progress" && !record.manual;
}

export function observeCloudRecord(
    saved: CardRecord | undefined,
    activity: CloudActivity,
    since: number,
    now = Date.now() / 1000,
): CardRecord | undefined {
    const before = saved ?? emptyRecord;
    const { turnId, phase } = activity;
    const freshInput = turnId !== null && turnId !== before.inputKey;
    const freshPhase = phase !== null && phase.key !== before.phaseKey;
    const at = cloudTime(phase?.at);
    const latest = before.cloudPhaseAt ?? 0;
    if (supersededPhase(activity, at, latest, freshInput)) return undefined;
    const placement = cloudPlacement(before, activity, freshInput, since, now);
    if (freshPhase && phase.terminal && wasCloudRunning(before) && !placement) return undefined;
    const laterPhaseAt = at !== null && at <= now && at > latest;
    if (!freshInput && !freshPhase && !laterPhaseAt && !placement) return undefined;
    const next = {
        ...before,
        ...(freshInput && { inputKey: turnId, inputVersion: before.inputVersion + 1 }),
        ...(phase && { phaseKey: phase.key }),
        ...(laterPhaseAt && { cloudPhaseAt: at }),
        version: before.version + 1,
    };
    if (!placement) return next;
    const { deferred: _deferred, ...record } = next;
    return { ...record, state: placement.state, reason: placement.reason, manual: false };
}

function cloudPlacement(
    before: CardRecord,
    { phase, promptAt }: CloudActivity,
    freshInput: boolean,
    since: number,
    now: number,
) {
    if (!phase) return undefined;
    const observedAt = phase.at !== null && phase.at <= now ? phase.at : 0;
    if (phase.key === before.phaseKey)
        return wasCloudRunning(before) &&
            before.inputKey === phase.turnId &&
            phase.terminal &&
            observedAt > 0 &&
            before.cloudPhaseAt !== undefined &&
            observedAt >= before.cloudPhaseAt
            ? phase
            : undefined;
    return replacesCloudPlacement(before, phase, freshInput, since, observedAt, promptAt)
        ? phase
        : undefined;
}

function replacesCloudPlacement(
    before: CardRecord,
    phase: Phase,
    freshInput: boolean,
    since: number,
    observedAt: number,
    promptAt?: number,
) {
    const sameTurn =
        phaseIsFromTurn(before.phaseKey, phase.turnId) ||
        (!before.phaseKey && before.inputKey === phase.turnId);
    if (before.manual) return observedAt > (before.selectedAt ?? since) && (sameTurn || freshInput);
    if (!phase.terminal || sameTurn) return true;
    const startedAt = cloudTime(promptAt);
    const after = before.cloudPhaseAt ?? 0;
    if (wasCloudRunning(before) && after > 0 && startedAt !== null)
        return startedAt > after && startedAt <= observedAt;
    return observedAt >= since;
}

export function createCloudObservation(
    ports: ActivityPorts,
    since: number,
    clock = Date.now,
    cooldown = createCloudReadCooldown(clock),
) {
    const checked = new Map<ThreadId, number>();
    const changed = new Map<ThreadId, CloudConversation>();
    const running = new Set<ThreadId>();
    const submitted = new Map<ThreadId, FollowedSubmission>();
    let visibleConversation: ThreadId | undefined;
    const activeDetails = new Set<ThreadId>();
    const activeInspections = new Map<ThreadId, Promise<void>>();
    const applying = new Map<ThreadId, Promise<unknown>>();
    const pendingSubmissions = new Set<Promise<void>>();
    let initialHeadAt: number | undefined;
    let lastHeadRead: number | undefined;
    let nextHead = 0;
    let nextOlder = 0;
    let nextDetail = 0;
    let archivedOffset = 0;
    let olderActiveOffset: number | null = null;
    let scanArchiveNext = true;
    let currentBatch: DetailBatch | undefined;
    let pending: Promise<void> | undefined;
    let pendingHead: Promise<CloudHistoryWindow> | undefined;
    let pendingOlder: Promise<void> | undefined;
    let error: string | undefined;

    function queue(history: CloudConversation[], rows: ReadonlyMap<ThreadId, CloudConversation>) {
        for (const entry of history) {
            if (summaryChanged(entry, rows.get(entry.id))) changed.set(entry.id, entry);
            if (entry.running && !entry.archived) running.add(entry.id);
        }
    }

    function canReadDetails() {
        return !cooldown.paused() && activeDetails.size < concurrentDetails;
    }

    function detailSlotBusy(id: ThreadId) {
        return activeDetails.has(id) || activeDetails.size >= concurrentDetails;
    }

    function activityDetailDue(id: ThreadId, now: number) {
        const gap = running.has(id) ? runningReadGap : detailInterval;
        return !activeDetails.has(id) && !submitted.has(id) && now - (checked.get(id) ?? 0) >= gap;
    }

    async function readDetails(batch: DetailBatch, ids: ThreadId[]) {
        const scheduled = ids.map((id) => ({ id, lastCheck: checked.get(id) }));
        for (const { id, lastCheck } of scheduled) {
            if (!batch.remaining || !canReadDetails()) return;
            if (submitted.has(id) || activeDetails.has(id) || checked.get(id) !== lastCheck)
                continue;
            batch.remaining--;
            await checkDetail(id, clock(), batch.rows);
        }
    }

    function checkDetails(batch: DetailBatch) {
        if (pending || !canReadDetails() || !batch.remaining) return pending;
        const ids = pendingDetails(clock(), batch).slice(0, batch.remaining);
        if (!ids.length) return;
        pending = readDetails(batch, ids)
            .catch(observationFailure)
            .finally(() => {
                pending = undefined;
            });
        return pending;
    }

    function recheckRunning(now: number) {
        const batch = currentBatch;
        if (
            !canReadDetails() ||
            !batch ||
            batch.recheckedRunning ||
            now < nextDetail - runningRecheckDelay
        )
            return;
        const last = (id: ThreadId) => checked.get(id) ?? 0;
        const id = [...running]
            .filter((id) => checked.has(id) && activityDetailDue(id, now))
            .sort((a, b) => last(a) - last(b))[0];
        if (!id) return;
        batch.recheckedRunning = true;
        return checkDetail(id, now, batch.rows).catch(observationFailure);
    }

    function freshHead({ readStartedAt }: CloudHistoryWindow) {
        if (readStartedAt === undefined) return true;
        if (lastHeadRead !== undefined && readStartedAt <= lastHeadRead) return false;
        lastHeadRead = readStartedAt;
        return true;
    }

    function checkRecentChanges(batch: DetailBatch, rows: CloudConversation[]) {
        const now = clock();
        const ids = rows
            .filter((entry) => summaryChanged(entry, batch.rows.get(entry.id)))
            .map(({ id }) => id)
            .filter((id) => activityDetailDue(id, now))
            .sort((a, b) => (checked.get(a) ?? 0) - (checked.get(b) ?? 0));
        return readDetails(batch, ids);
    }

    async function acceptHead(head: CloudHistoryWindow) {
        ports.current();
        const batch = currentBatch;
        if (!batch) return;
        if (freshHead(head)) {
            queue(head.rows, batch.rows);
            olderActiveOffset =
                head.nextOffset === null ? null : (olderActiveOffset ?? head.nextOffset);
            const earlier = pending;
            await Promise.all([earlier, earlier && checkRecentChanges(batch, head.rows)]);
            if (batch === currentBatch) await checkDetails(batch);
        }
        const latest = currentBatch;
        if (latest?.scan === "full" && !cooldown.paused()) scanOlder(latest.rows);
    }

    function checkHead(now: number) {
        if (pendingHead || now < nextHead) return;
        nextHead = now + cloudHeadIntervalMs;
        pendingHead = Promise.resolve().then(() => ports.history(false, 0, true));
        return pendingHead
            .finally(() => {
                pendingHead = undefined;
            })
            .then(acceptHead)
            .catch(observationFailure);
    }

    function scanOlder(rows: ReadonlyMap<ThreadId, CloudConversation>) {
        const now = clock();
        if (pendingOlder || now < nextOlder) return;
        nextOlder = now + cloudOlderHistoryIntervalMs;
        pendingOlder = checkOlderHistory(rows)
            .catch(observationFailure)
            .finally(() => {
                pendingOlder = undefined;
            });
    }

    function advanceOlder(archived: boolean, activeOffset: number | null, next: number | null) {
        if (archived) archivedOffset = next ?? 0;
        else if (olderActiveOffset === activeOffset) olderActiveOffset = next;
    }

    async function checkOlderHistory(rows: ReadonlyMap<ThreadId, CloudConversation>) {
        const activeOffset = olderActiveOffset;
        const archived = scanArchiveNext || activeOffset === null;
        scanArchiveNext = !archived;
        try {
            const page = await ports.history(
                archived,
                archived ? archivedOffset : (activeOffset ?? 0),
                true,
            );
            ports.current();
            queue(page.rows, rows);
            advanceOlder(archived, activeOffset, page.nextOffset);
        } catch (failure) {
            ports.current();
            if (isCloudRateLimited(failure)) throw failure;
            advanceOlder(archived, activeOffset, null);
            error = "部分云端历史变动暂不可读";
        }
    }

    function publishDetail(
        row: CloudConversation,
        previous: CloudConversation | undefined,
        submission: FollowedSubmission | undefined,
    ) {
        const changed = cardChanged(row, previous ?? submission?.lastRow);
        if (submission) {
            submission.lastRow = row;
            const phase = row.activity?.phase;
            if (submission.draftId && phase)
                submission.hint = { turnId: phase.turnId, terminal: phase.terminal };
            if (
                !awaitingFirstPhase(row, submission) &&
                (!pendingDraftPhase(submission) || row.archived) &&
                submitted.get(row.id) === submission &&
                submitted.delete(row.id)
            ) {
                ports.published?.();
                return;
            }
        }
        if (changed) ports.published?.();
    }

    function confirmSubmission(
        row: CloudConversation | undefined,
        requested: FollowedSubmission | undefined,
        latest: FollowedSubmission | undefined,
        startedAt: number,
    ): row is CloudConversation {
        if (!row) return false;
        const matches = matchesSubmission(row, latest);
        if (
            requested === latest &&
            latest &&
            latest.earlyRecheckAt === undefined &&
            (awaitingFirstPhase(row, latest) || (!matches && latest.hint?.terminal === false))
        )
            latest.earlyRecheckAt = Math.max(
                startedAt + earlySubmissionRecheck,
                clock() + minimumRecheckAfterReply,
            );
        return matches;
    }

    function publishLoadedPhase(id: ThreadId, submission: FollowedSubmission, at: number) {
        submission.loadedAt = at;
        checked.set(id, clock());
        if (submission.hint?.terminal) running.delete(id);
        else running.add(id);
        ports.published?.();
    }

    async function applyObservation<Result>(id: ThreadId, apply: () => Promise<Result>) {
        const earlier = applying.get(id);
        const pending = earlier ? earlier.then(apply, apply) : apply();
        applying.set(id, pending);
        try {
            return await pending;
        } finally {
            if (applying.get(id) === pending) applying.delete(id);
        }
    }

    function acceptLoadedActivity(id: ThreadId, submission?: FollowedSubmission) {
        const port = ports.loadedActivity;
        if (!port || !submission) return;
        const draftId = pendingDraftPhase(submission);
        const { hint, loadedAt } = submission;
        const read = draftId
            ? port.readSubmitted?.(id, draftId)
            : hint && loadedAt === undefined && port.read(id, hint);
        if (!read) return;
        return read
            .catch(() => null)
            .then((activity) =>
                applyObservation(id, async () => {
                    ports.current();
                    const observed = draftId ? draftPhaseHint(activity, submission) : hint;
                    if (
                        submitted.get(id) !== submission ||
                        !observed ||
                        !isLoadedCloudActivity(activity, observed)
                    )
                        return false;
                    if (!(await port.accept(id, activity)) || submitted.get(id) !== submission)
                        return false;
                    submission.hint = observed;
                    publishLoadedPhase(id, submission, activity.phase.at);
                    return true;
                }),
            );
    }

    function pendingTerminalTurn(id: ThreadId) {
        const latest = submitted.get(id);
        return latest?.hint?.terminal && latest.loadedAt === undefined
            ? latest.hint.turnId
            : undefined;
    }

    function currentInspection(id: ThreadId, turnId: string, previous?: FollowedSubmission) {
        return submitted.get(id) === previous || pendingTerminalTurn(id) === turnId;
    }

    function inspectLoadedCompletion(id: ThreadId, turnId: string, previouslyRunning?: true) {
        const port = ports.loadedActivity;
        const inFlight = activeInspections.get(id);
        if (!port || inFlight || activeInspections.size >= concurrentDetails) return inFlight;
        const previous = submitted.get(id);
        if (hasLoadedCompletion(previous, turnId)) return;
        const hint = { turnId, terminal: true };
        const pending = port
            .read(id, hint, previouslyRunning)
            .then(async (activity) => {
                if (!isLoadedCloudActivity(activity, hint)) return;
                await applyObservation(id, async () => {
                    ports.current();
                    if (!currentInspection(id, turnId, previous)) return;
                    const knownTurn = previouslyRunning || pendingTerminalTurn(id) === turnId;
                    if (
                        !(await port.accept(id, activity, knownTurn ? undefined : true)) ||
                        !currentInspection(id, turnId, previous)
                    )
                        return;
                    const submission = { expiresAt: clock() + submittedLifetime, hint };
                    submitted.set(id, submission);
                    publishLoadedPhase(id, submission, activity.phase.at);
                });
            })
            .finally(() => {
                activeInspections.delete(id);
                resumeTerminalRead(id, turnId, previouslyRunning);
            });
        activeInspections.set(id, pending);
        return pending;
    }

    function resumeTerminalRead(id: ThreadId, inspectedTurnId: string, waitedForTerminal?: true) {
        const turnId = pendingTerminalTurn(id);
        if (!turnId) return;
        if ((turnId !== inspectedTurnId || !waitedForTerminal) && detailSlotBusy(id))
            void inspectLoadedCompletion(id, turnId, true)?.catch(() => {});
        else void runSubmissions();
    }

    async function checkLoadedActivity(
        id: ThreadId,
        submission: FollowedSubmission | undefined,
        reading: Promise<boolean>,
    ) {
        if (await reading) return true;
        await activeInspections.get(id)?.catch(() => {});
        const latest = submitted.get(id);
        if (latest === submission) return false;
        if (latest?.hint?.terminal && latest.loadedAt !== undefined) return true;
        return (await acceptLoadedActivity(id, latest)) ?? false;
    }

    async function checkExactDetail(
        id: ThreadId,
        now: number,
        rows?: Map<ThreadId, CloudConversation>,
    ) {
        const requested = changed.get(id);
        const requestedSubmission = submitted.get(id);
        const row = await ports.read(id);
        await applyObservation(id, async () => {
            ports.current();
            const submission = submitted.get(id);
            if (
                !confirmSubmission(row, requestedSubmission, submission, now) ||
                !(await ports.accept(row))
            )
                return;
            checked.set(id, clock());
            const previous = rows?.get(id);
            rows?.set(id, row);
            const newer = changed.get(id);
            if (!newer || newer === requested || !summaryChanged(newer, row)) changed.delete(id);
            if (row.running && !row.archived) running.add(id);
            else running.delete(id);
            publishDetail(row, previous, submission);
        });
    }

    async function checkDetail(id: ThreadId, now: number, rows?: Map<ThreadId, CloudConversation>) {
        ports.current();
        activeDetails.add(id);
        checked.set(id, now);
        const submission = submitted.get(id);
        try {
            const loaded = acceptLoadedActivity(id, submission);
            if (loaded && (await checkLoadedActivity(id, submission, loaded))) return;
            if (!cooldown.paused()) await checkExactDetail(id, now, rows);
        } catch (failure) {
            ports.current();
            if (isCloudRateLimited(failure)) observationFailure(failure);
            else error = "部分云端会话状态暂不可读";
        } finally {
            activeDetails.delete(id);
        }
    }

    function submittedTargets(now: number, slots: number) {
        for (const [id, { expiresAt }] of submitted) if (expiresAt <= now) submitted.delete(id);
        return [...submitted]
            .filter(
                ([id, submission]) =>
                    !activeDetails.has(id) &&
                    !activeInspections.has(id) &&
                    (!cooldown.paused() || (ports.loadedActivity && canReadLoaded(submission))) &&
                    now >= (submission.earlyRecheckAt ?? (checked.get(id) ?? 0) + detailInterval),
            )
            .slice(0, slots)
            .map(([id]) => id);
    }

    function canReadLoaded(submission: FollowedSubmission) {
        return pendingDraftPhase(submission)
            ? ports.loadedActivity?.readSubmitted !== undefined
            : submission.hint !== undefined && submission.loadedAt === undefined;
    }

    function pendingDetails(now: number, { rows, sorting, unfinished }: DetailBatch) {
        const last = (id: ThreadId) => checked.get(id) ?? 0;
        const tracked = new Set([...(ports.writeTargets?.() ?? []), ...running, ...unfinished]);
        const activity = new Set([...submitted.keys(), ...tracked, ...changed.keys()]);
        const top = [...activity]
            .filter((id) => activityDetailDue(id, now))
            .sort((a, b) => last(a) - last(b));
        const firstTracked = top.findIndex((id) => tracked.has(id));
        if (firstTracked > 0) top.unshift(...top.splice(firstTracked, 1));
        const history = [...sorting]
            .filter(
                (id) =>
                    !activity.has(id) &&
                    !activeDetails.has(id) &&
                    cloudReplyTime(rows.get(id)) === undefined &&
                    now - last(id) >= 60000,
            )
            .sort((a, b) => last(a) - last(b));
        const reserved =
            history.length > 0 && top.length >= detailBudget ? detailBudget - 1 : detailBudget;
        return [...top.slice(0, reserved), ...history].slice(0, detailBudget);
    }

    function indexCatalog(rows: CloudConversation[]) {
        const indexed = new Map<ThreadId, CloudConversation>();
        for (const row of rows) {
            indexed.set(row.id, row);
            if (row.archived) continue;
            if (row.running) running.add(row.id);
            if (!checked.has(row.id) && !changed.has(row.id) && (row.updatedAt ?? 0) >= since)
                changed.set(row.id, row);
        }
        return indexed;
    }

    function observationFailure(failure: unknown) {
        if (isCloudRateLimited(failure)) {
            if (cooldown.pauseAfter(failure)) ports.published?.();
        } else {
            error = errorText(failure);
        }
    }

    function checkSubmission(id: ThreadId) {
        const submission = submitted.get(id);
        if (typeof submission?.earlyRecheckAt === "number") submission.earlyRecheckAt = null;
        const pending = checkDetail(id, clock())
            .catch(observationFailure)
            .finally(() => {
                pendingSubmissions.delete(pending);
            });
        pendingSubmissions.add(pending);
    }

    async function runSubmissions() {
        const slots = concurrentDetails - activeDetails.size;
        if (slots > 0) {
            for (const id of submittedTargets(clock(), slots)) checkSubmission(id);
        }
        await Promise.all(pendingSubmissions);
    }

    async function pollBackground(
        rows: CloudConversation[],
        sorting: ReadonlySet<ThreadId>,
        unfinished: ReadonlySet<ThreadId>,
        scan: DetailBatch["scan"],
    ) {
        if (cooldown.paused()) return pending;
        if (scan === "recent" && initialHeadAt !== undefined)
            nextHead = Math.max(nextHead, initialHeadAt + cloudHeadIntervalMs);
        initialHeadAt = undefined;
        const now = clock();
        if (pending || now < nextDetail) {
            if (scan !== "details") void checkHead(now);
            return recheckRunning(now) ?? pending;
        }
        nextDetail = now + detailInterval;
        error = undefined;
        const batch = {
            rows: indexCatalog(rows),
            sorting,
            unfinished,
            scan,
            remaining: detailBudget,
            recheckedRunning: false,
        };
        currentBatch = batch;
        const head = scan === "details" ? undefined : checkHead(now);
        await checkDetails(batch);
        await head;
        await pendingOlder;
    }

    return {
        error: () => (cooldown.paused() ? cloudReadRateLimitMessage : error),
        inspectLoadedCompletion,
        followVisibleConversation(id?: ThreadId) {
            if (
                visibleConversation !== id &&
                visibleConversation &&
                submitted.get(visibleConversation)?.visibleOnly
            )
                submitted.delete(visibleConversation);
            visibleConversation = id;
            if (!id || submitted.has(id)) return;
            submitted.set(id, {
                expiresAt: clock() + submittedLifetime,
                hint: undefined,
                visibleOnly: true,
            });
            void runSubmissions();
        },
        followSubmission(id: ThreadId, hint?: CloudTurnHint, draftId?: string) {
            const existing = submitted.get(id);
            const previous = existing?.hint;
            if (
                existing &&
                !existing.visibleOnly &&
                (!hint ||
                    (previous?.turnId === hint.turnId && (previous.terminal || !hint.terminal)))
            )
                return false;
            submitted.set(id, {
                expiresAt: clock() + submittedLifetime,
                hint,
                ...(draftId && { draftId }),
            });
            if (hint || draftId || existing?.visibleOnly) checked.delete(id);
            if (hint?.terminal && detailSlotBusy(id))
                void inspectLoadedCompletion(id, hint.turnId, true)?.catch(() => {});
            void runSubmissions();
            return true;
        },
        runSubmissions,
        seedHistoryHead(page: CloudHistoryWindow) {
            initialHeadAt = clock();
            olderActiveOffset = page.nextOffset;
            const batch = currentBatch;
            if (!batch) return;
            const missing = page.rows.filter(({ id }) => !batch.rows.has(id));
            for (const [id, row] of indexCatalog(missing)) batch.rows.set(id, row);
        },
        async run(
            rows: CloudConversation[],
            sorting: ReadonlySet<ThreadId>,
            unfinished: ReadonlySet<ThreadId> = new Set(),
            scan: DetailBatch["scan"] = "full",
        ) {
            await Promise.all([runSubmissions(), pollBackground(rows, sorting, unfinished, scan)]);
        },
    };
}
