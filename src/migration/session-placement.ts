import { type BoardState, labels, migratedState } from "../extensions/placement.js";
import type { CardRecord } from "../extensions/records.js";

function historicalPlacement(value: unknown): BoardState | null | undefined {
    const state = migratedState(value);
    if (state === null || state === undefined) return state;
    if (typeof state !== "string" || !Object.hasOwn(labels, state))
        throw new Error("旧会话落位值无效");
    return state as BoardState;
}

export function readCardRecord(raw: CardRecord & { state?: unknown }): CardRecord {
    const { state, legacyPlacement, title, ...record } = raw;
    const inherited = historicalPlacement(legacyPlacement === undefined ? state : legacyPlacement);
    return {
        ...record,
        ...(inherited !== undefined && { legacyPlacement: inherited }),
        ...(title && {
            title: {
                ...title,
                ...(title.state !== undefined && { state: migratedState(title.state) }),
            },
        }),
    };
}

export function readLegacyTaskCandidates(records: Record<string, CardRecord>) {
    return Object.fromEntries(
        Object.entries(records).map(
            ([id, { execution: _execution, decision: _decision, ...record }]) => [id, record],
        ),
    );
}
