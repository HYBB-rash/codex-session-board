import { serviceEditIssue } from "../i18n/wire/serviceEdit.js";
import { object, sameJsonValue } from "../object.js";
import {
    emptyRecord,
    isExecutionPhase,
    legacyInterruption,
    type Phase,
    phaseIsFromTurn,
} from "./activity.js";
import {
    type CloudActivity,
    cloudTerminalMessage,
    cloudTime,
    isCloudWait,
    isLoadedCloudActivity,
    isUndatedCloudCompletion,
    runningCloudPhase,
    validCloudRetry,
} from "./cloud-activity.js";
import { additionalRequests, answersRequests, validRequests } from "./cloud-requests.js";
import { hostId, isUuid } from "./desktop/identity.js";
import type { BoardState } from "./placement.js";
import type { CardRecord } from "./records.js";
import { type CloudState, isCloudState, type SessionIntent } from "./session-intent.js";

function sameWaitingMessage(wait: Phase, terminal: Phase) {
    const reply = cloudTerminalMessage(terminal);
    return (
        reply &&
        wait.state === "blocked" &&
        !wait.terminal &&
        ["approval", "input"].some(
            (kind) =>
                wait.key === JSON.stringify([terminal.turnId, "blocked", ["waiting", kind, reply]]),
        )
    );
}

function newRequests(before: CardRecord, activity: CloudActivity) {
    const previous =
        before.execution?.turnId === activity.turnId ? before.cloudRequests : undefined;
    return additionalRequests(previous, activity.requests);
}

function withCloudRequests(before: CardRecord, activity: CloudActivity | null): CardRecord {
    const phase = activity?.phase;
    if (!phase) return before;
    const { cloudRequests, ...record } = before;
    if (phase.terminal) return record;
    const retained = before.execution?.turnId === phase.turnId ? cloudRequests : undefined;
    const requests = [...(retained ?? []), ...newRequests(before, activity)];
    return requests.length ? { ...record, cloudRequests: requests } : record;
}

function contradictsRequests(
    phase: Phase,
    activity: CloudActivity,
    before: CardRecord,
    previous: Phase,
) {
    if (sameWaitingMessage(previous, phase)) return true;
    if (phase.state === "blocked") {
        return (
            !phase.terminal &&
            previous.state === "in_progress" &&
            !!before.cloudRequests &&
            newRequests(before, activity).length === 0
        );
    }
    if (before.cloudRequests) return !answersRequests(before.cloudRequests, activity.responses);
    return previous.state === "blocked" && !activity.resolvedRequests?.includes(previous.key);
}

function retryOrder(before: CardRecord, activity: CloudActivity, phase: Phase) {
    const { retry, promptAt } = activity;
    const prior = before.cloudRetry;
    const saved = before.execution;
    if (!retry) {
        if (prior && !saved?.terminal && saved?.turnId === phase.turnId) return "stale";
        return "current";
    }
    if (
        !validCloudRetry(retry, phase.turnId) ||
        !saved ||
        saved.turnId !== phase.turnId ||
        before.inputKey !== phase.turnId ||
        !promptAt ||
        before.cloudInputAt !== promptAt ||
        retry.previous === cloudTerminalMessage(phase)
    )
        return "stale";
    if (sameJsonValue(prior, retry)) return "current";
    if (prior && (prior.request === retry.request || prior.attempt === retry.attempt))
        return "stale";
    if (
        before.cloudRequests ||
        before.cloudHandoffTurn ||
        retry.previous !== cloudTerminalMessage(saved) ||
        (phase.terminal && phase.at !== null && saved.at !== null && phase.at < saved.at)
    )
        return "stale";
    return "next";
}

function staleCloudExecution(phase: Phase, activity: CloudActivity, before: CardRecord): boolean {
    const order = retryOrder(before, activity, phase);
    if (order !== "current") return order === "stale";
    const previous = before.execution;
    if (!previous || previous.turnId !== phase.turnId) return false;
    if (!previous.terminal) return contradictsRequests(phase, activity, before, previous);
    if (!phase.terminal) return !sameWaitingMessage(phase, previous);
    const message = cloudTerminalMessage(previous);
    if (message && message !== cloudTerminalMessage(phase)) return true;
    return previous.at !== null && (phase.at === null || phase.at < previous.at);
}

