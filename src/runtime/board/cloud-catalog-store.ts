import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
    type CloudConversation,
    type CloudDirectory,
    cloudConversation,
    isCloudProjectId,
} from "../../extensions/cloud-directory.js";
import { atomicWrite } from "../../extensions/records.js";
import { allowErrno } from "../../installer/system-files.js";
import { object } from "../../object.js";

export type CloudCatalogueSnapshot = Pick<CloudDirectory, "conversations" | "projects"> & {
    checkedAt: number;
};

function cachedConversation(value: unknown) {
    const row = object<keyof CloudConversation>(value);
    return cloudConversation({
        id: row?.id,
        title: row?.title,
        conversation_origin: row?.origin,
        is_archived: row?.archived,
        gizmo_id: row?.projectId,
        create_time: row?.createdAt,
        update_time: row?.updatedAt,
    });
}

function catalogue(value: unknown): CloudCatalogueSnapshot {
    const { checkedAt, conversations, projects } = object(value) ?? {};
    if (
        typeof checkedAt !== "number" ||
        !Number.isSafeInteger(checkedAt) ||
        checkedAt <= 0 ||
        !Array.isArray(conversations) ||
        !Array.isArray(projects)
    )
        throw new Error("云端目录快照无效");
    const cards = conversations.map(cachedConversation);
    const directories = projects.map((entry: unknown) => {
        const { id, title } = object(entry) ?? {};
        if (!isCloudProjectId(id) || typeof title !== "string")
            throw new Error("云端目录快照的项目无效");
        return { id, title };
    });
    if (
        new Set(cards.map(({ id }) => id)).size !== cards.length ||
        new Set(directories.map(({ id }) => id)).size !== directories.length
    )
        throw new Error("云端目录快照含重复 ID");
    return { checkedAt, conversations: cards, projects: directories };
}

export function cloudCatalogueStore(directory: string) {
    function load(file: string) {
        const contents = allowErrno(() => readFileSync(file, "utf8"), "ENOENT");
        if (!contents) return null;
        try {
            return catalogue(JSON.parse(contents.value));
        } catch {
            return null;
        }
    }
    return (scope: string, input?: unknown) => {
        if (!/^[\da-f]{64}$/.test(scope)) throw new Error("无效的云端工作区");
        const file = join(directory, "cloud-catalogues", `${scope}.json`);
        const cached = load(file);
        if (input === undefined) return cached;
        const next = catalogue(input);
        if (next.checkedAt >= (cached?.checkedAt ?? 0)) atomicWrite(file, next);
        return null;
    };
}
