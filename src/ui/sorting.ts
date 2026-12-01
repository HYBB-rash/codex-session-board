import type { SortPreference } from "../extensions/archive.js";
import { type PriorityFields, priorityLevels } from "../extensions/priority-types.js";
import type { BoardSnapshot } from "./controller";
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

function compareUpdatedAt(first: BoardSession, second: BoardSession, direction: Direction) {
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

export function groupByPriority<Card extends PriorityFields>(cards: Card[], enabled: boolean) {
    return enabled
        ? cards.sort((first, second) => priorityRank(first) - priorityRank(second))
        : cards;
}

function sortColumn(
    state: string | null,
    sessions: BoardSession[],
    saved?: Record<string, SortPreference>,
) {
    const preference: SortPreference = (state && saved?.[state]) || {
        field: "updated_at",
        direction: "desc",
        version: 0,
    };
    if (preference.field !== "updated_at") throw new Error("不支持的排序字段，请刷新看板。");
    sessions.sort((first, second) => compareUpdatedAt(first, second, preference.direction));
    return { sessions, preference };
}

export function groupSessionColumns(
    { states, columnSorts }: Pick<BoardSnapshot, "states" | "columnSorts">,
    sessions: BoardSession[],
    includeUnplaced: boolean,
    prioritySort = false,
) {
    const sessionsIn = (state: string | null) =>
        sessions.filter((session) => session.state === state);
    const columns = Object.entries(states).map(([state, label]) => ({
        state,
        label,
        ...sortColumn(state, sessionsIn(state), columnSorts),
    }));
    const unplaced = includeUnplaced ? sortColumn(null, sessionsIn(null)).sessions : [];
    for (const column of columns) groupByPriority(column.sessions, prioritySort);
    groupByPriority(unplaced, prioritySort);
    return { columns, unplaced };
}

interface SortPorts {
    canChange(): boolean;
    snapshot(): BoardSnapshot;
    invalidateSnapshot(): void;
    setSaving(value: boolean): void;
    request(path: "/api/column-sort", body: SortPreference & { state: string }): Promise<unknown>;
    announce(message: string, error?: boolean): void;
    render(resetState: string | null): void;
    load(): Promise<void>;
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
            ports.announce(`${data.states[state]}已按更新时间${order}排列。`);
        } catch (error) {
            ports.snapshot().columnSorts = previous;
            ports.announce(error instanceof Error ? error.message : String(error), true);
        } finally {
            ports.invalidateSnapshot();
            ports.setSaving(false);
            ports.render(null);
            void ports.load();
        }
    };
}
