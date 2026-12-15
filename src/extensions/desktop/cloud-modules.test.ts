import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudActivityAtoms, draftServerAtom, loadedTrail } from "./cloud-modules.js";

function renderer() {
    const fields = "C f N Y a v cK R u S YK q4 i K Wf r W H d".split(" ");
    const Kktf = Object.fromEntries(fields.map((name) => [name, { value: name }]));
    const exports: Record<string, Record<string, unknown>> = {
        Kktf,
        p0Ph: { D: { value: "ack" }, M: { value: "message" } },
        PFzG: { R: { value: "attempt" } },
    };
    const modules = Object.assign((key: string) => exports[key] ?? assert.fail(key), {
        m: {
            Kktf: '"fwnP" "p0Ph" "PFzG" cK:()=> q4:()=> Wf:()=>',
            p0Ph: "generation: listed: latestMessageId: D: M:",
            PFzG: '"aFoA" R: Z: i: _:function(',
            CTBG: '"Kktf" current_node: mapping: follow-up P:()=>',
        },
        c: {} as Record<string, { exports: Record<string, unknown> }>,
    });
    return { Kktf, modules };
}

test("current cloud selectors separate the live stream, error, busy state, request and attempt", () => {
    const { modules, Kktf } = renderer();
    const atoms = cloudActivityAtoms(modules);
    assert.equal(atoms.H?.value, "cK");
    assert.equal(atoms.HZ?.value, "H");
    assert.equal(atoms.iU?.value, "R");
    assert.equal(atoms.fY?.value, "YK");
    assert.equal(atoms.LT?.value, "q4");
    assert.equal(atoms.rG?.value, "K");
    assert.equal(atoms.MS?.value, "message");
    assert.equal(atoms.Dm?.value, "ack");
    assert.equal(atoms.R1?.value, "attempt");
    Reflect.deleteProperty(Kktf, "Wf");
    assert.equal(cloudActivityAtoms(modules).H, undefined);
    assert.equal(draftServerAtom(modules)?.value, "C");
});

test("the native branch path is read only after the client loads it", () => {
    const { modules } = renderer();
    assert.equal(loadedTrail(modules), undefined);
    const path = {};
    Object.assign(modules.c, { CTBG: { exports: { P: path } } });
    assert.equal(loadedTrail(modules), path);
});
