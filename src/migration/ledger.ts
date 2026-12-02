import { type ArchiveItem, archiveStates } from "../extensions/archive.js";
import { encodeCardId, isThreadId } from "../extensions/desktop/identity.js";
import type { BoardLedger } from "../extensions/ledger.js";
import { projectPendingDrafts } from "./drafts.js";
import type {
    LegacyAccountBinding,
    LegacyImportDatabase,
    MigratedBoard,
    OldRow,
} from "./projection.js";

function identify(raw: string, database: LegacyImportDatabase, binding: LegacyAccountBinding) {
    if (isThreadId(raw)) return { host: database.hostId, thread: raw };
    if (!raw.startsWith("remote:")) return undefined;
    const key: unknown = JSON.parse(raw.slice("remote:".length));
    if (!Array.isArray(key) || key.length !== 3 || key[0] !== "codex") return undefined;
    const [, source, thread] = key;
    if (
        typeof source !== "string" ||
        !isThreadId(thread) ||
        !Object.hasOwn(binding.hosts, source)
    ) {
        return undefined;
    }
    const host = binding.hosts[source];
    return host ? { host, thread } : undefined;
}

function itemFrom(
    { id: rawId, target: rawTarget, status: rawStatus, reason, checked_at }: OldRow,
    database: LegacyImportDatabase,
    binding: LegacyAccountBinding,
): ArchiveItem | undefined {
    if (typeof rawId !== "string" || typeof rawTarget !== "string") return undefined;
    const id = identify(rawId, database, binding);
    const target = JSON.parse(rawTarget) as Partial<ArchiveItem> | null;
    const status = archiveStates.find((value) => value === rawStatus);
    if (
        !id ||
        !status ||
        target?.id !== rawId ||
        typeof target.title !== "string" ||
        typeof target.version !== "number" ||
        !Number.isSafeInteger(target.version) ||
        target.version < 0 ||
        typeof target.inputVersion !== "number" ||
        !Number.isSafeInteger(target.inputVersion) ||
        target.inputVersion < 0 ||
        (target.sectionVersion !== null && typeof target.sectionVersion !== "string")
    ) {
        return undefined;
    }
    return {
        id: encodeCardId(id.host, id.thread),
        title: target.title,
        version: target.version,
        inputVersion: target.inputVersion,
        sectionVersion: target.sectionVersion,
        status,
        ...(typeof reason === "string" ? { message: reason } : {}),
        ...(typeof checked_at === "number" && Number.isFinite(checked_at)
            ? { checkedAt: checked_at }
            : {}),
    };
}

export function projectLedger(board: MigratedBoard, binding: LegacyAccountBinding): BoardLedger {
    const batches = board.databases.flatMap((database) => {
        const byBatch = new Map<string, OldRow[]>();
        for (const item of database.archiveItems) {
            const { batch_id: id } = item;
            if (typeof id !== "string") continue;
            const items = byBatch.get(id);
            if (items) items.push(item);
            else byBatch.set(id, [item]);
        }
        return database.archiveBatches.flatMap(({ id, created_at, finished_at }) => {
            if (typeof id !== "string" || typeof created_at !== "number") return [];
            const items = (byBatch.get(id) ?? [])
                .toSorted(({ position: left }, { position: right }) => Number(left) - Number(right))
                .flatMap((item) => itemFrom(item, database, binding) ?? []);
            if (items.length === 0) return [];
            return [
                {
                    id:
                        database.hostId === "local"
                            ? id
                            : JSON.stringify(["legacy", database.sourceHostId, id]),
                    createdAt: created_at,
                    finishedAt: typeof finished_at === "number" ? finished_at : null,
                    items,
                },
            ];
        });
    });
    return {
        batches: batches.sort((left, right) => right.createdAt - left.createdAt),
        columnSorts: board.columnSorts,
        pendingDrafts: board.databases.flatMap((database) =>
            projectPendingDrafts(database, binding),
        ),
    };
}
