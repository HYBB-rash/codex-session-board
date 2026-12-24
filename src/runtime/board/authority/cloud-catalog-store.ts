import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { cloudTime } from "../../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectory,
    cloudConversation,
    cloudReplyTime,
    isCloudProjectId,
    retainCloudArchiveConfirmation,
    retainCloudReplyTime,
} from "../../../extensions/cloud-directory.js";
import { validCloudOrigin } from "../../../extensions/desktop/cloud-client-catalog.js";
import {
    type CloudChange,
    matchesCloudChange,
} from "../../../extensions/desktop/cloud-mutation.js";
import { isThreadId, type ThreadId } from "../../../extensions/desktop/identity.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { allowErrno, atomicWrite, withRecordLock } from "../../../installer/system-files.js";
import { object } from "../../../object.js";
import { runBoardStorageWrite } from "./storage-worker.js";

type CloudCatalogueSnapshot = Pick<CloudDirectory, "conversations" | "projects"> & {
    checkedAt: number;
    conflicts?: ThreadId[];
    withdrawn?: ThreadId[];
};
type UnboundRow = { id: ThreadId; raw: unknown };
type CatalogueState = CloudCatalogueSnapshot & {
    confirmedAt: Record<string, number>;
    unbound?: UnboundRow[];
};

type CatalogueWrite =
    | { kind: "merge"; input: CloudCatalogueSnapshot; explicit: boolean }
    | {
          kind: "confirm";
          id: ThreadId;
          value: unknown;
          change: CloudChange;
          expected?: CloudConversation;
      }
    | { kind: "confirm-history"; row: CloudConversation }
    | {
          kind: "observe";
          id: ThreadId;
          value: unknown;
          checkedAt: number;
          stamp: number | undefined;
          previous: string | undefined;
      };

function cachedConversation(value: unknown, persisted = false) {
    const row = object<keyof CloudConversation>(value);
    if (!validCloudOrigin(row?.origin)) throw new Error(cloudIssue.originEvidence);
    const summary = cloudConversation({
        id: row?.id,
        title: row?.title,
        conversation_origin: row?.origin,
        is_archived: row?.archived,
        gizmo_id: row?.projectId,
        create_time: row?.createdAt,
        update_time: row?.updatedAt,
        is_read_only: row?.nativeReadOnly,
    });
    if (row?.titleMissing === true) summary.titleMissing = true;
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
        throw new Error(cloudIssue.catalogSnapshot);
    const cards = conversations.map((row) => cachedConversation(row, persisted));
    const directories = projects.map((entry: unknown) => {
        const { id, title, titleMissing } = object(entry) ?? {};
        if (!isCloudProjectId(id) || typeof title !== "string")
            throw new Error(cloudIssue.snapshotProject);
        return { id, title, ...(titleMissing === true && { titleMissing: true as const }) };
    });
    if (
        new Set(cards.map(({ id }) => id)).size !== cards.length ||
        new Set(directories.map(({ id }) => id)).size !== directories.length
    )
        throw new Error(cloudIssue.snapshotDuplicate);
    const { conflicts, withdrawn } = object(value) ?? {};
    const revoked = checkedWithdrawals(withdrawn);
    if (conflicts !== undefined && (!Array.isArray(conflicts) || !conflicts.every(isThreadId)))
        throw new Error(cloudIssue.invalidConflict);
    return {
        checkedAt,
        conversations: cards.filter(({ id }) => !revoked.has(id)),
        ...(revoked.size && { withdrawn: [...revoked] }),
        projects: directories,
        ...(Array.isArray(conflicts) && conflicts.length && { conflicts }),
    };
}

function storedCatalogue(input: unknown): Omit<CatalogueState, "confirmedAt"> {
    const source = object<"conversations">(input);
    if (!Array.isArray(source?.conversations)) throw new Error(cloudIssue.clientSnapshot);
    const unbound: UnboundRow[] = [];
    const conversations = source.conversations.filter((raw: unknown) => {
        const row = object<"id" | "origin">(raw);
        if (validCloudOrigin(row?.origin)) return true;
        if (!isThreadId(row?.id)) throw new Error(cloudIssue.clientIdentity);
        unbound.push({ id: row.id, raw });
        return false;
    });
    const snapshot = catalogue({ ...source, conversations }, true);
    if (!unbound.length) return snapshot;
    const conflicts = new Set(snapshot.conflicts);
    for (const row of unbound) conflicts.add(row.id);
    return { ...snapshot, conflicts: [...conflicts], unbound };
}

