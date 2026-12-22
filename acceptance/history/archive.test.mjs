import assert from "node:assert/strict";
import test from "node:test";
import { boardLab, historicalThread, page, remote, unclassified } from "./board.mjs";

function archiveCase(problem, host = "local") {
    const thread = historicalThread(1);
    const state = { thread, detail: thread, archived: false, writes: [], turns: [] };
    if (problem === "input") state.turns.push({ id: "review", status: "failed", items: [] });
    if (problem === "boundary")
        state.turns.push({
            id: "tail",
            status: "interrupted",
            items: [{ id: "user", type: "userMessage" }],
        });
    if (problem === "identity") state.detail = { ...thread, path: "other" };
    const lab = boardLab({
        hosts: [host],
        rpc(method, params, route) {
            switch (method) {
                case "thread/list":
                    return page(
                        route === host && params.archived === state.archived ? [state.thread] : [],
                    );
                case "thread/loaded/list":
                case "thread/timeline/list":
                    return page([]);
                case "thread/read":
                    state.onDetail?.();
                    return { thread: state.detail };
                case "thread/turns/list":
                    if (problem === "unavailable") throw new Error("unavailable");
                    return page(state.turns);
                case "thread/realtime/list":
                    return {
                        ...page([]),
                        coverage: "ready",
                        snapshotEnd: 1,
                        projectedThroughItemIndex: 1,
                    };
                default:
                    assert.fail(method);
            }
        },
        archive({ threadId, action }) {
            state.writes.push([threadId, action]);
            state.archived = action === "archive";
        },
    });
    return { ...lab, state };
}

function click(service, card) {
    const { id, updatedAt, version, inputVersion, sectionVersion, archiveTurnId, archiveInputKey } =
        card;
    return service.archiveBesideBoard(
        {
            id,
            updatedAt,
            version,
            inputVersion,
            sectionVersion,
            turnId: archiveTurnId,
            inputKey: archiveInputKey,
            attemptId: crypto.randomUUID(),
        },
        "board",
    );
}

for (const host of ["local", remote]) {
    for (const problem of ["empty", "unavailable", "input", "boundary"]) {
        test(`explicit native archive of ${host} exec with ${problem} evidence`, async () => {
            const { service, state, journal } = archiveCase(problem, host);
            await service.refresh();
            const card = unclassified(service.snapshot(), state.thread.id, host);
            const opened = [];
            await service.openBesideBoard(card.id, async (target) => opened.push(target));
            assert.deepEqual(opened, [
                { accountId: "fixture", userId: "user", hostId: host, threadId: state.thread.id },
            ]);
            assert.equal(journal.record(state.thread.id), undefined);
            assert.deepEqual(state.writes, []);
            assert.equal((await click(service, card)).item.status, "archived");
            assert.deepEqual(state.writes, [[state.thread.id, "archive"]]);
        });
    }
}

test("exec with contradictory persistent identity has no direct archive target", async () => {
    const { service, state, journal } = archiveCase("identity");
    await service.refresh();
    const { sessions, recoveringSessions } = service.snapshot();
    assert.deepEqual(sessions, []);
    assert.equal(recoveringSessions[0].archiveTarget, undefined);
    const opened = [];
    await assert.rejects(
        service.openBesideBoard(state.thread.id, async (target) => opened.push(target)),
    );
    assert.deepEqual(opened, []);
    assert.deepEqual(state.writes, []);
    assert.equal(journal.record(state.thread.id), undefined);
});

for (const change of ["path", "sessionId", "turn"]) {
    test(`recheck ${change} before archiving an exec without verified input`, async () => {
        const { service, state } = archiveCase("input");
        await service.refresh();
        const archiveTarget = unclassified(service.snapshot(), state.thread.id);
        if (change === "turn") state.turns.unshift({ id: "next", status: "completed", items: [] });
        else state.thread = state.detail = { ...state.thread, [change]: "changed" };
        assert.notEqual((await click(service, archiveTarget)).item.status, "archived");
        assert.deepEqual(state.writes, []);
    });
}

test("the final exec detail read cannot hide a same-second change before dispatch", async () => {
    const { service, state } = archiveCase("input");
    await service.refresh();
    const archiveTarget = unclassified(service.snapshot(), state.thread.id);
    let details = 0;
    state.onDetail = () => {
        if (++details === 2) state.turns = [{ id: "new", status: "completed", items: [] }];
    };
    assert.equal((await click(service, archiveTarget)).item.status, "newInput");
    assert.deepEqual(state.writes, []);
});

test("a changed directory input invalidates an exec archive even without a readable turn", async () => {
    const { service, state } = archiveCase("unavailable");
    await service.refresh();
    const archiveTarget = unclassified(service.snapshot(), state.thread.id);
    state.thread = { ...state.thread, preview: "different" };
    assert.equal((await click(service, archiveTarget)).item.status, "newInput");
    assert.deepEqual(state.writes, []);
});