function scopedHostPhase(phase: Phase, previous?: Phase) {
    const origin = phase.observedOn;
    const saved = previous?.observedOn;
    return !!(
        origin &&
        /^[0-9a-f]{64}$/.test(origin.scope) &&
        isUuid(origin.ledger) &&
        isUuid(origin.thread) &&
        isUuid(origin.visit) &&
        isUuid(origin.epoch) &&
        hostId(origin.route) &&
        (!saved ||
            (origin.scope === saved.scope &&
                origin.ledger === saved.ledger &&
                origin.thread === saved.thread))
    );
}

export function canUseHostPhase(
    phase: Phase,
    current: CardRecord,
    orderedTurns: readonly string[],
    currentHead = false,
) {
    if (
        orderedTurns[0] !== phase.turnId ||
        (phase.terminal && !phase.termination) ||
        (currentHead === true &&
            (!isExecutionPhase(phase) || !scopedHostPhase(phase, current.execution))) ||
        new Set(orderedTurns).size !== orderedTurns.length
    )
        return false;
    const previous = current.execution;
    if (previous?.turnId === phase.turnId) return compatiblePhase(current, previous, phase);
    if (currentHead === true) return true;
    return previous
        ? orderedTurns.indexOf(previous.turnId) > 0
        : !phase.terminal || current.decision !== "defer";
}

function compatiblePhase(current: CardRecord, previous: Phase, phase: Phase) {
    if (!previous.terminal) return true;
    if (!phase.terminal) return false;
    if (previous.key === phase.key) return true;
    if (previous.termination === "interrupted" && phase.termination === "user-stop") return true;
    if (previous.termination) return false;
    return (
        previous.key === JSON.stringify([previous.turnId, previous.state, []]) &&
        (previous.state === phase.state ||
            (legacyInterruption(previous) &&
                phase.termination === "completed" &&
                current.pendingPhaseKey === undefined &&
                (current.phaseKey === undefined || current.phaseKey === previous.key) &&
                (current.manualTurnId === undefined || current.manualTurnId === phase.turnId) &&
                phase.correction?.version === current.version &&
                phase.correction.input === current.inputKey))
    );
}

export function observeHostPhase(
    current: CardRecord,
    phase: Phase,
    orderedTurns: readonly string[],
): CardRecord | undefined {
    if (!canUseHostPhase(phase, current, orderedTurns) || current.execution?.key === phase.key)
        return;
    if (current.execution?.terminal && current.execution.turnId === phase.turnId)
        return { ...current, phaseKey: phase.key, execution: phase };
    return executionRecord({ ...current, phaseKey: phase.key }, phase);
}

export type LifecycleState = Phase["state"] | "deferred";

function hostDeferral(record: CardRecord) {
    return record.decision === "defer" || record.legacyPlacement === "deferred";
}

function deferredTurn(record: CardRecord) {
    if (record.execution?.terminal === false) return;
    return record.execution?.turnId ?? record.manualTurnId;
}

export function hostAttention(record: CardRecord, phase: Phase): LifecycleState {
    if (phase.terminal && hostDeferral(record) && deferredTurn(record) === phase.turnId)
        return "deferred";
    return phase.state;
}

function observeHostHead(current: CardRecord, phase: Phase, orderedTurns: readonly string[]) {
    if (!canUseHostPhase(phase, current, orderedTurns, true)) return current;
    const anchor = deferredTurn(current);
    const takeover = hostDeferral(current) && (anchor ? anchor !== phase.turnId : !phase.terminal);
    const stop = phase.termination === "user-stop" && current.execution?.key !== phase.key;
    if (!takeover && !stop) return current;
    const next = { ...current, phaseKey: phase.key, execution: phase };
    if (hostDeferral(current) && anchor === phase.turnId) return next;
    return executionRecord(next, phase);
}

export function lifecycleState(record: CardRecord, historical = false): LifecycleState | null {
    const execution = record.execution?.state;
    if (record.decision === "defer" && (!record.execution || record.execution.terminal))
        return "deferred";
    if (execution === "in_progress" || execution === "blocked") return execution;
    if (execution) return execution;
    switch (record.legacyPlacement) {
        case "deferred":
            return "deferred";
        case "review":
        case "unknown":
        case "completed":
            return "review";
        default:
            return historical ? "review" : null;
    }
}

