import assert from "node:assert/strict";
import { test } from "node:test";
import { modeCommands, sidebarMode } from "./native-modules.js";

function modules(id: string, source: string, values: Record<string, unknown>) {
    return Object.assign(
        (key: string) => {
            assert.equal(key, id);
            return values;
        },
        { m: { [id]: { toString: () => source } } },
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
        'chat-search-command-menu "keyboard_shortcut" isActive: lastIndexOf( Z:function z:function a:function';
    const a = () => true;
    const Z = () => false;
    const z = () => () => {};
    assert.deepEqual(modeCommands(modules("q3HK", signature, { a, Z, z })), {
        aP: a,
        Zu: Z,
        zf: z,
    });
    assert.deepEqual(modeCommands(modules("q3HK", signature, { aP: a, Z, z })), {});
});
