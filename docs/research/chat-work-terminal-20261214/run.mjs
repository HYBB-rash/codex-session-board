import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { matrix, frame, id } from "./cases.mjs";
import { version, runCase, visit, flow, running, stage, withTestClock } from "./production.mjs";
const native = JSON.parse(readFileSync(new URL("receipts/native.json", import.meta.url)));
assert.equal(matrix.length, native.matrix.length);
async function background(source) {
    const timed = frame(source, {}, true),
        missing = frame(source, {}, false),
        hidden = { ...timed, page: false, cache: "absent" };
    const idle = { H: false, xG: false, F1: "idle" };
    const flow = async (ops) =>
        visit(source, async ({ reset, present, snap }) => {
            const steps = [];
            for (const step of ops) {
                if (step === "reset") {
                    reset();
                    continue;
                }
                if (step === "active") {
                    await snap(running(source));
                    present(stage(missing));
                    continue;
                }
                const [x, wait = 0] = step;
                steps.push(await snap(x, idle, wait));
            }
            return steps;
        });
    const isolated = { ...hidden, cache: "exact", mapping: null, node: null };
    const interrupted = { ...timed, optimistic: true };
    const rollback = structuredClone(timed);
    rollback.mapping[id(3)].message.update_time = 22;
    return {
        cachedOnly: await flow([
            [{ ...isolated, detail: missing }],
            [{ ...isolated, detail: timed }],
        ]),
        cacheVsTree: await flow(["active", [{ ...missing, cache: "exact", detail: timed }]]),
        cacheTimeConflict: await flow([
            [timed],
            [{ ...hidden, cache: "exact", detail: rollback }],
            [timed],
        ]),
        afterStart: await flow([[hidden]]),
        background: await flow([
            "active",
            [{ ...hidden, cache: "stale" }, 280000],
            [hidden],
            [hidden, 1800000],
        ]),
        reconstructed: await flow(["active", "reset", [hidden], [timed]]),
        invalidated: await flow([[timed], [interrupted], [timed], [timed, 2000]]),
        summary: await flow([
            [timed],
            "reset",
            [{ ...hidden, mapping: null, node: null }],
            [timed],
        ]),
        delayed: await flow([
            "active",
            [missing],
            [missing, 1200],
            [timed, 500],
            [rollback, 200],
            [timed, 200],
        ]),
        exactCache: await flow([
            [{ ...missing, cache: "exact", page: false, mapping: missing.mapping }],
        ]),
        exactVisible: await flow([[{ ...missing, cache: "exact" }]]),
        fork: await flow(["active", [frame(source, { fork: true, page: false }, true)]]),
        noWakeBeforeCheck: await flow(["active", [hidden, 32000]]),
    };
}
const results = await withTestClock(async () => {
    const rows = [];
    for (const [i, one] of matrix.entries()) {
        try {
            const r = await runCase(one.input, native.matrix[i]);
            rows.push({ name: one.name, source: one.input.source, timed: one.timed, ...r });
        } catch (err) {
            console.error(version, one.name, i);
            throw err;
        }
    }
    return {
        version,
        rows,
        background: { chat: await background("chat"), work: await background("work") },
        causality: { chat: flow("chat"), work: flow("work") },
    };
});
console.log(JSON.stringify(results));
