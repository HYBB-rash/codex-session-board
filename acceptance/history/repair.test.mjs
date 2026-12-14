import assert from "node:assert/strict";
import test from "node:test";
import { boardLab, historicalThread, page } from "./board.mjs";

const completed = {
    id: "done",
    status: "completed",
    itemsView: "summary",
    items: [{ type: "userMessage", id: "input" }],
};
const ready = { ...page([]), coverage: "ready", snapshotEnd: 4, projectedThroughItemIndex: 4 };
function setup(
    fields = {},
    repair = (state) => {
        state.page = page([completed]);
        return ready;
    },
    signal,
) {
    const thread = { ...historicalThread(1), ...fields };
    const state = { thread, detail: thread, page: page([]), archived: false, repairs: 0 };
    const lab = boardLab({
        signal,
        rpc(method, params) {
            switch (method) {
                case "thread/list":
                    return page(state.archived === params.archived ? [state.thread] : []);
                case "thread/loaded/list":
                    return page([]);
                case "thread/read":
                    return { thread: state.detail };
                case "thread/turns/list":
                    return state.page;
                case "thread/timeline/list":
                    return page([
                        {
                            type: "turnCompleted",
                            turnId: completed.id,
                            status: "interrupted",
                            position: 6,
                        },
                    ]);
                case "thread/realtime/list":
                    assert.deepEqual(params, { threadId: thread.id, limit: 1 });
                    state.repairs++;
                    return repair(state, lab);
                default:
                    assert.fail(method);
            }
        },
    });
    return { ...lab, state };
}
for (const status of ["completed", "interrupted"]) {
    test(`official projection followed by normal ${status} verification`, async () => {
        const { state, service, calls } = setup({}, (data) => {
            data.page = page([{ ...completed, status }]);
            return ready;
        });
        await Promise.all([service.refresh(), service.refresh(), service.reconcile(true)]);
        assert.equal(state.repairs, 1);
        assert.equal(
            service.snapshot().sessions[0]?.state,
            status === "completed" ? "review" : "blocked",
        );
        assert.ok(
            calls
                .slice(calls.findIndex((c) => c.method === "thread/realtime/list") + 1)
                .some((c) => c.method === "thread/turns/list"),
        );
        await service.request("/api/refresh", {});
        state.page = page([]);
        await service.request("/api/refresh", {});
        assert.equal(service.snapshot().sessions.length, 0);
        assert.equal(state.repairs, 1);
    });
}
for (const issue of [
    "identity",
    "empty",
    "cursor",
    "malformed",
    "backwards",
    "active",
    "first turn",
    "legacy",
    "loaded",
]) {
    test(`skip index request for ${issue}`, async () => {
        const { state, service } = setup();
        if (issue === "identity") state.detail = { ...state.thread, path: "other" };
        if (issue === "empty") state.thread.preview = "";
        if (issue === "cursor") state.page.nextCursor = "next";
        if (issue === "malformed") delete state.page.nextCursor;
        if (issue === "backwards") state.page.backwardsCursor = "previous";
        if (issue === "active")
            state.thread.status = { type: "active", activeFlags: ["waitingOnUserInput"] };
        if (issue === "first turn") state.thread.turns.push(completed);
        if (issue === "legacy") state.thread.historyMode = "legacy";
        if (issue === "loaded") state.detail = { ...state.thread, status: { type: "idle" } };
        await service.refresh();
        assert.equal(state.repairs, 0);
        assert.equal(service.snapshot().sessions.length, 0);
    });
}
for (const change of ["new turn", "archive", "disconnect", "account", "window"]) {
    test(`discard projection across ${change}`, async () => {
        const signal = new AbortController();
        const { state, service, journal } = setup(
            {},
            (s, lab) => {
                s.page = page([completed]);
                if (change === "new turn") {
                    s.thread = { ...s.thread, status: { type: "active" } };
                    lab.service.notice("local", s.thread.id);
                }
                if (change === "archive") s.archived = true;
                if (change === "disconnect")
                    lab.desktop.receive({
                        type: "codex-app-server-connection-changed",
                        hostId: "local",
                        state: "disconnected",
                    });
                if (change === "account") lab.account.accountId = "replacement";
                if (change === "window") signal.abort();
                return ready;
            },
            signal.signal,
        );
        await service.refresh().catch(() => {});
        assert.equal(state.repairs, 1);
        assert.equal(journal.record(state.thread.id), undefined);
    });
}