export function executionRecord(record: CardRecord, execution: Phase): CardRecord {
    const {
        cloudChoice: _cloudChoice,
        legacyPlacement: _legacyPlacement,
        reason: _reason,
        decision: _decision,
        deferred: _deferred,
        manualTurnId: _manualTurnId,
        ...previous
    } = record;
    return { ...previous, execution, manual: false };
}

export type EditEvidence = Phase | "busy" | "unverified";

function replaceDeferralReason(
    before: CardRecord,
    scope: string,
    reason: unknown,
    eligible: boolean,
): CardRecord {
    if (!eligible) throw new Error(serviceEditIssue.expired);
    if (typeof reason !== "string" || [...reason].length > 2000)
        throw new Error(serviceEditIssue.validReason);
    const { deferred, ...record } = before;
    const sectionVersion = deferred?.sectionVersion ?? scope;
    const text = reason.trim();
    return text ? { ...record, deferred: { sectionVersion, reason: text } } : record;
}

export function applySessionIntent(
    record: CardRecord,
    intent: SessionIntent,
    evidence: EditEvidence,
    scope: string,
    reason?: string,
    now = Date.now() / 1000,
): CardRecord {
    if (intent === "save-note") return record;
    const current = typeof evidence === "object" ? evidence : null;
    if (intent === "edit-defer-reason")
        return replaceDeferralReason(
            record,
            scope,
            reason,
            current !== null && hostAttention(record, current) === "deferred",
        );
    const base = current ? executionRecord({ ...record, phaseKey: current.key }, current) : record;
    if (intent === "resume-automatic") {
        if (!current) throw new Error(serviceEditIssue.currentTurn);
        return base;
    }
    if (
        evidence === "busy" ||
        (current === null && record.execution !== undefined && !record.execution.terminal) ||
        (current !== null && !current.terminal)
    )
        throw new Error(serviceEditIssue.busy);
    if (!current?.terminal) throw new Error(serviceEditIssue.terminal);
    const deferral = reason?.trim() || record.deferred?.reason;
    return {
        ...base,
        manual: true,
        decision: "defer",
        selectedAt: now,
        ...(deferral && { deferred: { sectionVersion: scope, reason: deferral } }),
    };
}

const lifecycleKeys = [
    "cloudChoice",
    "legacyPlacement",
    "execution",
    "decision",
    "manual",
    "manualTurnId",
    "phaseKey",
    "cloudInputAt",
    "cloudRetry",
    "cloudPhaseAt",
    "cloudObservedAt",
    "cloudHandoffTurn",
    "cloudRequests",
    "cloudPhaseInvalidated",
    "cloudPhaseConflict",
    "selectedAt",
    "reason",
    "deferred",
] as const satisfies readonly (keyof CardRecord)[];

export function sameLifecycle(left: CardRecord, right: CardRecord) {
    return lifecycleKeys.every((key) => sameJsonValue(left[key], right[key]));
}

export type HostLifecycleWrite =
    | { kind: "observe"; phase: Phase; orderedTurns: readonly string[]; currentHead?: boolean }
    | {
          kind: "intent";
          intent: SessionIntent;
          evidence: EditEvidence;
          orderedTurns: readonly string[];
          currentHead?: boolean;
          scope: string;
          reason?: string;
          at: number;
      }
    | { kind: "import"; placement: BoardState | null; defer?: CardRecord["deferred"] }
    | { kind: "migrate-archive" };

function hostIntentEvidence(
    before: CardRecord,
    change: Extract<HostLifecycleWrite, { kind: "intent" }>,
): EditEvidence {
    const { intent, evidence, orderedTurns, currentHead } = change;
    if (typeof evidence !== "object") return evidence;
    if (
        !isExecutionPhase(evidence) ||
        !canUseHostPhase(evidence, before, orderedTurns, currentHead)
    )
        return "unverified";
    if (intent === "defer" && evidence.termination === "interrupted")
        throw new Error(serviceEditIssue.interruption);
    return evidence;
}

