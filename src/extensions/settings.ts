import type { BoardMode } from "./placement.js";

export interface BoardSettings {
    mode: BoardMode;
    taskState?: "host" | "migration";
    projectManagement?: boolean;
    syncTitles: boolean;
    pageSize: number;
    maxPages: number;
    historyPerPoll: number;
    writableThreadIds?: string[];
}

export const defaults: BoardSettings = {
    mode: "four",
    syncTitles: false,
    pageSize: 100,
    maxPages: 100,
    historyPerPoll: 20,
};

export function readSettings(
    raw: unknown,
    imported?: () => Partial<BoardSettings> | undefined,
): BoardSettings {
    if (raw === undefined && !imported) return defaults;
    if (raw !== undefined && (!raw || typeof raw !== "object"))
        throw new Error("看板配置应为 JSON 对象");
    const {
        mode,
        taskState,
        projectManagement,
        syncTitles,
        pageSize,
        maxPages,
        historyPerPoll,
        writableThreadIds,
    } = {
        ...defaults,
        ...(imported && !Array.isArray(raw) && imported()),
        ...(raw as Partial<BoardSettings> | undefined),
    };
    if (
        !["four", "five", "legacy"].includes(mode) ||
        (taskState !== undefined && !["host", "migration"].includes(taskState)) ||
        (projectManagement !== undefined && typeof projectManagement !== "boolean") ||
        typeof syncTitles !== "boolean" ||
        !positiveInteger(pageSize) ||
        pageSize > 0xffffffff ||
        !positiveInteger(maxPages) ||
        !positiveInteger(historyPerPoll) ||
        (writableThreadIds !== undefined &&
            (!Array.isArray(writableThreadIds) ||
                !writableThreadIds.every(
                    (id) => typeof id === "string" && /^[\da-f-]{36}$/i.test(id),
                )))
    ) {
        throw new Error("看板状态模式、标题同步或分页配置不合法");
    }
    return {
        mode,
        syncTitles,
        pageSize,
        maxPages,
        historyPerPoll,
        ...(taskState !== undefined && { taskState }),
        ...(projectManagement !== undefined && { projectManagement }),
        ...(writableThreadIds !== undefined && { writableThreadIds }),
    };
}

function positiveInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value > 0;
}
