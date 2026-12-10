import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
    type CloudChange,
    type CloudWrite,
    type CloudWriteResult,
    cloudWriteRetryDelayMs,
    concurrentCloudWrite,
    sameCloudWriteTarget,
} from "../../../extensions/desktop/cloud-mutation.js";
import {
    accountKey,
    type DesktopAccount,
    type ThreadId,
} from "../../../extensions/desktop/identity.js";
import { createCardCache } from "../../../extensions/records.js";

export type PendingCloudWrite = {
    id: ThreadId;
    change: CloudChange;
    retryAt?: number;
};

type JournalWrite = PendingCloudWrite & { receipt: string };
type ConfirmedWrite = Extract<CloudWriteResult, { status: "confirmed" }>;

export function cloudWriteJournal(directory: string, clock = Date.now) {
    const records = createCardCache<JournalWrite>(join(directory, "cloud-writes.json"));
    const active = new Set<string>();
    const scopeFor = (account: DesktopAccount) =>
        createHash("sha256").update(accountKey(account)).digest("hex");

    function complete(scope: string, receipt: string) {
        const rows = records.read(scope);
        const remaining = rows.filter((entry) => entry.receipt !== receipt);
        if (remaining.length === rows.length) return false;
        records.save(scope, remaining);
        return true;
    }

    function settle(scope: string, row: JournalWrite) {
        if (active.has(JSON.stringify([scope, row.id]))) return false;
        return complete(scope, row.receipt);
    }

    return {
        async dispatch(
            command: DesktopAccount & CloudWrite,
            allowed: (account: string, scope: string) => boolean,
            send: (change: CloudChange) => Promise<unknown>,
            persist: (result: ConfirmedWrite, change: CloudChange) => ConfirmedWrite | undefined,
        ): Promise<CloudWriteResult> {
            const scope = scopeFor(command);
            const { id, change } = command;
            const key = JSON.stringify([scope, id]);
            if (!allowed(accountKey(command), scope))
                return { status: "rejected", message: "此工作区的云端看板已停用" };
            const rows = records.read(scope);
            const pending = rows.find((entry) => entry.id === id);
            const retry =
                command.retryPending &&
                pending &&
                clock() >= (pending.retryAt ?? 0) &&
                sameCloudWriteTarget(change, pending.change);
            if (active.has(key) || (pending && !retry))
                return concurrentCloudWrite(change, pending?.change);
            active.add(key);
            const receipt = randomUUID();
            const original = pending?.change ?? change;
            try {
                records.save(scope, [
                    ...rows.filter((row) => row !== pending),
                    { id, change: original, receipt, retryAt: clock() + cloudWriteRetryDelayMs },
                ]);
                const result = (await send(original)) as CloudWriteResult;
                const outcome: CloudWriteResult =
                    result.status === "confirmed"
                        ? (persist(result, original) ?? { status: "pending" })
                        : result;
                if (outcome.status !== "pending") complete(scope, receipt);
                return outcome;
            } finally {
                active.delete(key);
            }
        },
        pending: records.read,
        settle,
    };
}
