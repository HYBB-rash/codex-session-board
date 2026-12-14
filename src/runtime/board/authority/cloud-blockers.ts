import { isCloudWait } from "../../../extensions/cloud-activity.js";
import type { CloudConversation } from "../../../extensions/cloud-directory.js";
import { isUuid, type ThreadId } from "../../../extensions/desktop/identity.js";
import { validCloudActivity } from "../../../extensions/lifecycle.js";
import { object } from "../../../object.js";

export function cloudArchiveBlock(row: CloudConversation | undefined, record?: unknown) {
    const saved = object<"cloudHandoffTurn" | "execution">(record);
    if (saved?.cloudHandoffTurn || row?.activity?.handoff || row?.phaseConflict === "handoff")
        return "后台任务尚未确认结束，暂不能归档";
    const phase = object<"state" | "terminal">(saved?.execution);
    if (isCloudWait(row?.activity) || (phase?.state === "blocked" && phase.terminal === false))
        return "会话仍在等待回复或批准，暂不能归档";
    return;
}

export function checkedBlocker(row: CloudConversation | undefined, result: unknown) {
    const value = object<"id" | "projectId" | "origin" | "activity">(result);
    if (
        !row ||
        row.archived ||
        value?.id !== row.id ||
        value.origin !== row.origin ||
        value.projectId !== row.projectId
    )
        return;
    const { activity } = value;
    if (!validCloudActivity(activity) || !isUuid(activity.turnId)) return;
    if (
        activity.phase === null
            ? activity.handoff !== true
            : !isCloudWait(activity) || !activity.requests
    )
        return;
    return { ...row, activity };
}

const pending = new Map<string, Map<Promise<unknown>, ThreadId>>();

export function blockerReads(directory: string) {
    const key = (scope: string) => JSON.stringify([directory, scope]);
    return {
        async track(scope: string, id: ThreadId, read: Promise<unknown>) {
            const name = key(scope);
            const reads = pending.get(name) ?? new Map<Promise<unknown>, ThreadId>();
            pending.set(name, reads);
            reads.set(read, id);
            try {
                await read;
                return null;
            } finally {
                reads.delete(read);
                if (!reads.size) pending.delete(name);
            }
        },
        *pending(scope: string, id?: ThreadId) {
            const name = key(scope);
            while (pending.has(name)) {
                const reads = [...(pending.get(name) ?? [])].filter(
                    ([, target]) => id === undefined || target === id,
                );
                if (!reads.length) break;
                yield Promise.all(reads.map(([read]) => read));
            }
        },
    };
}
