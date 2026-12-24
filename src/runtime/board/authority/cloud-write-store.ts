import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
    type CloudConversation,
    isCloudProjectId,
    sameCloudTime,
} from "../../../extensions/cloud-directory.js";
import {
    type CloudChange,
    readCloudArchiveTurn,
    supportedCloudChange,
    writableCloudOrigin,
} from "../../../extensions/desktop/cloud-mutation.js";
import { isThreadId, isUuid, type ThreadId } from "../../../extensions/desktop/identity.js";
import { createCardCache } from "../../../extensions/records.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { withRecordLock } from "../../../installer/system-files.js";
import { runBoardStorageWrite } from "./storage-worker.js";

export type PendingCloudWrite = {
    id: ThreadId;
    change: CloudChange;
    retryAt?: number;
};

export type JournalWrite = PendingCloudWrite & {
    receipt: string;
    archive?: { origin: string | null; generation: string; clientStartedAt?: number };
    writer?: { pid: number; created: string };
};

function selectionMatches({ change, archive }: JournalWrite, row: CloudConversation) {
    if (archive) return archive.origin === row.origin;
    if (change.kind !== "archive" || !change.turn) return true;
    const turn = readCloudArchiveTurn(change.turn);
    if (!turn) return false;
    if (!("snapshot" in turn)) return true;
    try {
        const values: unknown = JSON.parse(turn.snapshot);
        return Array.isArray(values) && values[0] === row.origin;
    } catch {
        return false;
    }
}

export function matchesArchiveIdentity(write: JournalWrite, row: CloudConversation) {
    const { change } = write;
    if (
        change.kind !== "archive" ||
        typeof change.archived !== "boolean" ||
        !Number.isFinite(change.updatedAt)
    )
        return false;
    const updated = row.updatedAt ?? 0;
    return (
        isUuid(write.receipt) &&
        write.id === row.id &&
        writableCloudOrigin(row.origin) &&
        !row.storedOnly &&
        !row.nativeReadOnly &&
        (updated >= change.updatedAt || sameCloudTime(updated, change.updatedAt)) &&
        selectionMatches(write, row)
    );
}

type HistoricalProjectWrite = Omit<JournalWrite, "change"> & {
    change: { kind: "project"; projectId: string | null; previousProjectId: string | null };
};
type StoredWrite = JournalWrite | HistoricalProjectWrite;

function active(entry: StoredWrite): entry is JournalWrite {
    return (
        isThreadId(entry?.id) &&
        typeof entry.receipt === "string" &&
        supportedCloudChange(entry.change)
    );
}

function historicalProject(entry: StoredWrite): entry is HistoricalProjectWrite {
    if (!isThreadId(entry?.id) || entry.change?.kind !== "project") return false;
    const { projectId, previousProjectId } = entry.change;
    return (
        (projectId === null || isCloudProjectId(projectId)) &&
        (previousProjectId === null || isCloudProjectId(previousProjectId))
    );
}

type Replacement = [
    scope: string,
    id: ThreadId,
    expected: JournalWrite | null,
    next: JournalWrite | null,
];

export function cloudWriteStore(directory: string) {
    const file = join(directory, "cloud-writes.json");
    const records = createCardCache<StoredWrite>(file);

    function replace(...args: Replacement) {
        const [, id, expected, next] = args;
        if (
            (expected && (!active(expected) || expected.id !== id)) ||
            (next && (!active(next) || next.id !== id))
        )
            return false;
        return runBoardStorageWrite([__filename, directory], args, () =>
            withRecordLock(file, () => {
                const [scope, id, expected, next] = args;
                const rows = records.read(scope);
                const index = rows.findIndex((row) => active(row) && row.id === id);
                if (!isDeepStrictEqual(rows[index] ?? null, expected)) return false;
                const position = index === -1 ? rows.length : index;
                const replacement = next ? [next] : [];
                rows.splice(position, 1, ...replacement);
                records.save(scope, rows);
                return true;
            }),
        );
    }

    return {
        read: (scope: string) => records.read(scope).filter(active),
        historicalProjects: (scope: string): readonly HistoricalProjectWrite[] =>
            records.read(scope).filter(historicalProject),
        replace,
    };
}

if (require.main === module) {
    const directory = process.argv[2];
    if (!directory || !process.getBuiltinModule("node:sqlite"))
        throw new Error(cloudIssue.writeWorker);
    const args = JSON.parse(readFileSync(0, "utf8")) as Replacement;
    process.stdout.write(JSON.stringify(cloudWriteStore(directory).replace(...args)));
}
