import assert from "node:assert/strict";
import test from "node:test";
import { mappedExports, modeCommands, sidebarMode } from "./native-modules.js";

function modules(id: string, source: string, exports: Record<string, unknown>) {
    return Object.assign(() => assert.fail("must not execute a factory"), {
        m: { [id]: { toString: () => source } },
        c: { [id]: { id, exports } },
    });
}

test("mode discovery cannot run an unloaded factory, inherit a cache slot or evaluate a getter", () => {
    const id = "pasN";
    const source = '"qixt" derived$( ?"work":"codex" {l:';
    const native = modules(id, source, { l: {} });
    const missing = { ...native, c: {} };
    const unused = Object.assign(() => assert.fail("factory execution"), missing);
    assert.deepEqual(sidebarMode(unused), {});
    assert.deepEqual(sidebarMode(Object.assign(unused, { c: Object.create(native.c) })), {});
    assert.deepEqual(
        sidebarMode(
            modules(id, source, {
                get l() {
                    return assert.fail("getter");
                },
            }),
        ),
        {},
    );
    assert.deepEqual(sidebarMode(modules(id, source, { l: () => false })), {});
    assert.deepEqual(sidebarMode(modules("other", source, { l: {} })), {});
    assert.deepEqual(
        sidebarMode(Object.assign(unused, { c: { [id]: { id: "old", exports: { l: {} } } } })),
        {},
    );
});

test("a complete command shape is required even for a uniquely matched cache entry", () => {
    const id = "q3HK";
    const source =
        'chat-search-command-menu "keyboard_shortcut" isActive: lastIndexOf( Z:function z:function a:function';
    assert.deepEqual(
        modeCommands(modules(id, source, { a: () => {}, Z: () => {}, z: () => {} })),
        {},
    );
    const candidate = modules(id, source, { z: null });
    assert.equal(mappedExports(candidate, id, ["isActive:"], { zf: "z" }, true), undefined);
});