function saveCatalogue(file: string, { unbound, ...snapshot }: CatalogueState) {
    atomicWrite(file, {
        ...snapshot,
        conversations: [...snapshot.conversations, ...(unbound?.map(({ raw }) => raw) ?? [])],
    });
}

function checkedWithdrawals(value: unknown) {
    if (value === undefined) return new Set<ThreadId>();
    if (!Array.isArray(value) || !value.every(isThreadId)) throw new Error(cloudIssue.withdrawals);
    return new Set<ThreadId>(value);
}

function nextSummary(
    previous: CloudConversation | undefined,
    row: CloudConversation,
    protectArchive: boolean,
) {
    if (!previous) return row;
    if ((previous.updatedAt ?? 0) > (row.updatedAt ?? 0)) return previous;
    if (
        protectArchive &&
        previous.archived !== row.archived &&
        (row.updatedAt ?? 0) <= (previous.updatedAt ?? 0)
    )
        return previous;
    return retainCloudArchiveConfirmation(
        retainCloudReplyTime(
            { ...row, createdAt: row.createdAt ?? previous.createdAt },
            cloudReplyTime(previous),
        ),
        previous.archiveConfirmedAt,
    );
}

function mergeRows(cached: CatalogueState | null, next: CloudCatalogueSnapshot, explicit: boolean) {
    const rows = new Map(cached?.conversations.map((row) => [row.id, row]));
    const conflicts = new Set(cached?.conflicts);
    const confirmedAt = { ...cached?.confirmedAt };
    const withdrawn = new Set(cached?.withdrawn);
    for (const row of next.conversations) {
        if (withdrawn.has(row.id) && !explicit) continue;
        withdrawn.delete(row.id);
        if ((confirmedAt[row.id] ?? 0) >= next.checkedAt) continue;
        const previous = rows.get(row.id);
        if (previous && previous.origin !== row.origin) {
            conflicts.add(row.id);
            continue;
        }
        conflicts.delete(row.id);
        rows.set(
            row.id,
            nextSummary(previous, row, !explicit && confirmedAt[row.id] !== undefined),
        );
        if (explicit && row.archived) confirmedAt[row.id] = next.checkedAt;
    }
    next.conflicts?.forEach((id) => {
        conflicts.add(id);
    });
    applyWithdrawals(next, withdrawn, rows, conflicts, confirmedAt);
    return { rows, conflicts, confirmedAt, withdrawn };
}
function applyWithdrawals(
    next: CloudCatalogueSnapshot,
    withdrawn: Set<ThreadId>,
    rows: Map<ThreadId, CloudConversation>,
    conflicts: Set<ThreadId>,
    confirmedAt: Record<string, number>,
) {
    for (const id of next.withdrawn ?? []) {
        if ((confirmedAt[id] ?? 0) >= next.checkedAt) continue;
        withdrawn.add(id);
        rows.delete(id);
        conflicts.delete(id);
        delete confirmedAt[id];
    }
}

function mergeDirectory(
    file: string,
    cached: CatalogueState | null,
    batch: CloudCatalogueSnapshot,
    explicit: boolean,
) {
    const next = catalogue(batch);
    if (cached?.unbound) {
        const unbound = new Set(cached.unbound.map(({ id }) => id));
        next.conversations = next.conversations.filter(({ id }) => !unbound.has(id));
        if (next.withdrawn) next.withdrawn = next.withdrawn.filter((id) => !unbound.has(id));
    }
    const { rows, conflicts, confirmedAt, withdrawn } = mergeRows(cached, next, explicit);
    const projects = new Map(cached?.projects.map((project) => [project.id, project]));
    for (const project of next.projects) projects.set(project.id, project);
    const merged = {
        checkedAt: cached?.checkedAt ?? next.checkedAt,
        ...(cached?.unbound && { unbound: cached.unbound }),
        conversations: [...rows.values()],
        projects: [...projects.values()],
        confirmedAt,
        ...(conflicts.size && { conflicts: [...conflicts] }),
        ...(withdrawn.size && { withdrawn: [...withdrawn] }),
    };
    if (!isDeepStrictEqual(merged, cached))
        saveCatalogue(file, { ...merged, checkedAt: Math.max(merged.checkedAt, next.checkedAt) });
}

