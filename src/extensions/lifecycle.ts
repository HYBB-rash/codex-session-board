import { object, sameJsonValue } from "../object.js";
import { emptyRecord, isExecutionPhase, type Phase, phaseIsFromTurn } from "./activity.js";
import { type CloudActivity, cloudTime } from "./cloud-activity.js";
import type { BoardState } from "./placement.js";
import type { CardRecord } from "./records.js";
import type { SessionIntent } from "./session-intent.js";

function staleExecution(phase: Phase, previous?: Phase): boolean {
    if (!previous) return false;
    if (previous.terminal && previous.turnId === phase.turnId && !phase.terminal) return true;
    return previous.at !== null && phase.at !== null && phase.at < previous.at;
}

export function canUseHostPhase(
    phase: Phase,
    current: CardRecord,
    orderedTurns: readonly string[],
) {
    const previous = current.execution;
    if (!previous) return !phase.terminal || current.decision !== "defer";
    if (previous.turnId === phase.turnId)
        return !previous.terminal || (phase.terminal && phase.key === previous.key);
    return orderedTurns[0] === phase.turnId && orderedTurns.indexOf(previous.turnId) > 0;
}

export function observeHostPhase(
    current: CardRecord,
    phase: Phase,
    orderedTurns: readonly string[],
): CardRecord | undefined {
    if (!canUseHostPhase(phase, current, orderedTurns) || current.execution?.key === phase.key)
        return;
    return executionRecord({ ...current, phaseKey: phase.key }, phase);
}

export type LifecycleState = Phase["state"] | "deferred";

export function lifecycleState(record: CardRecord, historical = false): LifecycleState | null {
    const execution = record.execution?.state;
    if (execution === "in_progress" || execution === "blocked") return execution;
    if (record.decision === "defer") return "deferred";
    const state = execution ?? record.legacyPlacement ?? (historical ? "review" : null);
    return state === "unknown" || state === "completed" ? "review" : state;
}

export function executionRecord(record: CardRecord, execution: Phase): CardRecord {
    const {
        legacyPlacement: _legacyPlacement,
        reason: _reason,
        decision: _decision,
        deferred: _deferred,
        manualTurnId: _manualTurnId,
        ...previous
    } = record;
    return { ...previous, execution, manual: false };
}

export function canDeferLifecycle(state: BoardState | null): boolean {
    return state !== "in_progress" && state !== "blocked";
}

export type EditEvidence = Phase | "idle" | "busy" | "unverified";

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
    const base = current ? executionRecord({ ...record, phaseKey: current.key }, current) : record;
    if (intent === "resume-automatic") return evidence === "idle" ? resumeIdle(base) : base;
    if (evidence === "busy" || !canDeferLifecycle(current?.state ?? lifecycleState(record)))
        throw new Error("执行尚未结束，不能更改会话状态");
    if (evidence !== "idle" && current?.state !== "review")
        throw new Error("尚未确认本轮已结束，请刷新后重试");
    const deferral = reason?.trim() || record.deferred?.reason;
    return {
        ...base,
        manual: true,
        decision: "defer",
        selectedAt: now,
        ...(deferral && { deferred: { sectionVersion: scope, reason: deferral } }),
    };
}

function resumeIdle(record: CardRecord): CardRecord {
    if (record.execution || (!record.manual && !record.decision)) return record;
    const { decision: _decision, deferred: _deferred, selectedAt: _selection, ...idle } = record;
    if (idle.legacyPlacement === "deferred") delete idle.legacyPlacement;
    return { ...idle, manual: false };
}

const lifecycleKeys = [
    "legacyPlacement",
    "execution",
    "decision",
    "manual",
    "manualTurnId",
    "phaseKey",
    "cloudPhaseAt",
    "selectedAt",
    "reason",
    "deferred",
] as const satisfies readonly (keyof CardRecord)[];

export function sameLifecycle(left: CardRecord, right: CardRecord) {
    return lifecycleKeys.every((key) => sameJsonValue(left[key], right[key]));
}

export type HostLifecycleWrite =
    | { kind: "observe"; phase: Phase; orderedTurns: readonly string[] }
    | {
          kind: "intent";
          intent: SessionIntent;
          evidence: EditEvidence;
          scope: string;
          reason?: string;
          at: number;
      }
    | { kind: "import"; placement: BoardState | null; defer?: CardRecord["deferred"] }
    | { kind: "migrate-archive" };

