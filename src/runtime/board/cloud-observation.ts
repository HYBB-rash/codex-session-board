import { errorText } from "../../error-text.js";
import {
    type CloudActivity,
    type CloudTurnHint,
    isLoadedCloudActivity,
    type LoadedCloudActivity,
} from "../../extensions/cloud-activity.js";
import { type CloudConversation, sameCloudTime } from "../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import { cloudReadRateLimitMessage, createCloudReadCooldown } from "./cloud-read-cooldown.js";

interface ActivityPorts {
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
    published?(): void;
}

const detailInterval = 8000;
const concurrentDetails = 2;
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
    return (
        !submission.visibleOnly &&
        !submission.hint &&
        !row.archived &&
        !row.activity?.phase &&
        row.activity?.unattributedInterruptionAt === undefined
    );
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
    if (activity?.turnId !== hint.turnId) return false;
    if (activity.unattributedInterruptionAt !== undefined)
        return !hint.terminal || submission.loadedAt === undefined;
    return (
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
        row.activity?.unattributedInterruptionAt !==
            previous?.activity?.unattributedInterruptionAt ||
        row.activity?.replyAt !== previous?.activity?.replyAt
    );
}

export function createCloudObservation(
    ports: ActivityPorts,
    clock = Date.now,
    cooldown = createCloudReadCooldown(clock),
) {
    const checked = new Map<ThreadId, number>();
    const changed = new Map<ThreadId, CloudConversation>();
    const running = new Set<ThreadId>();
    const submitted = new Map<ThreadId, FollowedSubmission>();
    const activeDetails = new Set<ThreadId>();
    const activeInspections = new Map<ThreadId, Promise<void>>();
    const applying = new Map<ThreadId, Promise<unknown>>();
    const pendingSubmissions = new Set<Promise<void>>();
    let error: string | undefined;

    function detailSlotBusy(id: ThreadId) {
        return activeDetails.has(id) || activeDetails.size >= concurrentDetails;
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

    return {
        error: () => (cooldown.paused() ? cloudReadRateLimitMessage : error),
        inspectLoadedCompletion,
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
    };
}