export function decideHostWrite(before: CardRecord, change?: HostLifecycleWrite): CardRecord {
    switch (change?.kind) {
        case undefined:
            return before;
        case "observe":
            if (!isExecutionPhase(change.phase)) break;
            if (change.currentHead === true)
                return observeHostHead(before, change.phase, change.orderedTurns);
            return observeHostPhase(before, change.phase, change.orderedTurns) ?? before;
        case "intent":
            return applySessionIntent(
                before,
                change.intent,
                hostIntentEvidence(before, change),
                change.scope,
                change.reason,
                change.at,
            );
        case "import":
            if (before.version !== 0 || lifecycleState(before)) break;
            return {
                ...before,
                legacyPlacement: change.placement,
                ...(change.defer && { deferred: change.defer }),
            };
        case "migrate-archive":
            if (lifecycleState(before)) break;
            return { ...before, legacyPlacement: "review" };
    }
    throw new Error(serviceEditIssue.transition);
}

export function cloudManagementState(record: CardRecord): CloudState {
    return record.cloudChoice ?? lifecycleState(record, true) ?? "review";
}

function placeCloudRecord(
    before: CardRecord,
    id: string,
    state: CloudState,
    at: number,
    reason?: string,
): CardRecord {
    const {
        decision: _decision,
        deferred,
        legacyPlacement: _legacy,
        reason: _reason,
        ...record
    } = before;
    const text = reason?.trim() || deferred?.reason;
    return {
        ...record,
        manual: true,
        cloudChoice: state,
        selectedAt: at,
        ...(state === "deferred" && text && { deferred: { sectionVersion: id, reason: text } }),
    };
}

export type CloudLifecycleWrite =
    | { kind: "edit-defer-reason"; reason: string }
    | { kind: "place"; state: CloudState; at: number; reason?: string }
    | { kind: "observe"; activity: CloudActivity; since: number }
    | {
          kind: "intent";
          intent: "defer" | "resume-automatic";
          activity: CloudActivity | null;
          running: boolean;
          reason?: string;
          at: number;
      };

function validHandoff(activity: {
    handoff?: unknown;
    handoffMessage?: unknown;
    handoffMessageCreatedAt?: unknown;
}) {
    const { handoff, handoffMessage, handoffMessageCreatedAt: created } = activity;
    if (handoffMessage === undefined) return created === undefined;
    return (
        handoff === true &&
        isUuid(handoffMessage) &&
        (created === undefined || (typeof created === "number" && cloudTime(created) !== null))
    );
}

function validAncestry(ids: unknown) {
    return ids === undefined || (Array.isArray(ids) && ids.every((id) => typeof id === "string"));
}

export function validCloudActivity(value: unknown): value is CloudActivity {
    const activity = object<
        | "phase"
        | "turnId"
        | "waiting"
        | "requests"
        | "verifiedReply"
        | "retry"
        | "handoffMessage"
        | "handoffMessageCreatedAt"
        | "handoff"
        | "promptAt"
        | "replyAt"
        | "ancestors"
        | "unattributedInterruptionAt"
    >(value);
    if (!activity || (activity.turnId !== null && typeof activity.turnId !== "string"))
        return false;
    if (!validAncestry(activity.ancestors)) return false;
    if (!validHandoff(activity)) return false;
    if (activity.retry !== undefined && !validCloudRetry(activity.retry, activity.turnId))
        return false;
    if (activity.requests !== undefined && !validRequests(activity.requests)) return false;
    if (activity.phase === null) return true;
    if (activity.unattributedInterruptionAt !== undefined) return false;
    const phase = activity.phase;
    return (
        isExecutionPhase(phase) &&
        phase.turnId === activity.turnId &&
        (!phase.terminal ||
            phase.at !== null ||
            isUndatedCloudCompletion({
                turnId: activity.turnId,
                phase,
                replyAt: activity.replyAt,
                verifiedReply: activity.verifiedReply,
            })) &&
        (phase.terminal === (phase.state !== "in_progress") ||
            isCloudWait({ turnId: activity.turnId, phase, waiting: activity.waiting }))
    );
}

function validChoiceReason(state: CloudState, reason: unknown): reason is string | undefined {
    return (
        reason === undefined ||
        (state === "deferred" && typeof reason === "string" && [...reason].length <= 2000)
    );
}

