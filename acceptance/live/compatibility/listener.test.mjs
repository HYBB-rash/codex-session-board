import assert from "node:assert/strict";
import { test } from "node:test";
import { waitForListener } from "./listener.mjs";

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