export function decideHostWrite(before: CardRecord, change?: HostLifecycleWrite): CardRecord {
    switch (change?.kind) {
        case undefined:
            return before;
        case "observe":
            if (!isExecutionPhase(change.phase)) break;
            return observeHostPhase(before, change.phase, change.orderedTurns) ?? before;
        case "intent":
            return applySessionIntent(
                before,
                change.intent,
                change.evidence,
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
    throw new Error("无效的会话生命周期提交");
}

export type CloudLifecycleWrite =
    | { kind: "observe"; activity: CloudActivity; since: number; at: number }
    | {
          kind: "intent";
          intent: "defer" | "resume-automatic";
          activity: CloudActivity | null;
          running: boolean;
          reason?: string;
          at: number;
      };

function validCloudActivity(value: unknown): value is CloudActivity {
    const activity = object<
        "phase" | "turnId" | "promptAt" | "replyAt" | "unattributedInterruptionAt"
    >(value);
    if (!activity || (activity.turnId !== null && typeof activity.turnId !== "string"))
        return false;
    if (activity.phase === null) return true;
    const phase = activity.phase;
    return (
        isExecutionPhase(phase) &&
        phase.turnId === activity.turnId &&
        phase.terminal === (phase.state !== "in_progress")
    );
}

export function decideCloudWrite(before: CardRecord, id: string, value: unknown): CardRecord {
    if (value === undefined) return before;
    const change = object<"kind" | "activity" | "since" | "at" | "intent" | "running" | "reason">(
        value,
    );
    if (typeof change?.at === "number" && Number.isFinite(change.at)) {
        if (
            change.kind === "observe" &&
            typeof change.since === "number" &&
            Number.isFinite(change.since) &&
            validCloudActivity(change.activity)
        )
            return observeCloudRecord(before, change.activity, change.since, change.at) ?? before;
        if (
            change.kind === "intent" &&
            (change.intent === "defer" || change.intent === "resume-automatic") &&
            (change.activity === null || validCloudActivity(change.activity)) &&
            typeof change.running === "boolean" &&
            (change.reason === undefined || typeof change.reason === "string")
        )
            return applySessionIntent(
                before,
                change.intent,
                cloudEditEvidence(before, change.activity, change.running, change.at),
                id,
                change.reason,
                change.at,
            );
    }
    throw new Error("无效的会话生命周期提交");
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

export function wasCloudRunning(record?: CardRecord): record is CardRecord {
    return record !== undefined && lifecycleState(record) === "in_progress" && !record.manual;
}

function latestCloudPhaseAt(record: CardRecord) {
    return Math.max(record.cloudPhaseAt ?? 0, record.execution?.at ?? 0);
}

export function cloudInterruptionNeedsRecovery(
    before: CardRecord | undefined,
    activity: CloudActivity,
    since: number,
    now: number,
) {
    const { turnId, unattributedInterruptionAt: at, promptAt } = activity;
    if (turnId === null || at === undefined || (at !== null && at > now)) return false;
    if (!before) return at === null || at >= since;
    const latest = Math.max(latestCloudPhaseAt(before), before.selectedAt ?? 0);
    const currentTurn = before.execution?.turnId ?? before.inputKey;
    if (currentTurn === turnId) return at === null ? wasCloudRunning(before) : at > latest;
    if (currentTurn && latest > 0 && (cloudTime(promptAt) ?? 0) <= latest) return false;
    return at === null || (at > latest && at >= since);
}

export function cloudEditEvidence(
    before: CardRecord,
    activity: CloudActivity | null | undefined,
    running: boolean,
    now: number,
): EditEvidence {
    const phase = activity?.phase;
    if (!phase || !activity || phase.terminal === running) return running ? "busy" : "unverified";
    const at = cloudTime(phase.at);
    const freshInput = activity.turnId !== before.inputKey;
    if (at === null || at > now || staleExecution(phase, before.execution)) return "unverified";
    if (supersededPhase(activity, at, latestCloudPhaseAt(before), freshInput)) return "unverified";
    if (
        phase.key === before.phaseKey &&
        phase.state === (before.execution?.state ?? before.legacyPlacement)
    )
        return phase;
    return (
        cloudPlacement({ ...before, manual: false }, activity, freshInput, 0, now) ?? "unverified"
    );
}

export function observeCloudRecord(
    saved: CardRecord | undefined,
    activity: CloudActivity,
    since: number,
    now = Date.now() / 1000,
): CardRecord | undefined {
    if (activity.unattributedInterruptionAt !== undefined) return;
    const before = saved ?? emptyRecord;
    const { turnId, phase } = activity;
    const freshInput = turnId !== null && turnId !== before.inputKey;
    const at = cloudTime(phase?.at);
    const latest = latestCloudPhaseAt(before);
    if (supersededPhase(activity, at, latest, freshInput)) return undefined;
    if (phase && staleExecution(phase, before.execution)) return undefined;
    const placement = cloudPlacement(before, activity, freshInput, since, now);
    if (phase?.terminal && wasCloudRunning(before) && !placement) return undefined;
    const laterPhaseAt = at !== null && at <= now && at > latest;
    if (!freshInput && !laterPhaseAt && !placement) return undefined;
    const next = {
        ...before,
        ...(freshInput && { inputKey: turnId, inputVersion: before.inputVersion + 1 }),
        ...(placement && { phaseKey: placement.key }),
        ...(laterPhaseAt && { cloudPhaseAt: at }),
        version: before.version + 1,
    };
    if (!placement) return next;
    return executionRecord(next, placement);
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
    const after = latestCloudPhaseAt(before);
    if (wasCloudRunning(before) && after > 0 && startedAt !== null)
        return startedAt > after && startedAt <= observedAt;
    return observedAt >= since;
}
