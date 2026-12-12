import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { requireCompatibleBuild } from "../official-rpm.js";
import { rpmTodoRenderer, supportsTodoNative } from "../todo-native.js";
import { prepareOfficialTodo, todoBootstrapCondition, todoModulePatches } from "./todo.js";

function chunk(factories: string) {
    return `export const __webpack_modules__={${factories}};\n//# sourceMappingURL=test.js.map`;
}

test("official TODO replaces known factory variants before registering the bridge", () => {
    const first = "composer(value){return value}";
    const second = "composer(input){return input}";
    const stock = "unrelated(){return 3}";
    const patches = todoModulePatches([
        [chunk(`${first},${stock}`), chunk(`${first.replace("value}", "value+1}")},${stock}`)],
        [chunk(second), chunk(second.replace("input}", "input+2}"))],
        [chunk("settings(){return 0}"), chunk("settings(){return 1}")],
    ]);
    for (const moduleTable of [
        ["p", "l"],
        ["u", "i"],
    ] as const) {
        const [loader, table] = moduleTable;
        const result = runInNewContext(`(() => {
            let ${table} = {};
            const ${loader} = {m:${table}};
            const window = {addEventListener() {}};
            const pause = ${todoBootstrapCondition(patches, "fixture", moduleTable)};
            ${loader}.m.composer = {composer(){return -1}}.composer;
            const unknown = ${table}.composer();
            ${loader}.m.composer = {${first}}.composer;
            const firstVariant = ${table}.composer(4);
            const early = window.__officialTodoReceipt;
            ${loader}.m.composer = {${second}}.composer;
            ${loader}.m.unrelated = {${stock}}.unrelated;
            ${loader}.m.settings = {settings(){return 0}}.settings;
            return [pause, unknown, firstVariant, early, ${table}.composer(4), ${table}.unrelated(),
                ${table}.settings(), window.__officialTodoReceipt, window.__codexEnhancerTodoNative.version];
        })()`);
        assert.deepEqual(Array.from(result), [false, -1, 5, undefined, 6, 3, 1, "fixture", 1]);
    }
});

test("official TODO leaves an unknown renderer unsupported", (context) => {
    const app = mkdtempSync(join(tmpdir(), "official-todo-"));
    context.after(() => rmSync(app, { recursive: true, force: true }));
    const resources =
        process.platform === "linux" ? join(app, "resources") : join(app, "Contents", "Resources");
    assert.equal(prepareOfficialTodo(app), undefined);
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "webview.asar"), "unknown renderer");
    assert.equal(prepareOfficialTodo(app), undefined);
});

test("Linux TODO installs the bridge before lazy renderer modules register", () => {
    const patches = todoModulePatches([
        [chunk("composer(){return 0}"), chunk("composer(){return 1}")],
    ]);
    const condition = todoBootstrapCondition(patches, "linux", ["u", "i"], true);
    const result = runInNewContext(`(() => {
        let i = {};
        const u = {m:i};
        const window = {addEventListener() {}};
        const pause = ${condition};
        u.m.composer = {composer(){return 0}}.composer;
        return [pause, window.__officialTodoReceipt, i.composer()];
    })()`);
    assert.deepEqual(Array.from(result), [false, "linux", 1]);
});

test("a lazy session notice factory uses the same loader without delaying the TODO receipt", () => {
    const todo = todoModulePatches([[chunk("todo(){return 0}"), chunk("todo(){return 1}")]]);
    const notices = todoModulePatches([[chunk("notice(){return 0}"), chunk("notice(){return 2}")]]);
    const condition = todoBootstrapCondition(todo, "mac", ["u", "i"], false, null, notices);
    const result = runInNewContext(`(() => {
        let i = {};
        const u = {m:i};
        const window = {addEventListener() {}};
        ${condition};
        u.m.todo = {todo(){return 0}}.todo;
        const ready = window.__officialTodoReceipt;
        u.m.notice = {notice(){return -1}}.notice;
        const unknown = i.notice();
        u.m.notice = {notice(){return 0}}.notice;
        return [ready, unknown, i.todo(), i.notice(), window.__officialTodoReceipt];
    })()`);
    assert.deepEqual(Array.from(result), ["mac", -1, 1, 2, "mac"]);
});

test("signed Linux TODO adapters pin startup, picker and workspace assets per renderer", () => {
    for (const [build, boot, composer, workspace] of [
        ["21633", "f9b642d3b6", "4add0d99e1", "8b5cc75d62"],
        ["22210", "4632351aa0", "4add0d99e1", "5012a60e1f"],
        ["32027", "676ed1a9f4", "c7c82fb943", "bcb3a3cdfd"],
    ]) {
        const { archiveSha256, rendererSha256 } = requireCompatibleBuild(`26.1209.${build}`);
        assert.ok(supportsTodoNative(archiveSha256));
        assert.equal(rpmTodoRenderer(archiveSha256), undefined);
        const plan = rpmTodoRenderer(rendererSha256);
        assert.ok(plan);
        assert.equal(plan.bootEntry, `webview/assets/348410.${boot}.js`);
        const entries = plan.entries();
        assert.equal(new Set(entries.map(([entry]) => entry)).size, 19);
        assert.equal(entries[0]?.[0], `webview/assets/async/586229.${composer}.js`);
        assert.equal(entries[1]?.[0], `webview/assets/async/448563.${workspace}.js`);
        for (const [, patch] of entries) assert.throws(() => patch(Buffer.from("unknown")), /TODO/);
    }
});

test("an unknown lazy factory leaves ordinary behavior intact and disables the TODO claim", () => {
    const patches = todoModulePatches([
        [chunk("composer(){return 0}"), chunk("composer(){return 1}")],
    ]);
    const condition = todoBootstrapCondition(patches, "linux", ["u", "i"], true);
    const { bridge, original } = runInNewContext(`(()=>{
        let i={}; const u={m:i}; const window={addEventListener(){}};
        ${condition};
        u.m.composer={composer(){return 2}}.composer;
        return {bridge:window.__codexEnhancerTodoNative,original:i.composer()};
    })()`);
    assert.equal(original, 2);
    assert.equal(bridge.version, null);
    assert.throws(() => bridge.arm({ id: "not-armed" }), /绑定已变更/);
});
