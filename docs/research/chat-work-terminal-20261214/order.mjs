// No writes to a host. One projection through the compiled reducer, another under
// an explicitly hypothetical shared sequence for phase transitions and decisions.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { frame, id } from "./cases.mjs";
const load = createRequire(process.cwd() + "/package.json");
const { version } = load("./package.json");
const { cloudActivity } = load("./dist/extensions/cloud-activity.js");
const { decideCloudWrite, cloudManagementState, observeCloudRecord } = load(
    "./dist/extensions/lifecycle.js",
);
const { running } = await import("./production.mjs");
const outcomes = JSON.parse(readFileSync(new URL("receipts/continuous.json", import.meta.url)));
const input = process.argv[2];
assert.ok(input && outcomes[input]);
function exercise(source) {
    const active = running(source),
        base = frame(source, {}, true);
    const read = (x, busy = false) =>
        cloudActivity({ mapping: x.mapping, current_node: x.node }, busy);
    const started = observeCloudRecord(undefined, read(active, true), 0);
    const complete = read(base),
        ended = observeCloudRecord(started, complete, 0);
    const place = (before) => ({
        ...decideCloudWrite(before, "test", { kind: "place", state: "deferred", at: 30 }),
        version: before.version + 1,
    });
    const chooseAfter = place(ended),
        chooseBefore = place(started);
    const undated = {
        ...complete,
        verifiedReply: id(3),
        phase: { ...complete.phase, at: null },
        replyAt: null,
    };
    const next = {
        ...undated,
        turnId: id(11),
        verifiedReply: id(12),
        promptAt: 31,
        ancestors: [id(3), id(2)],
        phase: {
            ...undated.phase,
            turnId: id(11),
            key: JSON.stringify([id(11), "review", ["message", id(12)]]),
        },
    };
    const edited = { ...next, ancestors: [] };
    const regen = {
        ...undated,
        verifiedReply: id(13),
        phase: { ...undated.phase, key: JSON.stringify([id(2), "review", ["message", id(13)]]) },
    };
    const later = structuredClone(base);
    later.mapping[id(3)].message.update_time = 40;
    const successor = structuredClone(base);
    successor.mapping[id(11)] = {
        parent: id(3),
        message: { ...active.mapping[id(2)].message, id: id(11), create_time: 31 },
    };
    successor.node = id(11);
    const tests = [
        ["defer-after-completion", chooseAfter, undated, false, { ordinal: 2 }],
        ["late-old-receipt", chooseBefore, undated, false, { ordinal: 2 }],
        ["new-descendant", chooseAfter, next, true, {}],
        ["same-input-next-stage", chooseBefore, undated, true, {}],
        ["same-input-unordered", chooseBefore, undated, false, { ordinal: null }],
        ["rewound-parent", chooseAfter, read(active, true), false, { branch: false }],
        ["regeneration", chooseAfter, regen, false, { attempt: 1 }],
        ["edit-without-ancestry", chooseAfter, edited, false, { branch: false }],
        ["second-window-stale-version", chooseBefore, undated, false, { version: 1 }],
        ["reconnect-previous-epoch", chooseBefore, undated, false, { epoch: 1 }],
        ["newer-update-not-newer-execution", chooseBefore, read(later), false, { ordinal: 2 }],
        ["descendant-running", chooseAfter, read(successor, true), true, {}],
    ];
    const records = tests.map(([name, before, event, later, patch]) => {
        // Completion detectors have no right to move a manual card. Compare an explicit
        // phase order against a manual decision at position 3, independent of delivery.
        const order = {
            epoch: 2,
            version: before.version,
            attempt: 2,
            branch: true,
            ordinal: 4,
            ...patch,
        };
        const permit =
            order.epoch === 2 &&
            order.version === before.version &&
            order.attempt === 2 &&
            order.branch &&
            Number.isSafeInteger(order.ordinal) &&
            order.ordinal > 3;
        let after = before,
            accepted = true;
        try {
            after = decideCloudWrite(before, "test", {
                kind: "observe",
                since: 0,
                activity: event,
            });
        } catch (e) {
            assert.match(e.message, /生命周期提交/);
            accepted = false;
        }
        return {
            name,
            later,
            permit,
            accepted,
            column: cloudManagementState(after),
            changed: !after.manual,
            phase: after.execution?.state,
            time: after.execution?.at,
            terminal: event.phase.terminal,
            dated: event.phase.at !== null,
        };
    });
    const control = records.filter((x) => !x.dated && x.terminal);
    const rules = {};
    for (const [k, v] of Object.entries(outcomes[input][source])) {
        const normal = !v.missed.includes("normal");
        rules[k] = {
            tested: control.length,
            hold: control.filter((r) => !r.later).length,
            arrivalOnlyErrors: control.filter((r) => normal && !r.later).length,
            orderedErrors: control.filter((r) => normal && r.permit && !r.later).length,
            orderedMoves: control.filter((r) => normal && r.permit && r.later).length,
        };
    }
    const repeat = observeCloudRecord(ended, complete, 0) ?? ended;
    assert.deepEqual(repeat, ended);
    return {
        records,
        rules,
        repeatVersion: repeat.version,
        override: records.filter((r) => !r.later && r.changed).map((r) => r.name),
        suppressed: records.filter((r) => r.later && !r.changed).map((r) => r.name),
    };
}
console.log(JSON.stringify({ version, chat: exercise("chat"), work: exercise("work") }, null, 2));
