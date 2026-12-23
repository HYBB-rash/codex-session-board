import assert from "node:assert/strict";
import { test } from "node:test";
import {
    draftAtoms,
    hostMessages,
    modeCommands,
    projectAtoms,
    remoteConnections,
    sidebarMode,
    sidebarSections,
} from "./native-modules.js";

import { desktopModulesForBuild } from "./renderer.js";

function modules(id: string, source: string, values: Record<string, unknown>) {
    return Object.assign(
        (key: string) => {
            assert.equal(key, id);
            return values;
        },
        { m: { [id]: { toString: () => source } }, c: { [id]: { id, exports: values } } },
    );
}

test("current and earlier modes use the native selection atom, never the menu label", () => {
    const atom = { value: "work" };
    const source = '"qixt" derived$( ?"work":"codex" {l:';
    assert.deepEqual(sidebarMode(modules("pasN", source, { l: atom })), { lP: atom });
    assert.deepEqual(sidebarMode(modules("other", source, { l: atom })), {});
    assert.deepEqual(sidebarMode(modules("pasN", "unrelated", { l: atom })), {});
    assert.deepEqual(sidebarMode(modules("pasN", source, { l: null })), {});
    const legacy = 'sidebarProductModeAccountKey: sidebarProductMode: lP: ?"work":"codex"';
    assert.deepEqual(sidebarMode(modules("legacy", legacy, { lP: atom })), { lP: atom });
});

test("a partial command registry cannot mix generations", () => {
    const signature =
        'type:"chat-search-command-menu" "keyboard_shortcut" isActive: lastIndexOf( Z:function z:function a:function';
    const a = (_command: string, _context: object) => true;
    const Z = (_command: string) => false;
    const z = (_command: string, _handler: unknown, _options: object) => () => {};
    assert.deepEqual(modeCommands(modules("q3HK", signature, { a, Z, z })), {
        aP: a,
        Zu: Z,
        zf: z,
    });
    assert.deepEqual(modeCommands(modules("q3HK", signature, { aP: a, Z, z })), {});
    const legacy = 'type:"chat-search-command-menu" "keyboard_shortcut" aP:function zf:function';
    const prior = { aP: a, Zu: Z, zf: z };
    assert.deepEqual(modeCommands(modules("previous", legacy, prior)), prior);
    for (const value of ["work-search-command-menu", "chat-search-command-menu-preview"]) {
        const renamed = (text: string) => text.replace("chat-search-command-menu", value);
        assert.deepEqual(modeCommands(modules("q3HK", renamed(signature), { a, Z, z })), {});
        assert.deepEqual(modeCommands(modules("previous", renamed(legacy), prior)), {});
    }
});

test("51550 uses the loaded mode and command registry for that renderer only", () => {
    const atom = { value: "work" };
    const commands = {
        a: (_command: string, _context: object) => true,
        Z: (_command: string) => false,
        z: (_command: string, _handler: unknown, _options: object) => () => {},
    };
    const source = '"LqAV" derived$( ?"work":"codex" {l:';
    const loader = Object.assign(() => assert.fail("factory"), {
        m: {
            Kvdf: source,
            AAfX: 'type:"chat-search-command-menu" "keyboard_shortcut" isActive: lastIndexOf( Z:function z:function a:function',
            pasN: '"qixt" derived$( ?"work":"codex" {l:',
            legacy: 'sidebarProductModeAccountKey: sidebarProductMode: lP: ?"work":"codex"',
        },
        c: {
            Kvdf: { id: "Kvdf", exports: { l: atom } },
            AAfX: { id: "AAfX", exports: commands },
            pasN: { id: "pasN", exports: { l: {} } },
            legacy: { id: "legacy", exports: { lP: {} } },
        },
    });
    const bound = desktopModulesForBuild(loader, "26.1218.51550");
    assert.deepEqual(sidebarMode(bound), { lP: atom });
    assert.deepEqual(modeCommands(bound), { aP: commands.a, Zu: commands.Z, zf: commands.z });
    for (const version of ["26.1215.41732", "26.1218.51551", "ambiguous-renderer", "legacy"]) {
        const other = desktopModulesForBuild(loader, version);
        assert.deepEqual(sidebarMode(other), { lP: loader.c.pasN.exports.l });
        assert.deepEqual(modeCommands(other), {});
    }
    loader.m.Kvdf = loader.m.pasN;
    assert.deepEqual(sidebarMode(bound), {});
    loader.m.Kvdf = source;
    loader.c.Kvdf.id = "pasN";
    loader.c.AAfX.id = "q3HK";
    assert.deepEqual(sidebarMode(bound), {});
    assert.deepEqual(modeCommands(bound), {});
});

test("51550 selects the project object and never its per-project boolean predicate", () => {
    const selection = { value: { type: "local", projectId: "isolated" } };
    const exports = { G: {}, n: {}, Z: { value: false }, q: selection };
    const source =
        "THREAD_PROJECT_ASSIGNMENTS LOCAL_PROJECTS REMOTE_PROJECTS SELECTED_PROJECT G:()=> Z:()=> n:()=> q:()=>";
    const loader = modules("wEbs", source, exports);
    const bound = desktopModulesForBuild(loader, "26.1218.51550");
    assert.deepEqual(projectAtoms(bound), { Gv: exports.G, Gt: selection, n8: exports.n });
    Reflect.deleteProperty(exports, "q");
    assert.throws(() => projectAtoms(bound));
});

test("project selection, assigned draft and host-specific sidebar operations stay distinct", () => {
    const native = { G: {}, Z: {}, n: {}, R: {}, T: {}, Q: {}, f: () => {}, O: {}, u: {} };
    const projects = modules(
        "ndjw",
        "THREAD_PROJECT_ASSIGNMENTS LOCAL_PROJECTS REMOTE_PROJECTS SELECTED_PROJECT G:()=> Z:()=> n:()=>",
        native,
    );
    assert.deepEqual(projectAtoms(projects), { Gv: native.G, Gt: native.Z, n8: native.n });
    const draft = modules(
        "V3rO",
        'draft-thread-identities-v1 getThreadScopeRouteId: "new-conversation" R:()=> T:()=>',
        native,
    );
    assert.deepEqual(draftAtoms(draft), { RH: native.R, Tl: native.T });
    const sidebar = modules(
        "jFzS",
        "sidebar-accountless-section-order-v1 threadHostId wasPinned onPlacementSettled Q: f:",
        native,
    );
    assert.deepEqual(sidebarSections(sidebar), { QV: native.Q, f2: native.f });
    const hosts = modules(
        "kx7U",
        "remoteSshConnections: remoteWslConnections: oneToOnePairingInAppEnabled: remoteControlConnections: u:",
        native,
    );
    assert.deepEqual(remoteConnections(hosts), { u8: native.u });
    const messages = modules("TL6G", "dispatchHostMessage(e){ mcp-request-delivery O:", native);
    assert.deepEqual(hostMessages(messages), { O1: native.O });
});
