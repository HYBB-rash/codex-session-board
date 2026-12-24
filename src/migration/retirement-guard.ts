import { isUuid } from "../extensions/desktop/identity.js";
import { retirementIssue } from "../i18n/command/retirement.js";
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
        throw retirementIssue("marker");
}
