import { errorText } from "../error-text.js";
import {
    type SortPreference,
    sessionColumnSort,
    todoSortColumn,
} from "../extensions/column-sort.js";
import { type PriorityFields, priorityLevels } from "../extensions/priority-types.js";
import type { BoardSnapshot, BoardWritePorts } from "./controller";
import type { BoardSession } from "./session";

export type Direction = SortPreference["direction"];
export interface SortMenuProps {
    state: string;
    label: string;
    preference: SortPreference;
    disabled: boolean;
    canChange: () => boolean;
    save: (state: string, preference: SortPreference) => Promise<void>;
}

export function validTime(value: number | null | undefined): value is number {
    return (
        typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 8640000000000
    );
}

type SortableCard = PriorityFields & Pick<BoardSession, "id" | "updatedAt" | "createdAt">;

function compareTime(first: SortableCard, second: SortableCard, preference: SortPreference) {
    const property = preference.field === "created_at" ? "createdAt" : "updatedAt";
    const left = first[property];
    const right = second[property];
    if (validTime(left)) {
        if (!validTime(right)) return -1;
        if (left !== right) return preference.direction === "asc" ? left - right : right - left;
    } else if (validTime(right)) return 1;
    return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

const priorityRank = ({ priority }: PriorityFields) =>
    priority ? priorityLevels.indexOf(priority) : priorityLevels.length;

export function sortColumnCards<Card extends SortableCard>(
    cards: Card[],
    preference: SortPreference,
    prioritySort: boolean,
) {
    return cards.sort(
        (first, second) =>
            (prioritySort ? priorityRank(first) - priorityRank(second) : 0) ||
            compareTime(first, second, preference),
    );
}

export function groupSessionColumns(
    { states, columnSorts }: Pick<BoardSnapshot, "states" | "columnSorts">,
    sessions: BoardSession[],
    includeUnplaced: boolean,
    prioritySort = false,
) {
    function ordered(state: string | null) {
        const preference = sessionColumnSort(state ? columnSorts?.[state] : undefined);
        const rows = sessions.filter((session) => session.state === state);
        return { sessions: sortColumnCards(rows, preference, prioritySort), preference };
    }
    return {
        columns: Object.entries(states).map(([state, label]) => ({
            state,
            label,
            ...ordered(state),
        })),
        unplaced: includeUnplaced ? ordered(null).sessions : [],
    };
}

interface SortPorts extends Omit<BoardWritePorts, "busy"> {
    canChange(): boolean;
    setSaving(value?: true): void;
    request(path: "/api/column-sort", body: SortPreference & { state: string }): Promise<unknown>;
}

interface SortResult {
    ok?: boolean;
    state?: string;
    preference?: SortPreference;
}

export function createColumnSortSave(ports: SortPorts): SortMenuProps["save"] {
    return async (state, preference) => {
        if (!ports.canChange()) return;
        const previous = ports.snapshot().columnSorts ?? {};
        ports.setSaving(true);
        ports.invalidateSnapshot();
        ports.snapshot().columnSorts = { ...previous, [state]: preference };
        try {
            ports.render(state);
            const result = (await ports.request("/api/column-sort", {
                state,
                ...preference,
            })) as SortResult | null;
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
                throw new Error("排序回执无法确认，请刷新核对。");
            const data = ports.snapshot();
            data.columnSorts = { ...previous, [state]: saved };
            const order = saved.direction === "asc" ? "旧的在前" : "新的在前";
            const label = state === todoSortColumn ? "TODO" : data.states[state];
            ports.announce(`${label}已按更新时间${order}排列。`);
        } catch (error) {
            ports.snapshot().columnSorts = previous;
            ports.announce(errorText(error), true);
        } finally {
            ports.invalidateSnapshot();
            ports.setSaving();
            ports.render(null);
            void ports.load();
        }
    };
}
