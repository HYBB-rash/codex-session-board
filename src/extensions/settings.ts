import { storageIssue } from "../i18n/wire/storage.js";
import type { BoardMode } from "./placement.js";

export interface BoardSettings {
    mode: BoardMode;
    taskState: "host" | "migration";
    projectManagement?: boolean;
    recentResults?: boolean;
    recentReplySort?: boolean;
    cloudSessionScopes?: string[];
    pageSize: number;
    maxPages: number;
    historyPerPoll: number;
    writableThreadIds?: string[];
}

export const defaults: BoardSettings = {
    mode: "four",
    taskState: "host",
    pageSize: 100,
    maxPages: 100,
    historyPerPoll: 20,
};

const accepts = {
    mode: (value: unknown) => value === "four" || value === "five" || value === "legacy",
    pageSize: (value: unknown) => positiveInteger(value) && value <= 0xffffffff,
    maxPages: positiveInteger,
    historyPerPoll: positiveInteger,
    taskState: (value: unknown) => value === undefined || value === "host" || value === "migration",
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
    if (raw === undefined && !imported) return { ...defaults, taskState: "host" };
    if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw)))
        throw new Error(storageIssue.config);
    const merged = {
        ...defaults,
        ...(imported && !Array.isArray(raw) && imported()),
        ...(raw as Partial<BoardSettings> | undefined),
    };
    const fields = Object.entries(accepts).flatMap(([field, check]) => {
        const value = merged[field as keyof BoardSettings];
        if (!check(value)) throw new Error(storageIssue.settings);
        return value === undefined ? [] : [[field, value]];
    });
    const settings = Object.fromEntries(fields) as BoardSettings;
    const taskState = (raw as Partial<BoardSettings> | undefined)?.taskState ?? "migration";
    return { ...settings, mode: "four", taskState };
}

export function withCloudWorkspace(settings: BoardSettings, scope: string, enabled: boolean) {
    const scopes = settings.cloudSessionScopes?.filter((value) => value !== scope) ?? [];
    if (enabled) scopes.push(scope);
    return { ...settings, cloudSessionScopes: scopes };
}

function positiveInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
