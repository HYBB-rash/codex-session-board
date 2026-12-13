import { type HistoricalPlacement, labels, migratedState } from "../extensions/placement.js";
import type { CardRecord } from "../extensions/session-record.js";

function historicalPlacement(value: unknown): HistoricalPlacement | null | undefined {
    const state = migratedState(value);
    if (state === null || state === undefined) return state;
    if (
        typeof state !== "string" ||
        (!Object.hasOwn(labels, state) && state !== "unknown" && state !== "completed")
    )
        throw new Error("旧会话落位值无效");
    return state as HistoricalPlacement;
}

export function readCardRecord(raw: CardRecord & { state?: unknown; title?: unknown }): CardRecord {
    const { state, legacyPlacement, title: _title, ...record } = raw;
    const inherited = historicalPlacement(legacyPlacement === undefined ? state : legacyPlacement);
    return {
        ...record,
        ...(inherited !== undefined && { legacyPlacement: inherited }),
    };
}

export function readLegacyTaskCandidates(records: Record<string, CardRecord>) {
    return Object.fromEntries(
        Object.entries(records).map(
            ([
                id,
                {
                    execution: _execution,
                    decision: _decision,
                    manual: _manual,
                    manualTurnId: _manualTurnId,
                    phaseKey: _phaseKey,
                    cloudPhaseAt: _cloudPhaseAt,
                    selectedAt: _selectedAt,
                    reason: _reason,
                    ...record
                },
            ]) => [id, record],
        ),
    );
}
