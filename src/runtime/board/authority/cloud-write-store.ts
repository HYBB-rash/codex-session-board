import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { CloudChange } from "../../../extensions/desktop/cloud-mutation.js";
import type { ThreadId } from "../../../extensions/desktop/identity.js";
import { createCardCache } from "../../../extensions/records.js";
import { withRecordLock } from "../../../installer/system-files.js";
import { runBoardStorageWrite } from "./storage-worker.js";

export type PendingCloudWrite = {
    id: ThreadId;
    change: CloudChange;
    retryAt?: number;
};

export type JournalWrite = PendingCloudWrite & {
    receipt: string;
    writer?: { pid: number; created: string };
};

type Replacement = [
    scope: string,
    id: ThreadId,
    expected: JournalWrite | null,
    next: JournalWrite | null,
];

export function cloudWriteStore(directory: string) {
    const file = join(directory, "cloud-writes.json");
    const records = createCardCache<JournalWrite>(file);

    function replace(...args: Replacement) {
        return runBoardStorageWrite([__filename, directory], args, () =>
            withRecordLock(file, () => {
                const [scope, id, expected, next] = args;
                const rows = records.read(scope);
                const index = rows.findIndex((row) => row.id === id);
                if (!isDeepStrictEqual(rows[index] ?? null, expected)) return false;
                const position = index === -1 ? rows.length : index;
                const replacement = next ? [next] : [];
                rows.splice(position, 1, ...replacement);
                records.save(scope, rows);
                return true;
            }),
        );
    }

    return { read: records.read, replace };
}

if (require.main === module) {
    const directory = process.argv[2];
    if (!directory || !process.getBuiltinModule("node:sqlite"))
        throw new Error("Invalid cloud write storage worker");
    const args = JSON.parse(readFileSync(0, "utf8")) as Replacement;
    process.stdout.write(JSON.stringify(cloudWriteStore(directory).replace(...args)));
}
