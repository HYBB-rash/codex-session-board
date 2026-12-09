import { emptyRecord, type Phase, phaseIsFromTurn } from "./activity.js";
import { type CloudActivity, cloudTime } from "./cloud-activity.js";
import type { BoardState } from "./placement.js";
import type { CardRecord } from "./records.js";
import type { SessionIntent } from "./session-intent.js";

function followsHostSelection(phase: Phase, current: CardRecord): boolean {
    if (!phaseIsFromTurn(current.phaseKey, phase.turnId)) return false;
    if (!phase.terminal) return true;
    return (
        phase.at !== null &&
        current.selectedAt !== undefined &&
        current.selectedAt < phase.at &&
        phase.at <= Date.now() / 1000
    );
}

function staleExecution(phase: Phase, previous?: Phase): boolean {
    if (!previous) return false;
    if (previous.terminal && previous.turnId === phase.turnId && !phase.terminal) return true;
    return previous.at !== null && phase.at !== null && phase.at < previous.at;
}

export function acceptsHostPhase(phase: Phase, current: CardRecord, since: number): boolean {
    if (phase.key === current.phaseKey || staleExecution(phase, current.execution)) return false;
    if (current.decision === "defer" && (phase.at ?? 0) <= (current.selectedAt ?? since))
        return false;
    if (phase.turnId === current.manualTurnId) return followsHostSelection(phase, current);
    if (!phase.terminal) return true;
    return (
        phaseIsFromTurn(current.phaseKey, phase.turnId) ||
        (phase.at !== null && phase.at >= Math.floor(since))
    );
}

export type LifecycleState = Phase["state"] | "deferred";

export function lifecycleState(record: CardRecord): LifecycleState | null {
    if (record.decision === "defer") return "deferred";
    const state =
        record.manual && record.state !== undefined
            ? record.state
            : (record.execution?.state ?? record.state ?? null);
    return state === "unknown" || state === "completed" ? "review" : state;
}

export function executionRecord(record: CardRecord, execution: Phase): CardRecord {
    const {
        state: _state,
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

export function applySessionIntent(
    record: CardRecord,
    intent: SessionIntent,
    observed: Phase | null,
    scope: string,
    reason?: string,
    active = false,
): CardRecord {
    if (intent === "save-note") return record;
    const current = observed && !staleExecution(observed, record.execution) ? observed : null;
    const base = current ? executionRecord({ ...record, phaseKey: current.key }, current) : record;
    if (intent === "resume-automatic") return base;
    if (active || !canDeferLifecycle(current?.state ?? lifecycleState(record)))
        throw new Error("执行尚未结束，不能更改会话状态");
    const deferral = reason?.trim() || record.deferred?.reason;
    return {
        ...base,
        manual: true,
        decision: "defer",
        selectedAt: Date.now() / 1000,
        ...(deferral && { deferred: { sectionVersion: scope, reason: deferral } }),
    };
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
