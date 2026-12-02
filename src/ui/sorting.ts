import { errorText } from "../error-text.js";
import {
    defaultColumnSort,
    type SortPreference,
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

function validTime(value: number) {
    return Number.isFinite(value) && value > 0 && value <= 8640000000000;
}

type SortableCard = PriorityFields & Pick<BoardSession, "id" | "updatedAt">;

function compareUpdatedAt(first: SortableCard, second: SortableCard, direction: Direction) {
    const left = validTime(first.updatedAt),
        right = validTime(second.updatedAt);
    if (left !== right) return left ? -1 : 1;
    if (left && first.updatedAt !== second.updatedAt)
        return direction === "asc"
            ? first.updatedAt - second.updatedAt
            : second.updatedAt - first.updatedAt;
    return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

const priorityRank = ({ priority }: PriorityFields) =>
    priority ? priorityLevels.indexOf(priority) : priorityLevels.length;

export function sortColumnCards<Card extends SortableCard>(
    cards: Card[],
    { field, direction }: SortPreference,
    prioritySort: boolean,
) {
    if (field !== "updated_at") throw new Error("不支持的排序字段，请刷新看板。");
    return cards.sort(
        (first, second) =>
            (prioritySort ? priorityRank(first) - priorityRank(second) : 0) ||
            compareUpdatedAt(first, second, direction),
    );
}

export function groupSessionColumns(
    { states, columnSorts }: Pick<BoardSnapshot, "states" | "columnSorts">,
    sessions: BoardSession[],
    includeUnplaced: boolean,
    prioritySort = false,
) {
    function ordered(state: string | null) {
        const preference = (state && columnSorts?.[state]) || { ...defaultColumnSort };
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
