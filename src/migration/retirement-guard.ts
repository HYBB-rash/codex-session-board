import { isUuid } from "../extensions/desktop/identity.js";
import { object } from "../object.js";

export const priorityGuardFile = "migration-v1.json";
export interface PriorityGuard {
    schema: 1;
    scope: string;
    storeId: string;
    digest: string;
    blocked: string[];
}

export function readPriorityBlocks(data: unknown, scope: string, storeId: string) {
    const record = object<keyof PriorityGuard>(data);
    if (
        record?.schema !== 1 ||
        record.scope !== scope ||
        record.storeId !== storeId ||
        typeof record.digest !== "string" ||
        !/^[a-f\d]{64}$/.test(record.digest) ||
        !Array.isArray(record.blocked) ||
        !record.blocked.every(isUuid)
    )
        throw new Error("优先级迁移回执无效，请核对主机与账号");
    return new Set<string>(record.blocked);
}

export function needsPriorityMigration(names: readonly string[]) {
    return names.some((name) => name.startsWith("todo.") && name.endsWith(".json"));
}
