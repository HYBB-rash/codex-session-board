import assert from "node:assert/strict";
import { test } from "node:test";
import { watchClientCache } from "./cloud-passive.js";

test("an existing cache subscription coalesces updates, excludes foreign data and retires with its document", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10000 });
    const rows = [{ queryKey: ["chatgpt-conversation", crypto.randomUUID()], state: { data: {} } }];
    const listeners = new Set<(event: unknown) => void>();
    const cache = {
        getAll: () => rows,
        subscribe(fn: (event: unknown) => void) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
    };
    const target = new EventTarget();
    const watch = crypto.randomUUID();
    const client = { getQueryCache: () => cache };
    let calls = 0;
    target.addEventListener(watch, () => calls++);
    const first = watchClientCache(target, client, "a", watch);
    assert.equal(first, watchClientCache(target, client, "a", watch));
    assert.equal(listeners.size, 1);
    assert.equal(first?.queries().length, 1);
    for (let i = 0; i < 100; i++)
        for (const notify of listeners)
            notify({ type: "updated", query: rows[0], action: { type: "success" } });
    t.mock.timers.tick(100);
    assert.equal(calls, 1);
    const second = watchClientCache(target, client, "b", watch);
    assert.equal(listeners.size, 1);
    assert.equal(second?.queries().length, 0);
    assert.ok(rows[0]);
    rows[0].state.data = {};
    assert.equal(second?.queries().length, 1);
    target.dispatchEvent(new Event(`${watch}:stop`));
    assert.equal(listeners.size, 0);
});
