import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudRouteMarkers } from "./cloud.js";
import { archiveIdentityMarkers, archiveOwnerMarkers } from "./cloud-archive.js";
import {
    cloudActivityAtoms,
    cloudOperation,
    draftServerAtom,
    loadedTrail,
} from "./cloud-modules.js";
import { nativeCloudMarkers } from "./cloud-native-actions.js";
import { desktopModulesForBuild } from "./native-modules.js";

function renderer() {
    const fields = "C f N Y a v cK R u S YK q4 i K Wf r W H d".split(" ");
    const Kktf = Object.fromEntries(fields.map((name) => [name, { value: name }]));
    const exports: Record<string, Record<string, unknown>> = {
        Kktf,
        p0Ph: { D: { value: "ack" }, M: { value: "message" } },
        PFzG: { R: { value: "attempt" }, P: { value: "stopping" } },
    };
    const modules = Object.assign((key: string) => exports[key] ?? assert.fail(key), {
        m: {
            Kktf: '"fwnP" "p0Ph" "PFzG" cK:()=> q4:()=> Wf:()=>',
            p0Ph: "generation: listed: latestMessageId: D: M:",
            PFzG: '"aFoA" M: P: R: Z: i: _:function(',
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
    assert.equal(atoms.stopping?.value, "stopping");
    Reflect.deleteProperty(modules("PFzG"), "P");
    assert.equal(cloudActivityAtoms(modules).stopping, undefined);
    assert.equal(cloudActivityAtoms(modules).R1?.value, "attempt");
    Reflect.deleteProperty(Kktf, "Wf");
    assert.equal(cloudActivityAtoms(modules).H, undefined);
    assert.equal(draftServerAtom(modules)?.value, "C");
});

test("51550 reads Work branches, messages, attempts and paths only from verified cache entries", () => {
    const { modules, Kktf } = renderer();
    const trail = {};
    const loader = Object.assign(() => assert.fail("factory"), {
        m: {
            mnex: '"ICEI" "XO2S" "aSxu" cK:()=> q4:()=> Wf:()=>',
            XO2S: modules.m.p0Ph,
            aSxu: '"M8ny" M: P: R: Z: i: _:function(',
            Zhfg: '"mnex" current_node: mapping: follow-up P:()=>',
            old: "Dm: MS: QJ: Zv: wb: f4: s6:",
        },
        c: {
            mnex: { id: "mnex", exports: Kktf },
            XO2S: { id: "XO2S", exports: modules("p0Ph") },
            aSxu: { id: "aSxu", exports: modules("PFzG") },
            Zhfg: { id: "Zhfg", exports: { P: trail } },
        },
    });
    const bound = desktopModulesForBuild(loader, "26.1218.51550");
    assert.deepEqual(cloudActivityAtoms(bound), cloudActivityAtoms(modules));
    assert.equal(draftServerAtom(bound), draftServerAtom(modules));
    assert.equal(loadedTrail(bound), trail);
    loader.m.mnex = modules.m.Kktf;
    loader.c.XO2S.id = "p0Ph";
    loader.c.aSxu.id = "unknown";
    Reflect.deleteProperty(loader.c, "Zhfg");
    assert.equal(draftServerAtom(bound), undefined);
    assert.equal(cloudActivityAtoms(bound).R1, undefined);
    assert.equal(cloudActivityAtoms(bound).MS, undefined);
    assert.equal(loadedTrail(bound), undefined);
});

test("the native branch path is read only after the client loads it", () => {
    const { modules } = renderer();
    assert.equal(loadedTrail(modules), undefined);
    const path = {};
    Object.assign(modules.c, { CTBG: { exports: { P: path } } });
    assert.equal(loadedTrail(modules), path);
});

test("current cloud writes require the complete operation family and retain native ownership", () => {
    const writes = {
        W: () => "rename",
        M: () => "archive",
        $6: () => "restore",
        A: () => true,
        m: { value: "lock" },
        o: { value: "busy" },
    };
    const values = {
        QmkR: writes,
        SPnB: { K: { value: "accountUser" }, M: { value: "personal" } },
        sfmI: { e: () => false },
    };
    const registry: Record<string, Record<string, unknown>> = values;
    const modules = Object.assign((id: string) => registry[id] ?? assert.fail(id), {
        m: {
            QmkR: '"chatgpt-archived-conversations" "archived" "undone" "/conversation/id/{conversation_id}/rename" lockedProjectId: assertRequestCurrent: is_archived:!1 M:()=> $6:()=> W:()=>',
            SPnB: [...archiveIdentityMarkers, "K:()=>", "M:()=>"].join(" "),
            sfmI: "is_temporary_chat owner?.user_id e:",
        },
    });
    const rename = async (_input: object) => {};
    const api = { ...writes, W: () => assert.fail("unrelated method"), wt: rename };
    const loader = Object.assign(() => assert.fail("factory"), {
        m: {
            DFdm:
                modules.m.QmkR +
                " wt:async function({scope:e,conversationId:t,previousTitle:n,title:r,expectedIdentity:a,assertRequestCurrent:o})",
        },
        c: { DFdm: { id: "DFdm", exports: api } },
    });
    const bound = desktopModulesForBuild(loader, "26.1218.51550");
    assert.deepEqual(cloudOperation(bound, nativeCloudMarkers), {
        Ad: writes.A,
        Nw: rename,
        tx: writes.M,
        iG: writes.$6,
        V6: writes.m,
        oi: writes.o,
    });
    Reflect.deleteProperty(api, "wt");
    assert.throws(() => cloudOperation(bound, nativeCloudMarkers));
    loader.m.DFdm = modules.m.QmkR;
    api.wt = rename;
    assert.throws(() => cloudOperation(bound, nativeCloudMarkers));
    assert.deepEqual(cloudOperation(modules, nativeCloudMarkers), {
        Ad: writes.A,
        Nw: writes.W,
        tx: writes.M,
        iG: writes.$6,
        V6: writes.m,
        oi: writes.o,
    });
    assert.deepEqual(cloudOperation(modules, archiveIdentityMarkers), {
        Kw: values.SPnB.K,
        MS: values.SPnB.M,
    });
    assert.deepEqual(cloudOperation(modules, archiveOwnerMarkers), { eZ: values.sfmI.e });
    Object.assign(writes, { W: {} });
    assert.throws(() => cloudOperation(modules, nativeCloudMarkers));
    Reflect.deleteProperty(writes, "W");
    assert.throws(() => cloudOperation(modules, nativeCloudMarkers));
    assert.deepEqual(cloudOperation(modules, nativeCloudMarkers, false), {});
});

test("native ChatGPT project routes keep the previous matching contract", () => {
    const path = () => "/c/fixture";
    const legacy = Object.assign(() => ({ mv: path }), {
        m: { legacy: cloudRouteMarkers.join(" ") },
    });
    const current = Object.assign(() => ({ m: path }), {
        m: { jAnS: "temporary-chat fromChatGptFirstSend workTurnVisit m:()=>" },
    });
    for (const resolver of [legacy, current])
        assert.deepEqual(cloudOperation(resolver, cloudRouteMarkers), { mv: path });
});
