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