export function decideCloudWrite(before: CardRecord, id: string, value: unknown): CardRecord {
    if (value === undefined) return before;
    const change = object<
        "kind" | "activity" | "since" | "at" | "intent" | "running" | "reason" | "state"
    >(value);
    if (change?.kind === "edit-defer-reason")
        return replaceDeferralReason(
            before,
            id,
            change.reason,
            cloudManagementState(before) === "deferred",
        );
    if (
        change?.kind === "observe" &&
        typeof change.since === "number" &&
        Number.isFinite(change.since) &&
        validCloudActivity(change.activity)
    )
        return observeCloudRecord(before, change.activity, change.since) ?? before;
    if (
        change?.kind === "place" &&
        isCloudState(change.state) &&
        typeof change.at === "number" &&
        cloudTime(change.at) &&
        validChoiceReason(change.state, change.reason)
    )
        return placeCloudRecord(before, id, change.state, change.at, change.reason);
    if (typeof change?.at === "number" && Number.isFinite(change.at)) {
        if (
            change.kind === "intent" &&
            (change.intent === "defer" || change.intent === "resume-automatic") &&
            (change.activity === null || validCloudActivity(change.activity)) &&
            typeof change.running === "boolean" &&
            (change.reason === undefined || typeof change.reason === "string")
        )
            return applySessionIntent(
                withCloudRequests(before, change.activity),
                change.intent,
                cloudEditEvidence(before, change.activity, change.running),
                id,
                change.reason,
                change.at,
            );
    }
    throw new Error(serviceEditIssue.transition);
}

export function laterCloudTurn(activity: CloudActivity, previousTurn: string, previousAt: number) {
    if (activity.ancestors) return activity.ancestors.includes(previousTurn);
    const startedAt = cloudTime(
        activity.promptAt ?? (activity.phase?.terminal ? null : activity.phase?.at),
    );
    return (
        startedAt !== null &&
        startedAt > previousAt &&
        (activity.phase?.at == null || startedAt <= activity.phase.at)
    );
}

export type CloudInterruption = { turnId: string; at: number | null };

export function resolvesCloudInterruption(pending: CloudInterruption, activity: CloudActivity) {
    const { phase } = activity;
    if (!phase) return false;
    if (phase.turnId === pending.turnId)
        return (
            phase.terminal && (pending.at === null || (phase.at !== null && phase.at >= pending.at))
        );
    return laterCloudTurn(activity, pending.turnId, pending.at ?? 0);
}

function correctHandoff(before: CardRecord, activity: CloudActivity, turnId: string) {
    const { handoffMessage, handoffMessageCreatedAt, promptAt } = activity;
    if (
        !handoffMessage ||
        handoffMessage !== cloudTerminalMessage(before.execution) ||
        typeof promptAt !== "number" ||
        cloudTime(promptAt) === null
    )
        return;
    const created = handoffMessageCreatedAt ?? promptAt;
    if (created < promptAt || (before.execution?.at != null && before.execution.at < created))
        return;
    const phase = runningCloudPhase(turnId, promptAt);
    if (!phase) return;
    const next = applyCloudPhase(
        { ...before, phaseKey: phase.key, cloudPhaseAt: promptAt },
        phase,
        false,
    );
    return { ...next, cloudHandoffTurn: turnId, version: before.version + 1 };
}

function recordedInputTime(record: CardRecord, turnId: string) {
    if (record.inputKey === turnId && record.cloudInputAt !== undefined) return record.cloudInputAt;
    const prior = record.execution;
    return prior?.turnId === turnId && prior.state === "in_progress" ? prior.at : null;
}

export function recordCloudHandoff(before: CardRecord, activity: CloudActivity, since?: number) {
    const { turnId, phase } = activity;
    if (!activity.handoff || !isUuid(turnId) || supersededPhase(before, activity)) return;
    if (before.execution?.turnId === turnId && !sameJsonValue(before.cloudRetry, activity.retry))
        return;
    const started = recordedInputTime(before, turnId);
    if (activity.handoffMessage && started !== null && started !== activity.promptAt) return;
    const previous = before.execution;
    if (
        previous?.turnId === turnId &&
        previous.terminal &&
        previous.state === "review" &&
        !isCloudWait(activity)
    )
        return correctHandoff(before, activity, turnId);
    const active =
        phase && !phase.terminal && since !== undefined
            ? observeCloudPhase(before, activity, since)
            : undefined;
    if (!active && before.cloudHandoffTurn === turnId) return;
    return { ...(active ?? before), cloudHandoffTurn: turnId, version: before.version + 1 };
}

