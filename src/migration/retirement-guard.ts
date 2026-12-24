import { isUuid } from "../extensions/desktop/identity.js";
import { object } from "../object.js";

export function checkArchivedMarker(data: unknown, scope: string, storeId: string) {
    const record = object<"schema" | "scope" | "storeId" | "digest" | "blocked">(data);
    if (
        record?.schema !== 1 ||
        record.scope !== scope ||
        record.storeId !== storeId ||
        typeof record.digest !== "string" ||
        !/^[a-f\d]{64}$/.test(record.digest) ||
        !Array.isArray(record.blocked) ||
        !record.blocked.every(isUuid)
    )
        throw new Error("旧迁移回执无效，请核对主机与账号");
}
