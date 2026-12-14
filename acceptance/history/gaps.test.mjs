import assert from "node:assert/strict";
import test from "node:test";
import { boardLab, historicalThread, page } from "./board.mjs";

function history(context, problem, message = "private detail") {
    let now = Date.now();
    context.mock.method(Date, "now", () => now);
    const thread = historicalThread(1);
    const user = { type: "userMessage", id: "u" };
    const turn = {
        id: "past",
        itemsView: "summary",
        status: problem === "end" ? "interrupted" : "failed",
        items: problem === "end" ? [user] : [],
    };
    const state = { turns: ["end", "review"].includes(problem) ? [turn] : [], thread, problem };
    if (problem === "empty") thread.preview = "";
    const lab = boardLab({
        rpc(method, params) {
            switch (method) {
                case "thread/read":
                    return { thread: state.thread };
                case "thread/loaded/list":
                    return page([]);
                case "thread/turns/list":
                    return page(state.turns);
                case "thread/list":
                    return page(params.archived ? [] : [state.thread]);
                case "thread/timeline/list":
                    return page([{ turnId: turn.id, type: "item", position: 1, item: user }]);
                case "thread/realtime/list":
                    if (typeof state.problem === "number")
                        throw Object.assign(new Error(message), { code: state.problem });
                    return {
                        ...page([]),
                        coverage: "ready",
                        snapshotEnd: 2,
                        projectedThroughItemIndex: 2,
                    };
                default:
                    assert.fail(method);
            }
        },
    });
    return {
        ...lab,
        state,
        advance: async () => {
            for (let t = 0; t < 30; t++) {
                now += 4000;
                await lab.service.reconcile(true);
            }
        },
        resume: () => {
            state.turns = [
                { ...turn, id: "next", items: [user], status: "completed" },
                ...state.turns,
            ];
        },
    };
}

for (const [problem, text, message] of [
    ["end", /终止/],
    ["review", /输入/],
    ["empty", /首轮/],
    ["index", /索引/],
    [-32601, /不支持/],
    [-32600, /未启用/, "thread/realtime/list requires experimentalApi capability"],
    [-32602, /拒绝/],
    [403, /拒绝/],
]) {
    test(`stable ${problem} gap retains native access without polling or repeating repair`, async (context) => {
        const { service, state, calls, advance, resume } = history(context, problem, message);
        await service.refresh();
        const [row] = service.snapshot().recoveringSessions;
        assert.match(row.reason, text);
        assert.equal(row.retryAt, undefined);
        assert.ok(row.archiveTarget?.canArchive);
        const mark = calls.length;
        service.directoryChanged("local");
        await advance();
        assert.deepEqual(
            calls.slice(mark).filter((c) => c.id === state.thread.id),
            [],
        );
        resume();
        await service.request("/api/refresh", {});
        assert.equal(service.snapshot().sessions[0]?.state, "review");
        assert.equal(
            calls.filter((c) => c.method === "thread/realtime/list").length,
            ["empty", "end", "review"].includes(problem) ? 0 : 1,
        );
    });
}
for (const reason of ["event", "open", "catalog", "reconnect", "input"]) {
    test(`a ${reason} rechecks a verified historical gap`, async (context) => {
        const { service, state, desktop, resume } = history(context, "end");
        await service.refresh();
        resume();
        if (reason === "open")
            service.opened({
                accountScope: service.snapshot().accountScope,
                hostId: "local",
                threadId: state.thread.id,
            });
        if (reason === "event") service.notice("local", state.thread.id);
        if (reason === "catalog") state.thread = { ...state.thread, recencyAt: 4 };
        if (reason === "input") state.thread = { ...state.thread, preview: "other" };
        if (reason === "reconnect")
            for (const connection of ["disconnected", "connected"])
                desktop.receive({
                    type: "codex-app-server-connection-changed",
                    hostId: "local",
                    state: connection,
                });
        await service.refresh();
        assert.equal(service.snapshot().sessions[0]?.state, "review");
    });
}

test("a legacy exec with input evidence and a confirmed empty history does not poll an inapplicable projection", async (context) => {
    const { state, calls, advance, service } = history(context, "index");
    state.thread.historyMode = "legacy";
    await service.refresh();
    const start = calls.length;
    await advance();
    assert.equal(calls.filter((c) => c.method === "thread/realtime/list").length, 0);
    assert.equal(calls.slice(start).filter((c) => c.method === "thread/turns/list").length, 0);
    assert.match(service.snapshot().recoveringSessions[0]?.reason, /历史格式/);
});