export function resumedCloudWait(record: CardRecord, activity: CloudActivity | null | undefined) {
    return (
        activity?.phase?.state === "in_progress" &&
        !activity.phase.terminal &&
        record.execution?.turnId === activity.turnId &&
        !!record.cloudRequests &&
        answersRequests(record.cloudRequests, activity.responses)
    );
}

function supersededPhase(before: CardRecord, activity: CloudActivity) {
    if (before.cloudHandoffTurn && !activity.ancestors?.includes(before.cloudHandoffTurn))
        return (
            before.cloudHandoffTurn !== activity.turnId ||
            (!isCloudWait(activity) && !resumedCloudWait(before, activity))
        );
    const previous = before.execution?.turnId ?? before.inputKey;
    if (!previous || activity.turnId === previous) return false;
    const terminalMessage = cloudTerminalMessage(before.execution);
    return (
        !laterCloudTurn(activity, previous, latestCloudPhaseAt(before)) ||
        Boolean(terminalMessage && !activity.ancestors?.includes(terminalMessage))
    );
}

export function wasCloudRunning(record?: CardRecord): record is CardRecord {
    return (
        record !== undefined &&
        !record.manual &&
        (record.execution?.state ?? record.legacyPlacement) === "in_progress"
    );
}

function latestCloudPhaseAt(record: CardRecord) {
    return Math.max(record.cloudPhaseAt ?? 0, record.execution?.at ?? 0);
}

export function cloudInterruptionNeedsRecovery(
    before: CardRecord | undefined,
    activity: CloudActivity,
    since: number,
) {
    const { turnId, unattributedInterruptionAt: at } = activity;
    if (turnId === null || at === undefined) return false;
    if (!before) return at === null || at >= since || activity.ancestors !== undefined;
    const latest = latestCloudPhaseAt(before);
    const currentTurn = before.execution?.turnId ?? before.inputKey;
    if (currentTurn === turnId) return at === null ? wasCloudRunning(before) : at > latest;
    return !currentTurn || laterCloudTurn(activity, currentTurn, latest);
}

export function cloudEditEvidence(
    before: CardRecord,
    activity: CloudActivity | null | undefined,
    running: boolean,
): EditEvidence {
    const phase = activity?.phase;
    if (!phase || !activity || phase.terminal === running) return running ? "busy" : "unverified";
    if (staleCloudExecution(phase, activity, before) || supersededPhase(before, activity))
        return "unverified";
    if (
        phase.key === before.phaseKey &&
        phase.state === (before.execution?.state ?? before.legacyPlacement)
    )
        return phase;
    return cloudPlacement({ ...before, manual: false }, activity, 0) ?? "unverified";
}

function hasDatedChoice(record: CardRecord) {
    return (
        (record.cloudChoice || record.decision === "defer") && cloudTime(record.selectedAt) !== null
    );
}

function completeTerminalTime(before: CardRecord, activity: CloudActivity) {
    const saved = before.execution;
    if (!saved?.terminal || saved.at !== null || before.cloudPhaseInvalidated) return;
    if (
        before.phaseKey !== saved.key ||
        before.inputKey !== saved.turnId ||
        !cloudTerminalMessage(saved) ||
        !isLoadedCloudActivity(activity, saved) ||
        activity.phase.key !== saved.key ||
        activity.phase.state !== saved.state ||
        activity.phase.at < latestCloudPhaseAt(before)
    )
        return;
    const { at } = activity.phase;
    return {
        ...before,
        execution: { ...saved, at },
        cloudPhaseAt: at,
        version: before.version + 1,
    };
}

export function observeCloudRecord(
    saved: CardRecord | undefined,
    activity: CloudActivity,
    since: number,
): CardRecord | undefined {
    if (activity.unattributedInterruptionAt !== undefined) return;
    const before = saved ?? emptyRecord;
    if (activity.handoff) return recordCloudHandoff(before, activity, since);
    return observeCloudPhase(before, activity, since);
}

