import { errorText } from "../../error-text.js";
import {
    type CloudActivity,
    type CloudTurnHint,
    expiredCloudEvidenceMessage,
    isLoadedCloudActivity,
    type LoadedCloudActivity,
} from "../../extensions/cloud-activity.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import { cloudReadRateLimitMessage, createCloudReadCooldown } from "./cloud-read-cooldown.js";

interface ActivityPorts {
    current(): void;
    loadedActivity: {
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
    recheck?(id: ThreadId, turnId: string): Promise<void> | undefined;
    directoryRead?(): Promise<void> | undefined;
    published?(): void;
}

const detailInterval = 8000;
const concurrentDetails = 2;
const submittedLifetime = 120000;
interface FollowedSubmission {
    expiresAt: number;
    hint: CloudTurnHint | undefined;
    draftId?: string;
    nativeAssignment?: true;
    loaded?: true;
}

function nextSubmission(
    existing: FollowedSubmission | undefined,
    hint: CloudTurnHint | undefined,
    draftId: string | undefined,
    now: number,
): FollowedSubmission | undefined {
    const previous = existing?.hint;
    if (existing && !hint) {
        if (!draftId || existing.loaded || previous?.terminal || existing.draftId) return;
        hint = previous;
    } else if (hint && previous?.turnId === hint.turnId && (previous.terminal || !hint.terminal))
        return;
    if (!previous && !hint?.terminal) draftId ??= existing?.draftId;
    return { expiresAt: now + submittedLifetime, hint, ...(draftId && { draftId }) };
}

function hasLoadedCompletion(submission: FollowedSubmission | undefined, turnId: string) {
    return (
        submission?.loaded === true &&
        submission.hint?.turnId === turnId &&
        submission.hint.terminal
    );
}

function pendingDraftPhase(submission: FollowedSubmission) {
    return submission.hint?.terminal !== true ? submission.draftId : undefined;
}

function draftPhaseHint(activity: CloudActivity | null, submission: FollowedSubmission) {
    const { hint, loaded } = submission;
    const phase = activity?.phase;
    if (!phase || !activity.turnId || (hint && hint.turnId !== activity.turnId)) return;
    if (loaded === true && hint?.terminal === phase.terminal) return;
    return { turnId: activity.turnId, terminal: phase.terminal };
}

export function createCloudObservation(
    ports: ActivityPorts,
    clock = Date.now,
    cooldown = createCloudReadCooldown(clock),
) {
    const checked = new Map<ThreadId, number>();
    const submitted = new Map<ThreadId, FollowedSubmission>();
    const readingTurns = new Map<string, Promise<CloudActivity | null>>();
    const activeDetails = new Set<ThreadId>();
    const activeInspections = new Map<ThreadId, Promise<void>>();
    const applying = new Map<ThreadId, Promise<unknown>>();
    const pendingSubmissions = new Set<Promise<void>>();
    const retryingDrafts = new Set<Promise<boolean>>();
    let error: string | undefined;

    function detailSlotBusy(id: ThreadId) {
        return activeDetails.has(id) || activeDetails.size >= concurrentDetails;
    }

    function publishLoadedPhase(id: ThreadId, submission: FollowedSubmission) {
        submission.loaded = true;
        checked.set(id, clock());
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

    function readTurn(id: ThreadId, hint: CloudTurnHint, wait?: true) {
        const key = JSON.stringify([id, hint.turnId, hint.terminal]);
        const existing = readingTurns.get(key);
        if (existing) return existing;
        const pending = readOnce(id, hint, wait).finally(() => readingTurns.delete(key));
        readingTurns.set(key, pending);
        return pending;
    }

    async function readOnce(id: ThreadId, hint: CloudTurnHint, wait?: true) {
        const result = await ports.loadedActivity.read(id, hint, wait);
        if (hint.terminal && !result && !hasLoadedCompletion(submitted.get(id), hint.turnId)) {
            ports.current();
            await ports.recheck?.(id, hint.turnId);
        }
        return result;
    }

    function acceptLoadedActivity(id: ThreadId, submission?: FollowedSubmission) {
        const port = ports.loadedActivity;
        if (!submission) return;
        const draftId = pendingDraftPhase(submission);
        const { hint, loaded: confirmed } = submission;
        const read = draftId
            ? port.readSubmitted?.(id, draftId)
            : hint && !confirmed && readTurn(id, hint);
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
                    publishLoadedPhase(id, submission);
                    return true;
                }),
            );
    }

    function pendingTerminalTurn(id: ThreadId) {
        const latest = submitted.get(id);
        return latest?.hint?.terminal && latest.loaded === undefined
            ? latest.hint.turnId
            : undefined;
    }

    function currentInspection(id: ThreadId, turnId: string, previous?: FollowedSubmission) {
        if (hasLoadedCompletion(submitted.get(id), turnId)) return false;
        return submitted.get(id) === previous || pendingTerminalTurn(id) === turnId;
    }

    function inspectLoadedCompletion(id: ThreadId, turnId: string, previouslyRunning?: true) {
        const port = ports.loadedActivity;
        const inFlight = activeInspections.get(id);
        if (inFlight || activeInspections.size >= concurrentDetails) return inFlight;
        const previous = submitted.get(id);
        if (hasLoadedCompletion(previous, turnId)) return;
        const hint = { turnId, terminal: true };
        const pending = readTurn(id, hint, previouslyRunning)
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
                    publishLoadedPhase(id, submission);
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

    async function recheckDraft(id: ThreadId, submission: FollowedSubmission) {
        await ports.directoryRead?.();
        ports.current();
        if (submitted.get(id) !== submission) return false;
        return (await acceptLoadedActivity(id, submission)) ?? false;
    }

    async function checkLoadedActivity(
        id: ThreadId,
        submission: FollowedSubmission | undefined,
        reading: Promise<boolean>,
    ) {
        const applied = await reading.catch((failure: unknown) => {
            if (
                (!submission?.draftId && !submission?.nativeAssignment) ||
                !errorText(failure).endsWith(expiredCloudEvidenceMessage)
            )
                throw failure;
            const retry = recheckDraft(id, submission);
            retryingDrafts.add(retry);
            return retry.finally(() => retryingDrafts.delete(retry));
        });
        if (applied) return true;
        await activeInspections.get(id)?.catch(() => {});
        const latest = submitted.get(id);
        if (latest === submission) return false;
        if (latest?.hint?.terminal && latest.loaded === true) return true;
        return (await acceptLoadedActivity(id, latest)) ?? false;
    }

    async function checkDetail(id: ThreadId, now: number) {
        ports.current();
        activeDetails.add(id);
        checked.set(id, now);
        const submission = submitted.get(id);
        try {
            const loaded = acceptLoadedActivity(id, submission);
            if (loaded) await checkLoadedActivity(id, submission, loaded);
        } catch (failure) {
            ports.current();
            if (isCloudRateLimited(failure)) observationFailure(failure);
            else error = cloudIssue.statusUnknown;
        } finally {
            activeDetails.delete(id);
        }
    }

    function submittedTargets(now: number, slots: number) {
        for (const [id, { expiresAt }] of submitted)
            if (expiresAt <= now) {
                submitted.delete(id);
                checked.delete(id);
            }
        return [...submitted]
            .filter(
                ([id, submission]) =>
                    !activeDetails.has(id) &&
                    !activeInspections.has(id) &&
                    canReadLoaded(submission) &&
                    now >= (checked.get(id) ?? 0) + detailInterval,
            )
            .slice(0, slots)
            .map(([id]) => id);
    }

    function canReadLoaded(submission: FollowedSubmission) {
        return pendingDraftPhase(submission)
            ? ports.loadedActivity.readSubmitted !== undefined
            : submission.hint !== undefined && submission.loaded === undefined;
    }

    function observationFailure(failure: unknown) {
        if (isCloudRateLimited(failure)) {
            if (cooldown.pauseAfter(failure)) ports.published?.();
        } else {
            error = errorText(failure);
        }
    }

    function checkSubmission(id: ThreadId) {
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

    function follow(id: ThreadId, next: FollowedSubmission) {
        submitted.set(id, next);
        checked.delete(id);
        if (next.hint?.terminal && detailSlotBusy(id))
            void inspectLoadedCompletion(id, next.hint.turnId, true)?.catch(() => {});
        void runSubmissions();
        return true;
    }

    return {
        error: () => (cooldown.paused() ? cloudReadRateLimitMessage : error),
        inspectLoadedCompletion,
        confirmed(id: ThreadId, turnId: string) {
            const previous = submitted.get(id);
            if (
                !previous ||
                previous.hint?.turnId !== turnId ||
                hasLoadedCompletion(previous, turnId)
            )
                return;
            submitted.set(id, {
                expiresAt: previous.expiresAt,
                hint: { turnId, terminal: true },
                loaded: true,
            });
        },
        followSubmission(id: ThreadId, hint?: CloudTurnHint, draftId?: string) {
            const next = nextSubmission(submitted.get(id), hint, draftId, clock());
            return next ? follow(id, next) : false;
        },
        followNativeAssignment(id: ThreadId, turnId: string) {
            const previous = submitted.get(id);
            if (
                previous?.loaded ||
                previous?.draftId ||
                previous?.nativeAssignment ||
                previous?.hint?.terminal ||
                (previous?.hint && previous.hint.turnId !== turnId)
            )
                return false;
            return follow(id, {
                expiresAt: clock() + submittedLifetime,
                nativeAssignment: true,
                hint: { turnId, terminal: false },
            });
        },
        draftRecheck: () => (retryingDrafts.size ? Promise.allSettled(retryingDrafts) : undefined),
        runSubmissions,
    };
}
