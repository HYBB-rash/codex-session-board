import assert from "node:assert/strict";
import test from "node:test";
import { boardLab, historicalThread, page, totals, unclassified } from "./board.mjs";

function fixture(context, count = 1) {
    let now = Date.now();
    context.mock.method(Date, "now", () => now);
    const rows = Array.from({ length: count }, (_, i) => historicalThread(i + 1));
    const turns = [
        {
            id: "first",
            status: "completed",
            itemsView: "summary",
            items: [{ id: "in", type: "userMessage" }],
        },
    ];
    const lab = boardLab({
        rpc(method, { archived, threadId }) {
            if (method === "thread/list") return page(archived ? [] : rows);
            if (method === "thread/loaded/list") return page([]);
            if (method === "thread/read") return { thread: rows.find((r) => r.id === threadId) };
            if (method === "thread/turns/list") return page(structuredClone(turns));
            return assert.fail(method);
        },
    });
    return {
        ...lab,
        turns,
        rows,
        async tick(n = 1) {
            for (let i = 0; i < n; i++) {
                now += 4000;
                await lab.service.reconcile(true);
            }
        },
    };
}

test("quiet overdue completions check one latest input per row, while events and writes revalidate", async (context) => {
    const { service, calls, tick, rows, journal } = fixture(context, 27);
    await service.refresh();
    await tick();
    calls.length = 0;
    await tick(11);
    assert.equal(totals(calls).turns, 27);
    assert.equal(totals(calls).detail, 0);
    assert.equal(
        new Set(calls.filter((c) => c.method === "thread/turns/list").map((c) => c.id)).size,
        27,
    );
    const [card] = service.snapshot().sessions;
    service.notice("local", rows[0].id);
    await service.reconcile();
    assert.equal(totals(calls).detail, 2);
    for (const row of rows) assert.equal(journal.record(row.id), undefined);
    calls.length = 0;
    const { id, version, inputVersion, sectionVersion } = card;
    await service.update({ id, version, inputVersion, sectionVersion, intent: "defer" });
    assert.ok(totals(calls).turns >= 2 && totals(calls).detail >= 2);
    assert.equal(journal.record(id)?.version, 1);
    assert.equal(journal.record(id).decision, "defer");
    assert.equal(journal.record(id).execution.turnId, "first");
});
for (const change of ["turn", "input", "phase", "disappearance"]) {
    test(`missed ${change} with identical catalog is discovered at the next due sample`, async (context) => {
        const { service, turns, calls, tick, journal, rows } = fixture(context);
        await service.refresh();
        calls.length = 0;
        if (change === "turn") turns.unshift({ ...turns[0], id: "second" });
        if (change === "input") turns[0].items.push({ id: "more", type: "userMessage" });
        if (change === "phase") turns[0].status = "failed";
        if (change === "disappearance") turns.length = 0;
        await tick(8);
        assert.equal(totals(calls).turns, 0);
        await tick();
        const view = service.snapshot();
        const [card] = view.sessions;
        if (change === "turn") assert.equal(card.archiveTurnId, "second");
        if (change === "input") {
            assert.equal(card.inputVersion, 2);
            assert.equal(card.archiveInputKey, '["first",["in","more"]]');
        }
        if (change === "phase" || change === "disappearance") unclassified(view, rows[0].id);
        assert.equal(journal.record(rows[0].id), undefined);
    });
}

test("same-turn failure replays keep the user's deferral and never reinstate it after cancellation", async (context) => {
    const { service, turns, journal } = fixture(context);
    turns[0].status = "failed";
    await service.refresh();
    const [failed] = service.snapshot().sessions;
    assert.equal(failed.state, "blocked");
    assert.equal(failed.canDefer, true);
    const { id, version, inputVersion, sectionVersion } = failed;
    const edit = {
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "defer",
        deferReason: "retry later",
        note: "keep",
    };
    const { session } = await service.update(edit);
    const saved = journal.record(id);
    for (const message of ["first error", "late error", "late error"]) {
        turns[0].error = { message, codexErrorInfo: "other" };
        service.notice("local", id);
        await service.reconcile();
        const [current] = service.snapshot().sessions;
        assert.equal(current.state, "deferred");
        assert.equal(current.deferReason, "retry later");
        assert.deepEqual(journal.record(id), saved);
    }
    const resumed = await service.update({
        id,
        version: session.version,
        inputVersion: session.inputVersion,
        sectionVersion: session.sectionVersion,
        intent: "resume-automatic",
    });
    const replay = await service.update(edit);
    assert.equal(resumed.session.state, "blocked");
    assert.equal(replay.session.state, "blocked");
    assert.equal(replay.session.note, "keep");
    assert.equal(journal.record(id).version, saved.version + 1);
    assert.equal(journal.record(id).decision, undefined);
});
