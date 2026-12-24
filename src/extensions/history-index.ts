import { historyIssue } from "../i18n/wire/history.js";
import { isRequestTimeout, serialQueue } from "../runtime/requests.js";
import {
    type DesktopConnection,
    type HostConnection,
    interactiveThread,
    type Thread,
} from "./desktop/connection.js";
import { sha256Hex } from "./encoding.js";

export function indexCandidate(thread: Thread): boolean {
    return (
        interactiveThread(thread) &&
        thread.ephemeral === false &&
        typeof thread.source === "string" &&
        thread.id === thread.sessionId &&
        !thread.parentThreadId &&
        !thread.attachedToThreadId &&
        thread.historyMode === "paginated" &&
        typeof thread.path === "string" &&
        Boolean(thread.path.trim() && thread.preview?.trim()) &&
        thread.status.type === "notLoaded" &&
        !thread.status.activeFlags?.length &&
        thread.turns?.length === 0
    );
}

const results = [
    "ready",
    "threadUnsupported",
    "unsupported",
    "disabled",
    "rejected",
    "invalid",
    "pending",
    "timeout",
    "failed",
] as const;
export type IndexResult = (typeof results)[number];
type Gate = { key: string; result?: IndexResult };
type Permission = "start" | "waiting" | IndexResult;
export type IndexGate = (account: string, input: Gate) => Permission | Promise<Permission>;

export function createIndexGate() {
    const attempts = new Map<string, number | IndexResult>();
    function finish(key: string, previous: number | IndexResult | undefined, result: IndexResult) {
        if (typeof previous !== "number" || !results.includes(result))
            throw new Error(historyIssue.receipt);
        if (["ready", "pending", "timeout"].includes(result)) attempts.set(key, result);
        else attempts.delete(key);
        return result;
    }
    return (account: string, input: unknown): Permission => {
        const request = input as Partial<Gate> | null;
        if (typeof request?.key !== "string" || !/^[a-f0-9]{64}$/.test(request.key))
            throw new Error(historyIssue.identity);
        const key = JSON.stringify([account, request.key]);
        const previous = attempts.get(key);
        if (request.result !== undefined) return finish(key, previous, request.result);
        if (typeof previous === "number")
            return performance.now() < previous ? "waiting" : "timeout";
        if (previous) return previous;
        attempts.set(key, performance.now() + 5000);
        return "start";
    };
}

type Projection = {
    data: unknown[];
    nextCursor: string | null;
    coverage: string;
    snapshotEnd: number;
    projectedThroughItemIndex: number;
};
function projection(value: unknown): "threadUnsupported" | "pending" | "ready" | "invalid" {
    const reply = value as Partial<Projection> | null;
    if (
        !Array.isArray(reply?.data) ||
        reply.data.length > 1 ||
        (reply.nextCursor !== null && typeof reply.nextCursor !== "string") ||
        !Number.isSafeInteger(reply.snapshotEnd) ||
        !Number.isSafeInteger(reply.projectedThroughItemIndex)
    )
        return "invalid";
    switch (reply.coverage) {
        case "unsupported":
            return "threadUnsupported";
        case "pending":
        case "ready":
            return reply.coverage;
        default:
            return "invalid";
    }
}

function nativeRejection(error: unknown): IndexResult {
    if (isRequestTimeout(error)) return "timeout";
    if (!(error instanceof Error)) return "failed";
    const code = "code" in error ? error.code : undefined;
    if (code === -32601) return "unsupported";
    if (
        code === -32600 &&
        error.message === "thread/realtime/list requires experimentalApi capability"
    )
        return "disabled";
    if (code === -32600 || code === -32602 || code === 401 || code === 403) return "rejected";
    if (/timeout|timed out|超时/i.test(error.message)) return "timeout";
    return "failed";
}

interface IndexTask {
    connection: HostConnection;
    account: string;
    visit?: string;
    ledger: string;
    thread: Thread;
    deadline: number;
    check(): void;
}

export function createHistoryIndex(
    request: DesktopConnection["request"],
    gate: IndexGate = createIndexGate(),
) {
    const queue = serialQueue();
    const blocked = new Map<string, "disabled" | "unsupported">();
    const attempted = new Map<string, IndexResult>();
    return (task: IndexTask) =>
        queue(async (): Promise<Exclude<Permission, "start">> => {
            const { account, ledger, thread, connection, deadline } = task;
            const owner = JSON.stringify([
                account,
                task.visit,
                connection.hostId,
                connection.epoch,
            ]);
            const key = await sha256Hex(
                JSON.stringify([
                    ledger,
                    thread.id,
                    thread.path,
                    thread.source,
                    thread.updatedAt,
                    thread.preview,
                ]),
            );
            const local = owner + key;
            const previous = attempted.get(local) ?? blocked.get(owner);
            if (previous) return previous;
            task.check();
            if (performance.now() >= deadline) return "waiting";
            const status = await gate(account, { key });
            if (status !== "start") return status;
            return invoke(task, owner, key);
        });

    async function invoke(
        { account, connection, thread, deadline, check }: IndexTask,
        owner: string,
        key: string,
    ) {
        let result: IndexResult = "failed";
        try {
            check();
            const timeout = Math.min(1500, Math.floor(deadline - performance.now()));
            if (timeout < 1) return "waiting" as const;
            result = await request(
                connection,
                "thread/realtime/list",
                { threadId: thread.id, limit: 1 },
                timeout,
            ).then(projection, nativeRejection);
            attempted.set(owner + key, result);
            if (result === "disabled" || result === "unsupported") blocked.set(owner, result);
            return result;
        } finally {
            await gate(account, { key, result });
        }
    }
}
