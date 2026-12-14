import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matrix } from "./cases.mjs";
const load = (f) => JSON.parse(readFileSync(new URL(`receipts/${f}.json`, import.meta.url)));
const native = load("native");
const commits = process.argv.slice(2);
const runs = (
    commits.length
        ? commits
        : [
              "5bc08591",
              "60c1a17f",
              "1270c45a",
              "57034ab7",
              "458968dd",
              "d941cc5c",
              "d756ee69",
              "539e7e66",
          ]
).map((k) => load("log-" + k));
const same = (a, b) => a != null && a === b;
function evidence(x, n) {
    const leaf = x.mapping?.[x.node]?.message,
        meta = leaf?.metadata ?? {},
        binding = x.start;
    const success =
        !!leaf &&
        leaf.author.role === "assistant" &&
        leaf.status === "finished_successfully" &&
        leaf.end_turn === true;
    const quiet = !n.H && !n.xG && n.F1 === "idle" && x.async === null;
    const idBound =
        binding?.session === x.session && binding.source === x.source && binding.turn === x.turn;
    const settled =
        !!idBound && same(binding.LT, x.rG?.streamRequestId) && x.rG.status === "completed";
    const path = new Set();
    let key = x.node,
        linear = true,
        child = null;
    while (key != null && !path.has(key)) {
        const node = x.mapping?.[key];
        if (!node) break;
        if (
            node.id !== key ||
            node.message.id !== key ||
            node.children.length !== (key === x.node ? 0 : 1) ||
            (child && node.children[0] !== child)
        )
            linear = false;
        path.add(key);
        if (node.message.author.role === "user") break;
        child = key;
        key = node.parent;
    }
    const attempt = !!binding && binding.attempt === x.attempt && binding.epoch === x.epoch;
    const live = settled && attempt && same(x.i4?.requestId, binding.LT);
    const recovery =
        !binding && x.i4?.result === "completed" && same(x.i4?.terminalMessageId, x.node);
    const controls = {
        result:
            n.X === "success" &&
            n.selected &&
            leaf?.channel === "final" &&
            leaf.recipient === "all" &&
            meta.is_complete !== false,
        active: quiet,
        branch: linear && key === x.turn && !x.optimistic,
        request: live || recovery,
        transport: x.LT === null,
        outcome:
            x.i4?.result === "completed" &&
            (x.i4.terminalMessageId == null || x.i4.terminalMessageId === x.node),
        wait: !n.blocking && !n.approval && !meta.codex_request_user_input_async,
        handoff: !meta.trigger_async_ux && !meta.async_source,
        stable: same(x.node, x.secondHead),
    };
    const allow = Object.values(controls).every(Boolean);
    return {
        controls,
        paths: {
            B: success,
            C: success && quiet,
            D: success && settled,
            E: n.preview === "completed",
            X: n.X === "success",
            F: allow,
            G: allow && recovery,
        },
        marker: !!x.start && same(x.MS, x.start.LT),
        quiet,
        live,
        recovery,
    };
}
function score(rows, rule) {
    const positive = rows.filter((r) => r.truth === "settled"),
        negative = rows.filter((r) => r.truth !== "settled");
    const hit = (r) => r.paths[rule];
    const misses = positive.filter((r) => !hit(r)),
        wrong = negative.filter(hit);
    const installed = runs.find((t) => t.version === rule);
    const eligibility = (r) =>
        installed ? installed.rows[r.index].final.archive : hit(r) && r.productionArchive;
    return {
        normal: positive.length,
        hits: positive.length - misses.length,
        misses: misses.length,
        fp: wrong.length,
        negative: negative.length,
        wrongEligibility: negative.filter(eligibility).length,
        miss: misses.map((r) => r.name),
        wrong: wrong.map((r) => r.name),
    };
}
const rows = matrix.map(({ input, truth, name, timed }, index) => {
    const e = evidence(input, native.matrix[index]);
    const paths = { ...e.paths };
    for (const run of runs) {
        const row = run.rows[index];
        assert.deepEqual([row.name, row.source, row.timed], [name, input.source, timed]);
        paths[run.version] = row.final.execution === "review";
    }
    return {
        source: input.source,
        index,
        name,
        timed,
        truth,
        productionArchive: runs[0].rows[index].final.archive,
        ...e,
        paths,
    };
});
const outputs = {};
for (const source of ["chat", "work"]) {
    const slice = rows.filter((r) => r.source === source);
    const titled = (timed) => slice.filter((r) => r.timed === timed);
    const undated = titled(false);
    const rules = Object.keys(slice[0].paths);
    const summary = Object.fromEntries(
        rules.map((k) => [
            k,
            {
                dated: score(titled(true), k),
                undated: score(undated, k),
                background: score(
                    undated.filter((r) =>
                        ["left-page", "detail-evicted", "missed-wake"].includes(r.name),
                    ),
                    k,
                ),
                recovery: score(
                    undated.filter((r) =>
                        [
                            "reconnected-with-bound-result",
                            "after-start-summary",
                            "history-only",
                            "restart-old-stream",
                            "exact-result-only",
                        ].includes(r.name),
                    ),
                    k,
                ),
            },
        ]),
    );
    const names = Object.keys(slice[0].controls),
        no = (r, list) => names.every((k) => !list.includes(k) || r.controls[k]);
    const dropped = Object.fromEntries(
        names.map((k) => [
            k,
            undated
                .filter(
                    (r) =>
                        !r.paths.F &&
                        no(
                            r,
                            names.filter((x) => x !== k),
                        ),
                )
                .map((r) => r.name),
        ]),
    );
    const sufficient = [];
    const feasible = [];
    const exposed = undated.filter((r) => !r.name.startsWith("opaque-"));
    for (let mask = 0; mask < 2 ** names.length; mask++) {
        const list = names.filter((_, j) => mask & (1 << j));
        if (undated.every((r) => no(r, list) === r.paths.F)) sufficient.push(list);
        if (!exposed.some((r) => r.truth !== "settled" && no(r, list))) {
            feasible.push({
                list,
                hits: exposed.filter((r) => r.truth === "settled" && no(r, list)).length,
            });
        }
    }
    const minimal = sufficient.filter(
        (a) => !sufficient.some((b) => b.length < a.length && b.every((k) => a.includes(k))),
    );
    for (const [a, b] of [
        ["normal", "opaque-handoff"],
        ["exact-result-only", "opaque-after-recovery"],
    ])
        for (const timed of [true, false]) {
            const get = (k) => titled(timed).find((r) => r.name === k);
            const x = get(a),
                y = get(b);
            assert.notEqual(x.truth, y.truth);
            assert.deepEqual(matrix[x.index].input, matrix[y.index].input);
            assert.deepEqual(native.matrix[x.index], native.matrix[y.index]);
            assert.deepEqual(x.paths, y.paths);
        }
    const droppedMarker = undated
        .filter((r) => r.paths.F && r.live && !r.marker)
        .map((r) => r.name);
    const perVersion = {};
    for (const t of runs) {
        const group = t.rows.filter((r) => r.source === source);
        perVersion[t.version] = {
            treeReads: group.reduce((n, r) => n + r.cost.treeReads, 0),
            pages: group.reduce((n, r) => n + r.cost.localPages, 0),
            checks: group.length,
            secondCheck: group.filter((r) => r.first.checking).length,
            cloud: group.reduce((n, r) => n + r.cost.cloud, 0),
        };
    }
    outputs[source] = {
        summary,
        dropped,
        minimal,
        search: { subsets: 2 ** names.length, visible: exposed.length, feasible },
        droppedMarker,
        perVersion,
        checks: undated.map((r) => [
            r.name,
            r.truth,
            +r.paths.F,
            Object.keys(r.controls).filter((k) => !r.controls[k]),
        ]),
    };
}
console.log(JSON.stringify(outputs, null, 2));
