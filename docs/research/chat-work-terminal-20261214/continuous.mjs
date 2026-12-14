import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const settled = new Set([
    "normal",
    "dated",
    "workShape",
    "workShapeDated",
    "long",
    "tools",
    "nomarker",
]);
const dates = new Set(["dated", "workShapeDated", "datedWait"]);
const success = (x) => x.current;
const rules = {
    A: null,
    B: success,
    C: (x) => success(x) && !x.H && !x.xG && x.F1 === "idle" && x.async == null,
    D: (x) => success(x) && x.bind && x.linked && x.accepted,
    E: (x) => x.preview === "completed",
    X: (x) => x.X === "success",
    F: (x) => x.verified,
};
const result = {};
for (const ref of process.argv.slice(2).length
    ? process.argv.slice(2)
    : ["5bc08591", "d941cc5c", "d756ee69", "539e7e66"]) {
    const events = readFileSync(new URL(`receipts/events-${ref}.jsonl`, import.meta.url), "utf8")
        .trim()
        .split("\n")
        .map(JSON.parse);
    const net = events.pop();
    assert.equal(net.conv, 0);
    assert.equal(net.ws, 0);
    assert.equal(events.length, 28);
    result[ref] = { net };
    for (const source of ["chat", "work"]) {
        const rows = events.filter((r) => r.source === source);
        assert.equal(rows.length, 14);
        const stats = {};
        for (const [k, accept] of Object.entries(rules)) {
            const hits = [],
                falseEnd = [],
                premature = [],
                missed = [],
                delay = [],
                archive = [],
                raw = [];
            for (const r of rows) {
                assert.ok(r.accepted && r.bound);
                const latest = r.trace.at(-1);
                const done = settled.has(r.mode);
                const end = r.trace.findIndex((x) =>
                    ["close", "cancel", "error"].includes(x.stage),
                );
                assert.ok(end > 0);
                const seen = accept ? !!accept(latest) : r.late.execution === "review";
                const first = accept ? r.trace.findIndex(accept) : -1;
                if (accept && first >= 0 && first < end) premature.push(r.mode);
                if (done && seen) {
                    hits.push(r.mode);
                    if (accept) {
                        const confirmed = r.trace.find((x, i) => i >= end && accept(x));
                        delay.push(Number((confirmed.ms - r.trace[end].ms).toFixed(1)));
                    } else delay.push(r.early.execution === "review" ? r.earlyMs : r.lateMs);
                }
                if (done && !seen) missed.push(r.mode);
                if (!done && seen) falseEnd.push(r.mode);
                if (!done && r.late.dispatch && seen) archive.push(r.mode);
                if (!done && r.late.dispatch) raw.push(r.mode);
            }
            stats[k] = {
                hits: hits.length,
                undated: hits.filter((k) => !dates.has(k)).length,
                missed,
                falseEnd,
                premature: accept ? premature : null,
                delayRange: delay.length ? [Math.min(...delay), Math.max(...delay)] : null,
                wrongEligibility: archive,
                stockDispatch: raw,
            };
        }
        result[ref][source] = stats;
    }
}
console.log(JSON.stringify(result, null, 2));
