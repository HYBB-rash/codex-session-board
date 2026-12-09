import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { cloudTime } from "../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectory,
    cloudConversation,
    cloudReplyTime,
    isCloudProjectId,
    retainCloudArchiveConfirmation,
    retainCloudReplyTime,
} from "../../extensions/cloud-directory.js";
import { type CloudChange, matchesCloudChange } from "../../extensions/desktop/cloud-mutation.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import { atomicWrite } from "../../extensions/records.js";
import { allowErrno } from "../../installer/system-files.js";
import { object } from "../../object.js";

export type CloudCatalogueSnapshot = Pick<CloudDirectory, "conversations" | "projects"> & {
    checkedAt: number;
};
type CatalogueState = CloudCatalogueSnapshot & { confirmedAt: Record<string, number> };

function cachedConversation(value: unknown, persisted = false) {
    const row = object<keyof CloudConversation>(value);
    const summary = cloudConversation({
        id: row?.id,
        title: row?.title,
        conversation_origin: row?.origin,
        is_archived: row?.archived,
        gizmo_id: row?.projectId,
        create_time: row?.createdAt,
        update_time: row?.updatedAt,
    });
    const activity = object<"replyAt">(row?.activity);
    const replyAt = activity?.replyAt !== undefined ? activity.replyAt : row?.recentReplyAt;
    const time =
        typeof replyAt === "number"
            ? (cloudTime(replyAt) ?? undefined)
            : replyAt === null
              ? null
              : undefined;
    const confirmedAt = persisted ? cloudTime(row?.archiveConfirmedAt) : null;
    return retainCloudArchiveConfirmation(
        retainCloudReplyTime(summary, time),
        confirmedAt ?? undefined,
    );
}

function catalogue(value: unknown, persisted = false): CloudCatalogueSnapshot {
    const { checkedAt, conversations, projects } = object(value) ?? {};
    if (
        typeof checkedAt !== "number" ||
        !Number.isSafeInteger(checkedAt) ||
        checkedAt < (persisted ? 0 : 1) ||
        !Array.isArray(conversations) ||
        !Array.isArray(projects)
    )
        throw new Error("云端目录快照无效");
    const cards = conversations.map((row) => cachedConversation(row, persisted));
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

function saveRow(file: string, cached: CatalogueState, row: CloudConversation, verifiedAt: number) {
    const rows = new Map(cached.conversations.map((item) => [item.id, item]));
    rows.set(row.id, row);
    atomicWrite(file, {
        ...cached,
        conversations: [...rows.values()],
        confirmedAt: { ...cached.confirmedAt, [row.id]: verifiedAt },
    });
}

function mergeSavedCatalogue(
    next: CloudCatalogueSnapshot,
    cached: CatalogueState | null,
): CatalogueState {
    const rows = new Map(next.conversations.map((row) => [row.id, row]));
    const confirmedAt: Record<string, number> = {};
    for (const row of cached?.conversations ?? []) {
        const stamp = cached?.confirmedAt[row.id];
        if (stamp !== undefined && stamp >= next.checkedAt) {
            rows.set(row.id, row);
            confirmedAt[row.id] = stamp;
        } else {
            const current = rows.get(row.id);
            if (current)
                rows.set(
                    row.id,
                    retainCloudArchiveConfirmation(
                        retainCloudReplyTime(current, cloudReplyTime(row)),
                        row.archiveConfirmedAt,
                    ),
                );
        }
    }
    return { ...next, conversations: [...rows.values()], confirmedAt };
}

export function cloudCatalogueStore(directory: string) {
    function fileFor(scope: string) {
        if (!/^[\da-f]{64}$/.test(scope)) throw new Error("无效的云端工作区");
        return join(directory, "cloud-catalogues", `${scope}.json`);
    }

    function load(file: string): CatalogueState | null {
        const contents = allowErrno(() => readFileSync(file, "utf8"), "ENOENT");
        if (!contents) return null;
        try {
            const input: unknown = JSON.parse(contents.value);
            const snapshot = catalogue(input, true);
            const stamps = object(object<"confirmedAt">(input)?.confirmedAt);
            const confirmedAt = Object.fromEntries(
                snapshot.conversations.flatMap(({ id }) => {
                    const stamp = stamps?.[id];
                    return typeof stamp === "number" && Number.isSafeInteger(stamp) && stamp > 0
                        ? [[id, stamp] as const]
                        : [];
                }),
            );
            return { ...snapshot, confirmedAt };
        } catch {
            return null;
        }
    }

    return {
        includeArchiveConfirmation(scope: string) {
            let stamps: Map<ThreadId, number | undefined> | undefined;
            return (row: CloudConversation) => {
                if (!row.archived) return row;
                stamps ??= new Map(
                    load(fileFor(scope))?.conversations.map(({ id, archiveConfirmedAt }) => [
                        id,
                        archiveConfirmedAt,
                    ]),
                );
                return retainCloudArchiveConfirmation(row, stamps.get(row.id));
            };
        },
        snapshot(scope: string, input?: unknown): CloudCatalogueSnapshot | null {
            const file = fileFor(scope);
            const cached = load(file);
            if (input === undefined) {
                if (!cached) return null;
                const { checkedAt, conversations, projects } = cached;
                return { checkedAt, conversations, projects };
            }
            const next = catalogue(input);
            if (next.checkedAt < (cached?.checkedAt ?? 0)) return null;
            atomicWrite(file, mergeSavedCatalogue(next, cached));
            return null;
        },
        confirm(scope: string, id: ThreadId, value: unknown, change: CloudChange) {
            const row = cachedConversation(value);
            if (row.id !== id || !matchesCloudChange(change, row)) return;
            const file = fileFor(scope);
            const archivedByBoard = change.kind === "archive" && change.archived;
            const cached =
                load(file) ??
                (archivedByBoard
                    ? { checkedAt: 0, conversations: [], projects: [], confirmedAt: {} }
                    : null);
            if (!cached) return row;
            const previous = cached.conversations.find((row) => row.id === id);
            const verifiedAt = Date.now();
            if ((cached.confirmedAt[id] ?? 0) > verifiedAt) return;
            const confirmed = retainCloudArchiveConfirmation(
                retainCloudReplyTime(row, cloudReplyTime(previous)),
                previous?.archiveConfirmedAt ?? (archivedByBoard ? verifiedAt / 1000 : undefined),
            );
            saveRow(file, cached, confirmed, verifiedAt);
            return confirmed;
        },
        observe(scope: string, id: ThreadId) {
            const file = fileFor(scope);
            const snapshot = load(file);
            if (!snapshot) return;
            const { checkedAt, confirmedAt } = snapshot;
            const stamp = confirmedAt[id];
            const previous = snapshot.conversations.find((row) => row.id === id);
            return (value: unknown) => {
                const cached = load(file);
                if (!cached || cached.checkedAt !== checkedAt || cached.confirmedAt[id] !== stamp)
                    return;
                const current = cached.conversations.find((row) => row.id === id);
                if (!isDeepStrictEqual(previous, current)) return;
                const row = retainCloudArchiveConfirmation(
                    retainCloudReplyTime(cachedConversation(value), cloudReplyTime(previous)),
                    previous?.archiveConfirmedAt,
                );
                if (row.id !== id || isDeepStrictEqual(row, previous)) return;
                const verifiedAt = Date.now();
                if ((stamp ?? 0) <= verifiedAt) saveRow(file, cached, row, verifiedAt);
            };
        },
    };
}
