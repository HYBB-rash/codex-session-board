import { type SortPreference, sessionColumnSort } from "../extensions/column-sort.js";
import { isCloudState } from "../extensions/session-intent.js";
import { columnText } from "../i18n/columns";
import { stateName } from "../i18n/common";
import { diagnosticText, localizedError } from "../i18n/diagnostics.js";
import type { BoardSnapshot, BoardWritePorts } from "./controller";
import { type BoardSession, sessionVisitKey } from "./session";

export type Direction = SortPreference["direction"];
export type TimeField = SortPreference["field"];
const timeProperties = {
    updated_at: "updatedAt",
    created_at: "createdAt",
    recent_reply_at: "recentReplyAt",
} as const;

export interface SortMenuProps {
    state: string;
    label: string;
    preference: SortPreference;
    effectiveField?: TimeField | undefined;
    recentReplySort?: boolean | undefined;
    disabled: boolean;
    canChange: () => boolean;
    save: (state: string, preference: SortPreference) => Promise<void>;
}

export function validTime(value: number | null | undefined): value is number {
    return (
        typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 8640000000000
    );
}

type SortableCard = Pick<BoardSession, "id" | "updatedAt" | "createdAt" | "recentReplyAt">;

export function cardSortTime(card: SortableCard, field: TimeField) {
    return card[timeProperties[field]];
}

function compareTime(first: SortableCard, second: SortableCard, preference: SortPreference) {
    const left = cardSortTime(first, preference.field);
    const right = cardSortTime(second, preference.field);
    if (validTime(left)) {
        if (!validTime(right)) return -1;
        if (left !== right) return preference.direction === "asc" ? left - right : right - left;
    } else if (validTime(right)) return 1;
    return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

export type ReplyColumnCache = Map<string, Map<string, number | null>>;

export function groupSessionColumns(
    {
        states,
        columnSorts,
        recentReplySort,
    }: Pick<BoardSnapshot, "states" | "columnSorts" | "recentReplySort">,
    sessions: BoardSession[],
    confirmed?: ReplyColumnCache,
) {
    function ordered(state: string | null) {
        const requested = sessionColumnSort(state ? columnSorts?.[state] : undefined);
        const preference = recentReplySort
            ? requested
            : { ...requested, field: "created_at" as const };
        const rows = sessions.filter((session) => session.state === state);
        const recent =
            state && preference.field === "recent_reply_at"
                ? confirmedReplyRows(state, rows, confirmed)
                : undefined;
        const effectiveField = recent ? "recent_reply_at" : "created_at";
        const order = { ...preference, field: effectiveField } as const;
        return {
            sessions: (recent ?? rows).sort((left, right) => compareTime(left, right, order)),
            preference,
            effectiveField,
            recentReplySort,
        } as const;
    }
    return {
        columns: Object.keys(states)
            .filter(isCloudState)
            .map((state) => ({
                state,
                ...ordered(state),
            })),
        unplaced: ordered(null).sessions,
    };
}

function confirmedReplyRows(
    state: string,
    rows: BoardSession[],
    confirmed?: ReplyColumnCache,
): BoardSession[] | undefined {
    const key = confirmed ? JSON.stringify([state, ...rows.map(sessionVisitKey).sort()]) : "";
    if (rows.every(({ recentReplyAt }) => recentReplyAt !== undefined)) {
        if (confirmed) {
            confirmed.delete(key);
            confirmed.set(
                key,
                new Map(rows.map(({ id, recentReplyAt }) => [id, recentReplyAt ?? null])),
            );
            const oldest = confirmed.keys().next().value;
            if (confirmed.size > 32 && oldest !== undefined) confirmed.delete(oldest);
        }
        return rows;
    }
    const previous = confirmed?.get(key);
    return previous
        ? rows.map((card) => ({ ...card, recentReplyAt: previous.get(card.id) ?? null }))
        : undefined;
}

interface SortPorts extends Omit<BoardWritePorts, "busy"> {
    canChange(): boolean;
    setSaving(value?: true): void;
    showSorts(columnSorts: Record<string, SortPreference>): void;
    request(path: "/api/column-sort", body: SortPreference & { state: string }): Promise<unknown>;
}

interface SortResult {
    ok?: boolean;
    state?: string;
    preference?: SortPreference;
}

function confirmedSort(result: SortResult | null, state: string, preference: SortPreference) {
    const saved = result?.preference;
    if (
        result?.ok !== true ||
        result.state !== state ||
        !saved ||
        saved.field !== preference.field ||
        saved.direction !== preference.direction ||
        !Number.isSafeInteger(saved.version) ||
        saved.version < preference.version
    )
        throw localizedError(() => columnText("invalid"));
    return saved;
}

export function createColumnSortSave(ports: SortPorts): SortMenuProps["save"] {
    return async (state, preference) => {
        if (!ports.canChange()) return;
        const previous = ports.snapshot().columnSorts ?? {};
        ports.setSaving(true);
        ports.invalidateSnapshot();
        const staged = { ...previous, [state]: preference };
        ports.showSorts(staged);
        try {
            ports.render(state);
            const result = (await ports.request("/api/column-sort", {
                state,
                ...preference,
            })) as SortResult | null;
            if (ports.snapshot().columnSorts !== staged) return;
            const saved = confirmedSort(result, state, preference);
            ports.showSorts({ ...previous, [state]: saved });
            if (isCloudState(state))
                ports.announce(() =>
                    columnText("selected", {
                        state: stateName(state),
                        field: columnText(saved.field),
                        order: columnText(saved.direction),
                    }),
                );
        } catch (error) {
            if (ports.snapshot().columnSorts !== staged) return;
            ports.showSorts(previous);
            ports.announce(diagnosticText(error), true);
        } finally {
            ports.invalidateSnapshot();
            ports.setSaving();
            ports.render(null);
            void ports.load();
        }
    };
}
