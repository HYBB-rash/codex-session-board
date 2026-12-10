import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { CloudChange } from "../../../extensions/desktop/cloud-mutation.js";
import type { ThreadId } from "../../../extensions/desktop/identity.js";
import { createCardCache, withRecordLock } from "../../../extensions/records.js";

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

    function replace(...args: Replacement): boolean {
        if (!process.getBuiltinModule("node:sqlite")) {
            const result = execFileSync(
                process.execPath,
                ["--experimental-sqlite", __filename, directory],
                {
                    input: JSON.stringify(args),
                    encoding: "utf8",
                    windowsHide: true,
                    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
                },
            );
            return result === "true";
        }
        const [scope, id, expected, next] = args;
        return withRecordLock(file, () => {
            const rows = records.read(scope);
            const index = rows.findIndex((row) => row.id === id);
            if (!isDeepStrictEqual(rows[index] ?? null, expected)) return false;
            if (index === -1) {
                if (next) rows.push(next);
            } else if (next) {
                rows[index] = next;
            } else {
                rows.splice(index, 1);
            }
            records.save(scope, rows);
            return true;
        });
    }

    return { read: records.read, replace };
}

if (require.main === module) {
    const directory = process.argv[2];
    if (!directory || !process.getBuiltinModule("node:sqlite"))
        throw new Error("Invalid cloud write storage worker");
    const args = JSON.parse(readFileSync(0, "utf8")) as Replacement;
    process.stdout.write(String(cloudWriteStore(directory).replace(...args)));
}
