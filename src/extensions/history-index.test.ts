import assert from "node:assert/strict";
import { test } from "node:test";
import { withTimeout } from "../runtime/requests.js";
import type { HostConnection, Thread } from "./desktop/connection.js";
import { createHistoryIndex, createIndexGate, indexCandidate } from "./history-index.js";

const connection = { hostId: "local", epoch: "one" } as HostConnection;
const id = crypto.randomUUID();
const thread = {
    id,
    sessionId: id,
    source: "exec",
    ephemeral: false,
    path: "/history",
    preview: "input",
    status: { type: "notLoaded" },
    historyMode: "paginated",
    turns: [],
} as unknown as Thread;
const ready = {
    data: [],
    nextCursor: null,
    snapshotEnd: 1,
    projectedThroughItemIndex: 1,
    coverage: "ready",
};

test("a historical projection candidate needs persistent, dormant input evidence", () => {
    assert.ok(indexCandidate(thread));
    for (const diff of [
        { preview: " " },
        { status: { type: "idle" } },
        { status: { type: "active" } },
        { status: { type: "notLoaded", activeFlags: ["waitingOnApproval"] } },
        { historyMode: "legacy" },
        { sessionId: "tree" },
        { path: null },
        { ephemeral: true },
        { attachedToThreadId: id },
        { parentThreadId: id },
        { turns: [{}] },
    ])
        assert.equal(indexCandidate({ ...thread, ...diff } as Thread), false);
});

test("a controller coalesces the same repair across windows without sharing execution facts", async () => {
    const gate = createIndexGate();
    let calls = 0;
    const send = async () => {
        calls++;
        return ready;
    };
    const first = createHistoryIndex(send, gate);
    const second = createHistoryIndex(send, gate);
    const run = (repair: typeof first, account = "one", ledger = "host") =>
        repair({
            connection,
            account,
            ledger,
            thread,
            deadline: performance.now() + 3000,
            check: () => {},
        });
    await Promise.all([run(first), run(second), run(first)]);
    assert.equal(await run(second), "ready");
    assert.equal(calls, 1);
    await run(second, "other");
    await run(first, "one", "isolated");
    assert.equal(calls, 3);
});

test("a local deadline is a timeout even without words used by the native client", async () => {
    const repair = createHistoryIndex(async () => withTimeout(new Promise(() => {}), 0, "fixture"));
    assert.equal(
        await repair({
            connection,
            ledger: "ledger",
            account: "owner",
            thread,
            deadline: performance.now() + 3000,
            check() {},
        }),
        "timeout",
    );
});

for (const [expected, result, message] of [
    ["unsupported", -32601],
    ["disabled", -32600, "thread/realtime/list requires experimentalApi capability"],
    ["rejected", -32600, "thread/timeline/list requires experimentalApi capability"],
    ["rejected", -32602],
    ["rejected", 403],
    ["invalid", { data: [] }],
    ["pending", { ...ready, coverage: "pending" }],
    ["timeout", "timeout"],
    ["timeout", "请求超时"],
    ["timeout", "request timed out"],
    ["failed", "failed"],
] as const) {
    const code = typeof result === "number" || typeof result === "string" ? ` (${result})` : "";
    test(`historical projection handles ${expected}${code} without exposing contents`, async () => {
        let calls = 0;
        const repair = createHistoryIndex(async (_connection, method, params) => {
            assert.equal(method, "thread/realtime/list");
            assert.deepEqual(params, { threadId: id, limit: 1 });
            calls++;
            if (typeof result === "number")
                throw Object.assign(new Error(message ?? "private"), { code: result });
            if (typeof result === "string") throw new Error(result);
            return result;
        });
        const task = {
            connection,
            ledger: "ledger",
            account: "account",
            thread,
            deadline: performance.now() + 3000,
            check: () => {},
        };
        assert.equal(await repair(task), expected);
        assert.equal(await repair(task), expected);
        assert.equal(calls, 1);
    });
}
