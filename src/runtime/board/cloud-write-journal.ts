import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
    type CloudChange,
    type CloudWrite,
    type CloudWriteResult,
    concurrentCloudWrite,
} from "../../extensions/desktop/cloud-mutation.js";
import {
    accountKey,
    type DesktopAccount,
    isThreadId,
    type ThreadId,
} from "../../extensions/desktop/identity.js";
import { createCardCache } from "../../extensions/records.js";

export type PendingCloudWrite = { id: ThreadId; change: CloudChange; receipt: string };

export function cloudWriteJournal(directory: string) {
    const records = createCardCache<PendingCloudWrite>(join(directory, "cloud-writes.json"));
    const active = new Set<string>();
    const scopeFor = (account: DesktopAccount) =>
        createHash("sha256").update(accountKey(account)).digest("hex");

    function complete(scope: string, receipt: string) {
        records.save(
            scope,
            records.read(scope).filter((entry) => entry.receipt !== receipt),
        );
    }

    function settle(scope: string, row: PendingCloudWrite) {
        if (active.has(JSON.stringify([scope, row.id]))) return false;
        complete(scope, row.receipt);
        return true;
    }

    return {
        async dispatch(
            command: DesktopAccount & CloudWrite,
            allowed: (account: string, scope: string) => boolean,
            send: () => Promise<unknown>,
        ): Promise<CloudWriteResult> {
            const scope = scopeFor(command);
            const { id, change } = command;
            const key = JSON.stringify([scope, id]);
            if (!allowed(accountKey(command), scope))
                return { status: "rejected", message: "此工作区的云端看板已停用" };
            const rows = records.read(scope);
            const pending = rows.find((entry) => entry.id === id);
            if (active.has(key) || pending) return concurrentCloudWrite(change, pending?.change);
            active.add(key);
            const receipt = randomUUID();
            try {
                records.save(scope, [...rows, { id, change, receipt }]);
                const result = (await send()) as CloudWriteResult;
                if (result.status !== "pending") complete(scope, receipt);
                return result;
            } finally {
                active.delete(key);
            }
        },
        pending(scope: unknown, receipt?: unknown): PendingCloudWrite[] | undefined {
            if (typeof scope !== "string" || !/^[\da-f]{64}$/.test(scope))
                throw new Error("Invalid cloud board scope");
            const rows = records.read(scope);
            if (receipt === undefined) return rows;
            if (!isThreadId(receipt)) throw new Error("Invalid cloud receipt");
            const row = rows.find((entry) => entry.receipt === receipt);
            if (row) settle(scope, row);
            return undefined;
        },
        settle,
    };
}
