import type { BoardMode } from "./placement.js";

export interface BoardSettings {
    mode: BoardMode;
    taskState?: "host" | "migration";
    taskSidebar?: boolean;
    projectManagement?: boolean;
    recentResults?: boolean;
    recentReplySort?: boolean;
    cloudSessionScopes?: string[];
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

const accepts = {
    mode: (value: unknown) => value === "four" || value === "five" || value === "legacy",
    syncTitles: (value: unknown) => typeof value === "boolean",
    pageSize: (value: unknown) => positiveInteger(value) && value <= 0xffffffff,
    maxPages: positiveInteger,
    historyPerPoll: positiveInteger,
    taskState: (value: unknown) => value === undefined || value === "host" || value === "migration",
    taskSidebar: (value: unknown) => value === undefined || typeof value === "boolean",
    projectManagement: (value: unknown) => value === undefined || typeof value === "boolean",
    recentResults: (value: unknown) => value === undefined || typeof value === "boolean",
    recentReplySort: (value: unknown) => value === undefined || typeof value === "boolean",
    cloudSessionScopes: (value: unknown) =>
        value === undefined ||
        (Array.isArray(value) &&
            value.every((scope) => typeof scope === "string" && /^[\da-f]{64}$/.test(scope))),
    writableThreadIds: (value: unknown) =>
        value === undefined ||
        (Array.isArray(value) &&
            value.every((id) => typeof id === "string" && /^[\da-f-]{36}$/i.test(id))),
} satisfies Record<keyof BoardSettings, (value: unknown) => boolean>;

export function readSettings(
    raw: unknown,
    imported?: () => Partial<BoardSettings> | undefined,
): BoardSettings {
    if (raw === undefined && !imported) return defaults;
    if (raw !== undefined && (!raw || typeof raw !== "object"))
        throw new Error("看板配置应为 JSON 对象");
    const merged = {
        ...defaults,
        ...(imported && !Array.isArray(raw) && imported()),
        ...(raw as Partial<BoardSettings> | undefined),
    };
    const fields = Object.entries(accepts).flatMap(([field, check]) => {
        const value = merged[field as keyof BoardSettings];
        if (!check(value)) throw new Error("看板状态模式、标题同步或分页配置不合法");
        return value === undefined ? [] : [[field, value]];
    });
    return Object.fromEntries(fields) as BoardSettings;
}

export function withCloudWorkspace(settings: BoardSettings, scope: string, enabled: boolean) {
    const scopes = settings.cloudSessionScopes?.filter((value) => value !== scope) ?? [];
    if (enabled) scopes.push(scope);
    return { ...settings, cloudSessionScopes: scopes };
}

function positiveInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