function saveRow(file: string, cached: CatalogueState, row: CloudConversation, verifiedAt: number) {
    const rows = new Map(cached.conversations.map((item) => [item.id, item]));
    rows.set(row.id, row);
    saveCatalogue(file, {
        ...cached,
        conversations: [...rows.values()],
        confirmedAt: { ...cached.confirmedAt, [row.id]: verifiedAt },
    });
}

function saveConfirmation(
    file: string,
    catalogue: CatalogueState | null,
    { id, value, change, expected }: Extract<CatalogueWrite, { kind: "confirm" }>,
) {
    if (catalogue?.withdrawn?.includes(id) || catalogue?.conflicts?.includes(id)) return null;
    const row = cachedConversation(value);
    if (row.id !== id || !matchesCloudChange(change, row)) return null;
    const archivedByBoard = change.kind === "archive" && change.archived && !expected?.archived;
    const cached =
        catalogue ??
        (archivedByBoard
            ? { checkedAt: 0, conversations: [], projects: [], confirmedAt: {} }
            : null);
    if (!cached) return row;
    const previous = cached.conversations.find((row) => row.id === id);
    if (previous && previous.origin !== row.origin) return null;
    const verifiedAt = Date.now();
    if ((cached.confirmedAt[id] ?? 0) > verifiedAt) return null;
    const confirmed = retainCloudArchiveConfirmation(
        retainCloudReplyTime(row, cloudReplyTime(previous)),
        previous?.archiveConfirmedAt ?? (archivedByBoard ? verifiedAt / 1000 : undefined),
    );
    saveRow(file, cached, confirmed, verifiedAt);
    return confirmed;
}

function confirmHistory(file: string, cached: CatalogueState | null, row: CloudConversation) {
    const { id } = row;
    if (!cached || cached.withdrawn?.includes(id) || cached.conflicts?.includes(id)) return null;
    const current = cached.conversations.find((item) => item.id === id);
    if (
        !current ||
        current.nativeReadOnly ||
        current.origin !== row.origin ||
        current.archived !== row.archived ||
        current.projectId !== row.projectId ||
        current.updatedAt !== row.updatedAt
    )
        return null;
    const now = Date.now();
    if ((cached.confirmedAt[id] ?? 0) > now) return null;
    saveRow(file, cached, current, now);
    return current;
}

function saveObservation(
    file: string,
    cached: CatalogueState | null,
    { id, value, checkedAt, stamp, previous }: Extract<CatalogueWrite, { kind: "observe" }>,
) {
    if (
        !cached ||
        cached.withdrawn?.includes(id) ||
        cached.conflicts?.includes(id) ||
        cached.checkedAt !== checkedAt ||
        cached.confirmedAt[id] !== stamp
    )
        return;
    const current = cached.conversations.find((row) => row.id === id);
    if (JSON.stringify(current) !== previous) return;
    const row = retainCloudArchiveConfirmation(
        retainCloudReplyTime(cachedConversation(value), cloudReplyTime(current)),
        current?.archiveConfirmedAt,
    );
    if (
        row.id !== id ||
        (current && current.origin !== row.origin) ||
        isDeepStrictEqual(row, current)
    )
        return;
    const verifiedAt = Date.now();
    if ((stamp ?? 0) > verifiedAt) return;
    saveRow(file, cached, row, verifiedAt);
    return row;
}

