import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { boardLab, historicalThread, page, unclassified } from "./board.mjs";

function schedule(rows, read, settings) {
    return boardLab({
        settings,
        rpc(method, { threadId, archived }) {
            if (method === "thread/list") return page(archived ? [] : structuredClone(rows));
            if (method === "thread/loaded/list") return page([]);
            const row = rows.find((t) => t.id === threadId);
            if (method === "thread/read") return { thread: structuredClone(row) };
            if (method === "thread/turns/list") return read(row);
            return assert.fail(method);
        },
    });
}
function turn(t) {
    const active = t.status.type === "active";
    return page([
        {
            id: "turn",
            status: active ? "inProgress" : "completed",
            itemsView: "summary",
            items: [{ type: "userMessage", id: "in" }],
        },
    ]);
}

test("a slow first history does not withhold a healthy peer or turn it into recovery", async () => {
    const rows = [historicalThread(1), historicalThread(2)];
    const gate = Promise.withResolvers();
    const visible = Promise.withResolvers();
    const { service } = schedule(rows, (t) => (t.id === rows[0].id ? gate.promise : turn(t)));
    service.subscribe((view) => {
        if (view.sessions.some((c) => c.id === rows[1].id && c.state === "review" && c.canDefer))
            visible.resolve(view);
    });
    const work = service.refresh();
    try {
        const seen = await Promise.race([visible.promise, delay(200, null, { ref: false })]);
        assert.ok(seen);
        unclassified(seen, rows[0].id);
        assert.equal(seen.recoveringSessions.length, 0);
    } finally {
        gate.resolve(turn(rows[0]));
        await work;
    }
});

test("running and waiting sessions lead recent history on the first pass and the next tick", async (context) => {
    let now = Date.now();
    context.mock.method(Date, "now", () => now);
    const rows = Array.from({ length: 36 }, (_, i) => ({
        ...historicalThread(i),
        updatedAt: now / 1000,
    }));
    const active = rows.slice(-3);
    active.forEach((row, i) => {
        row.status = {
            type: "active",
            activeFlags: [[], ["waitingOnApproval"], ["waitingOnUserInput"]][i],
        };
    });
    const { service, calls } = schedule(rows, turn, { historyPerPoll: 2 });
    const order = () => [
        ...new Set(calls.filter((c) => c.method === "thread/turns/list").map((c) => c.id)),
    ];
    await service.refresh();
    assert.deepEqual(
        order().slice(0, 3),
        active.map((row) => row.id),
    );
    calls.length = 0;
    now += 4000;
    await service.reconcile(true);
    assert.deepEqual(
        order().slice(0, 3),
        active.map((row) => row.id),
    );
    assert.equal(service.snapshot().sessions.filter((c) => c.state === "blocked").length, 2);
});

test("an execution arriving during discovery preempts the remaining historical queue", async () => {
    const rows = Array.from({ length: 32 }, (_, i) => historicalThread(i));
    const latest = rows.at(-1);
    let event;
    const { service, calls } = schedule(rows, (t) => {
        if (!event) {
            latest.status = { type: "active" };
            service.notice("local", latest.id);
            event = service.reconcile();
        }
        return turn(t);
    });
    await service.refresh();
    await event;
    const order = [
        ...new Set(calls.filter((c) => c.method === "thread/turns/list").map((c) => c.id)),
    ];
    assert.ok(order.indexOf(latest.id) < 4, `position ${order.indexOf(latest.id)}`);
    assert.equal(service.snapshot().sessions.find((c) => c.id === latest.id)?.state, "in_progress");
});
