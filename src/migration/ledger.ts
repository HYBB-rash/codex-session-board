import type { ArchiveItem, ArchiveState, BoardLedger } from "../extensions/archive.js";
import { isThreadId } from "../extensions/desktop/connection.js";
import { projectPendingDrafts } from "./drafts.js";
import type {
    LegacyAccountBinding,
    LegacyImportDatabase,
    MigratedBoard,
    OldRow,
} from "./projection.js";

const statuses: ArchiveState[] = [
    "awaiting",
    "pending",
    "archived",
    "verified",
    "newInput",
    "rejected",
];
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
    const status = statuses.find((value) => value === rawStatus);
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
        id: id.host === "local" ? id.thread : JSON.stringify([id.host, id.thread]),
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
    const batches = board.databases.flatMap((database) =>
        database.archiveBatches.flatMap(({ id, created_at, finished_at }) => {
            if (typeof id !== "string" || typeof created_at !== "number") return [];
            const items = database.archiveItems
                .filter(({ batch_id }) => batch_id === id)
                .sort(({ position: left }, { position: right }) => Number(left) - Number(right))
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
        }),
    );
    return {
        batches: batches.sort((left, right) => right.createdAt - left.createdAt),
        columnSorts: board.columnSorts,
        pendingDrafts: board.databases.flatMap((database) =>
            projectPendingDrafts(database, binding),
        ),
    };
}
