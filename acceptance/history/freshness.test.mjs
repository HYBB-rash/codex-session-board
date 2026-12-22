import assert from "node:assert/strict";
import test from "node:test";
import { boardLab, historicalThread, page, unclassified } from "./board.mjs";

function terminal(id) {
    return { id, status: "completed", itemsView: "summary", items: [{ type: "userMessage", id }] };
}

function verifyLatest(card, latest) {
    assert.equal(card.archiveTurnId, latest.id);
    assert.equal(card.state, latest.status === "failed" ? "blocked" : "review");
    assert.equal(card.automaticState, card.state);
    assert.equal(card.canDefer, true);
    assert.equal(
        card.archiveInputKey,
        JSON.stringify([latest.id, latest.items.map((item) => item.id).sort()]),
    );
    assert.equal(card.version, 0);
}

for (const change of ["turn", "input", "phase", "empty"]) {
    test(`same-second ${change} during final detail read cannot publish stale completion`, async () => {
        const thread = historicalThread(1);
        const turns = [terminal("old")];
        function advance() {
            if (change === "turn") turns.unshift(terminal("new"));
            if (change === "input") turns[0].items.push({ type: "userMessage", id: "later" });
            if (change === "phase") turns[0].status = "failed";
            if (change === "empty") turns.length = 0;
        }
        let details = 0;
        const { service, journal } = boardLab({
            rpc(method, { archived }) {
                switch (method) {
                    case "thread/list":
                        return page(archived ? [] : [thread]);
                    case "thread/loaded/list":
                        return page([]);
                    case "thread/turns/list":
                        return page(structuredClone(turns));
                    case "thread/read":
                        if (++details === 2) {
                            advance();
                        }
                        return { thread };
                    default:
                        assert.fail(method);
                }
            },
        });
        const states = [];
        service.subscribe((view) => states.push(...view.sessions.map((c) => c.state)));
        await service.refresh();
        assert.ok(states.length && states.every((state) => state === null));
        unclassified(service.snapshot(), thread.id);
        assert.equal(journal.record(thread.id), undefined);
        if (change === "empty") turns.push(terminal("new"));
        await service.reconcile(true);
        verifyLatest(service.snapshot().sessions[0], turns[0]);
        assert.equal(journal.record(thread.id), undefined);
    });
}