function observeCloudInput(next: CardRecord, { turnId, promptAt }: CloudActivity) {
    if (turnId === null) return;
    const started = recordedInputTime(next, turnId) ?? cloudTime(promptAt);
    if (turnId !== next.inputKey) {
        next.inputKey = turnId;
        next.inputVersion++;
        delete next.cloudInputAt;
        delete next.cloudRetry;
    }
    if (started !== null) next.cloudInputAt = started;
}

function observeCloudPhase(
    before: CardRecord,
    activity: CloudActivity,
    since: number,
): CardRecord | undefined {
    const { turnId, phase } = activity;
    const freshInput = turnId !== null && turnId !== before.inputKey;
    const at = cloudTime(phase?.at);
    if (
        supersededPhase(before, activity) ||
        (phase && staleCloudExecution(phase, activity, before))
    )
        return;
    const dated = completeTerminalTime(before, activity);
    if (dated) return dated;
    const placement = cloudPlacement(
        hasDatedChoice(before) ? { ...before, manual: false } : before,
        activity,
        since,
    );
    if (!placement && (before.manual || wasCloudRunning(before) || !freshInput)) return;
    const next = {
        ...withCloudRequests(before, activity),
        ...(placement && { phaseKey: placement.key }),
        ...(placement && at !== null && { cloudPhaseAt: at }),
        version: before.version + 1,
    };
    observeCloudInput(next, activity);
    if (!placement) return next;
    if (activity.retry) next.cloudRetry = activity.retry;
    return applyCloudPhase(next, placement, followsChoice(before, activity));
}

function followsChoice(before: CardRecord, activity: CloudActivity) {
    const { phase, turnId, promptAt } = activity;
    if (!phase || !turnId || turnId === before.inputKey || turnId === before.execution?.turnId)
        return false;
    const start = cloudTime(promptAt ?? (phase.state === "in_progress" ? phase.at : null));
    return (
        start !== null &&
        start > (before.selectedAt ?? Infinity) &&
        (phase.at === null || phase.at >= start)
    );
}

function applyCloudPhase(next: CardRecord, placement: Phase, later: boolean) {
    if (next.cloudHandoffTurn !== placement.turnId) delete next.cloudHandoffTurn;
    if (placement.key !== next.execution?.key) {
        delete next.cloudPhaseInvalidated;
        delete next.cloudPhaseConflict;
    }
    if (!later) {
        if (next.cloudChoice) return { ...next, execution: placement };
        if (next.decision === "defer" && next.selectedAt)
            return { ...next, execution: placement, cloudChoice: "deferred" as const };
    }
    return executionRecord(next, placement);
}

function cloudPlacement(before: CardRecord, activity: CloudActivity, since: number) {
    const { phase } = activity;
    if (!phase) return undefined;
    const observedAt = phase.at ?? 0;
    if (
        phase.key === before.phaseKey &&
        isCloudWait(activity) &&
        newRequests(before, activity).length > 0
    )
        return phase;
    if (phase.key === before.phaseKey)
        return wasCloudRunning(before) &&
            before.inputKey === phase.turnId &&
            phase.terminal &&
            observedAt > 0 &&
            before.cloudPhaseAt !== undefined &&
            observedAt >= before.cloudPhaseAt
            ? phase
            : undefined;
    return replacesCloudPlacement(before, activity, phase, since, observedAt) ? phase : undefined;
}

function replacesCloudPlacement(
    before: CardRecord,
    activity: CloudActivity,
    phase: Phase,
    since: number,
    observedAt: number,
) {
    if (before.manual) {
        const execution = before.execution;
        return (
            execution !== undefined &&
            execution.turnId !== phase.turnId &&
            laterCloudTurn(activity, execution.turnId, latestCloudPhaseAt(before))
        );
    }
    if (!phase.terminal || before.execution || before.inputKey || activity.ancestors) return true;
    const sameTurn =
        phaseIsFromTurn(before.phaseKey, phase.turnId) || before.inputKey === phase.turnId;
    return sameTurn || observedAt >= since;
}
