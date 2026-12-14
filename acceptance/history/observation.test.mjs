import assert from "node:assert/strict";
import test from "node:test";
import { boardLab, historicalThread, page, totals } from "./board.mjs";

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
    const { service, calls, tick, rows } = fixture(context, 27);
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
    calls.length = 0;
    const { id, version, inputVersion, sectionVersion } = card;
    await service.update({ id, version, inputVersion, sectionVersion, intent: "defer" });
    assert.ok(totals(calls).turns >= 2 && totals(calls).detail >= 2);
});
for (const change of ["turn", "input", "phase", "disappearance"]) {
    test(`missed ${change} with identical catalog is discovered at the next due sample`, async (context) => {
        const { service, turns, calls, tick } = fixture(context);
        await service.refresh();
        calls.length = 0;
        if (change === "turn") turns.unshift({ ...turns[0], id: "second" });
        if (change === "input") turns[0].items.push({ id: "more", type: "userMessage" });
        if (change === "phase") turns[0].status = "failed";
        if (change === "disappearance") turns.length = 0;
        await tick(8);
        assert.equal(totals(calls).turns, 0);
        await tick();
        const { sessions, recoveringSessions } = service.snapshot();
        if (change === "turn") assert.equal(sessions[0]?.archiveTurnId, "second");
        if (change === "input") assert.equal(sessions[0]?.inputVersion, 2);
        if (change === "phase") assert.ok(sessions[0]?.state !== "review");
        if (change === "disappearance") assert.equal(recoveringSessions.length, 1);
    });
}
