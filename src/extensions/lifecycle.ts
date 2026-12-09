import { emptyRecord, type Phase, phaseIsFromTurn } from "./activity.js";
import { type CloudActivity, cloudTime } from "./cloud-activity.js";
import type { CardRecord } from "./records.js";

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

export function acceptsHostPhase(phase: Phase, current: CardRecord, since: number): boolean {
    if (phase.key === current.phaseKey) return false;
    if (phase.turnId === current.manualTurnId) return followsHostSelection(phase, current);
    if (!phase.terminal) return true;
    return (
        phaseIsFromTurn(current.phaseKey, phase.turnId) ||
        (phase.at !== null && phase.at >= Math.floor(since))
    );
}

export function executionRecord(phase: Phase) {
    return { state: phase.state, reason: phase.reason, manual: false };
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
    return { ...record, ...executionRecord(placement) };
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
