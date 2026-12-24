import {
    activePlacement,
    type HistoricalPlacement,
    migratedState,
} from "../extensions/placement.js";
import type { CardRecord } from "../extensions/session-record.js";
import { migrationIssue } from "../i18n/wire/migration.js";
import { isRecord } from "../object.js";

const retiredMetadata = ["priority", "priorityRevision"] as const;

function stripRetiredMetadata(copy: object) {
    for (const key of retiredMetadata) Reflect.deleteProperty(copy, key);
}

export function hasRetiredMetadata(value: unknown) {
    return isRecord(value) && retiredMetadata.some((key) => Object.hasOwn(value, key));
}

export function hasRetiredCardFields(record: CardRecord) {
    return (
        Object.hasOwn(record, "state") ||
        Object.hasOwn(record, "title") ||
        hasRetiredMetadata(record)
    );
}

export function readCachedCard(value: unknown) {
    if (!isRecord(value) || !hasRetiredMetadata(value)) return value;
    const card = { ...value };
    stripRetiredMetadata(card);
    return card;
}

function historicalPlacement(value: unknown): HistoricalPlacement | null | undefined {
    const state = migratedState(value);
    if (state === null || state === undefined) return state;
    if (
        typeof state !== "string" ||
        (!activePlacement(state) && state !== "unknown" && state !== "completed")
    )
        throw new Error(migrationIssue.placement);
    return state as HistoricalPlacement;
}

export function readCardRecord(raw: CardRecord & { state?: unknown; title?: unknown }): CardRecord {
    const { state, legacyPlacement, title: _title, ...record } = raw;
    stripRetiredMetadata(record);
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
