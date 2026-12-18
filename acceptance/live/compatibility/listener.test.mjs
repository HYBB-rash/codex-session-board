import assert from "node:assert/strict";
import { test } from "node:test";
import { monitorOwnership, waitForListener } from "./listener.mjs";

function probe(checks) {
    return {
        identity: () => ({ created: "before", file: "53666\n/devtools/browser/nonce" }),
        owns: () => checks.shift(),
        uncontested: () => true,
    };
}

test("only positive ownership can complete startup; missing proof has a fixed wait budget", async () => {
    const waits = [];
    const pause = (ms) => waits.push(ms);
    const result = await waitForListener(probe([false, true]), pause);
    assert.equal(result.attempts, 2);
    assert.deepEqual(waits, [50]);
    waits.length = 0;
    await assert.rejects(waitForListener(probe([]), pause), /could not verify/);
    assert.deepEqual(waits, [50, 100, 200, 400, 800]);
});

test("a foreign listener or changed process or port file terminates discovery", async () => {
    const foreign = probe([false, true]);
    foreign.uncontested = () => false;
    await assert.rejects(waitForListener(foreign, assert.fail), /unexpected debug listener/);
    for (const change of [{ created: "other" }, { file: "53666\n/devtools/browser/other" }]) {
        const pending = probe([false, true]);
        let current = pending.identity();
        pending.identity = () => current;
        await assert.rejects(
            waitForListener(pending, () => {
                current = { ...current, ...change };
            }),
            /changed/,
        );
    }
    const changing = probe([]);
    let current = changing.identity();
    changing.identity = () => current;
    changing.owns = () => {
        current = { ...current, created: "after" };
        return true;
    };
    await assert.rejects(waitForListener(changing), /changed/);
});

test("a shortcut waits for a fresh monitor observation, not the initial proof or a timer", async () => {
    const monitor = monitorOwnership(
        () => true,
        () => true,
        assert.fail,
    );
    assert(monitor.check());
    let ticks = 0;
    assert.equal(
        await monitor.next(() => {
            if (++ticks === 2) monitor.check();
        }),
        2,
    );
    await assert.rejects(
        monitor.next(() => {}),
        /no new ownership/,
    );
});

for (const reason of ["listener", "connection"])
    test(`a failed ${reason} sample stays fatal even if the same port subsequently looks available`, async () => {
        let active = true;
        const events = [];
        const monitor = monitorOwnership(
            () => reason !== "listener" || active,
            () => reason !== "connection" || active,
            (phase, data) => events.push([phase, data]),
        );
        assert(monitor.check());
        await assert.rejects(
            monitor.next(() => {
                active = false;
                assert(!monitor.check());
                active = true;
                assert(!monitor.check());
            }),
            /lost official/,
        );
        assert.deepEqual(events, [["ownership-lost", { reason, sequence: 1 }]]);
    });

test("the first process identity read failure is captured and permanently revokes this connection", async () => {
    let reads = 0;
    const events = [];
    const monitor = monitorOwnership(
        () => {
            if (++reads === 2) throw Error("executable replaced");
            return true;
        },
        () => true,
        (phase, data) => events.push({ phase, ...data }),
    );
    assert(monitor.check());
    assert(!monitor.check());
    assert(!monitor.check());
    assert.equal(reads, 2);
    await assert.rejects(monitor.next(), /lost official process identity/);
    assert.deepEqual(events, [
        {
            phase: "ownership-lost",
            sequence: 1,
            reason: "identity",
            message: "Error: executable replaced",
        },
    ]);
});
