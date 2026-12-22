import assert from "node:assert/strict";
import test from "node:test";
import { modeCommands, modeExports, sidebarMode } from "./native-modules.js";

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
        'type:"chat-search-command-menu" "keyboard_shortcut" isActive: lastIndexOf( Z:function z:function a:function';
    assert.deepEqual(
        modeCommands(modules(id, source, { a: () => {}, Z: () => {}, z: () => {} })),
        {},
    );
    const candidate = modules(id, source, { z: null });
    assert.equal(modeExports(candidate, id, ["isActive:"], { zf: "z" }, true), undefined);
    const a = (_command: string, _context: object) => true;
    const Z = (_command: string) => false;
    const z = (_command: string, _handler: unknown, _options: object) => () => {};
    const cached = modules(id, source, { a, Z, z });
    assert.deepEqual(modeCommands(cached), { aP: a, Zu: Z, zf: z });
    const stale = { [id]: { id: "retired", exports: { a, Z, z } } };
    for (const c of [{}, Object.create(cached.c), stale])
        assert.deepEqual(modeCommands(Object.assign(modules(id, source, {}), { c })), {});
    const getter = Object.defineProperty({ a, Z }, "z", {
        get: () => assert.fail("must not evaluate a command getter"),
    });
    assert.deepEqual(modeCommands(modules(id, source, getter)), {});
});