function catalogueStorage(directory: string) {
    function fileFor(scope: string) {
        if (!/^[\da-f]{64}$/.test(scope)) throw new Error(cloudIssue.invalidWorkspace);
        return join(directory, "cloud-catalogues", `${scope}.json`);
    }

    function load(file: string): CatalogueState | null {
        const contents = allowErrno(() => readFileSync(file, "utf8"), "ENOENT");
        if (!contents) return null;
        try {
            const input: unknown = JSON.parse(contents.value);
            const snapshot = storedCatalogue(input);
            const stamps = object(object<"confirmedAt">(input)?.confirmedAt);
            const confirmedAt = Object.fromEntries(
                [...snapshot.conversations, ...(snapshot.unbound ?? [])].flatMap(({ id }) => {
                    const stamp = stamps?.[id];
                    return typeof stamp === "number" && Number.isSafeInteger(stamp) && stamp > 0
                        ? [[id, stamp] as const]
                        : [];
                }),
            );
            return { ...snapshot, confirmedAt };
        } catch {
            throw new Error(cloudIssue.damagedCatalog);
        }
    }

    function write(scope: string, update: CatalogueWrite) {
        const file = fileFor(scope);
        return runBoardStorageWrite([__filename, directory], [scope, update], () =>
            withRecordLock(file, () => {
                const cached = load(file);
                switch (update.kind) {
                    case "merge":
                        mergeDirectory(file, cached, update.input, update.explicit);
                        break;
                    case "confirm":
                        if (
                            update.expected &&
                            !isDeepStrictEqual(
                                cached?.conversations.find((row) => row.id === update.id),
                                update.expected,
                            )
                        )
                            return null;
                        return saveConfirmation(file, cached, update);
                    case "confirm-history":
                        return confirmHistory(file, cached, update.row);
                    case "observe":
                        return saveObservation(file, cached, update) ?? null;
                }
                return null;
            }),
        );
    }

    return { fileFor, load, write };
}

export function cloudCatalogueStore(directory: string) {
    const { fileFor, load, write } = catalogueStorage(directory);
    return {
        includeArchiveConfirmation(scope: string) {
            let saved: Map<ThreadId, CloudConversation> | undefined;
            return (row: CloudConversation) => {
                if (!row.archived) return row;
                if (!saved) {
                    const catalog = load(fileFor(scope));
                    const unavailable = new Set(catalog?.conflicts);
                    saved = new Map(
                        catalog?.conversations
                            .filter((item) => !unavailable.has(item.id))
                            .map((item) => [item.id, item]),
                    );
                }
                const previous = saved.get(row.id);
                return previous?.origin === row.origin
                    ? retainCloudArchiveConfirmation(row, previous.archiveConfirmedAt)
                    : row;
            };
        },
        snapshot(scope: string): CloudCatalogueSnapshot | null {
            const cached = load(fileFor(scope));
            if (!cached) return null;
            const { confirmedAt: _stamps, unbound: _legacy, ...snapshot } = cached;
            return snapshot;
        },
        merge(scope: string, input: CloudCatalogueSnapshot, explicit = false) {
            write(scope, { kind: "merge", input, explicit });
        },
        confirm(
            scope: string,
            id: ThreadId,
            value: unknown,
            change: CloudChange,
            expected?: CloudConversation,
        ) {
            return (
                write(scope, {
                    kind: "confirm",
                    id,
                    value,
                    change,
                    ...(expected && { expected }),
                }) ?? undefined
            );
        },
        confirmHistory(scope: string, row: CloudConversation) {
            return write(scope, { kind: "confirm-history", row }) ?? undefined;
        },
        observe(scope: string, id: ThreadId) {
            const snapshot = load(fileFor(scope));
            if (!snapshot) return;
            const { checkedAt, confirmedAt } = snapshot;
            const stamp = confirmedAt[id];
            const previous = JSON.stringify(snapshot.conversations.find((row) => row.id === id));
            return (value: unknown) => {
                return write(scope, { kind: "observe", id, value, checkedAt, stamp, previous });
            };
        },
    };
}

if (require.main === module) {
    const directory = process.argv[2];
    if (!directory || !process.getBuiltinModule("node:sqlite"))
        throw new Error(cloudIssue.catalogWorker);
    const [scope, update] = JSON.parse(readFileSync(0, "utf8")) as [string, CatalogueWrite];
    process.stdout.write(JSON.stringify(catalogueStorage(directory).write(scope, update)));
}
