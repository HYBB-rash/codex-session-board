import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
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
    const result = runInNewContext(`(() => {
        let l = {};
        const p = {m:l};
        const window = {addEventListener() {}};
        const pause = ${todoBootstrapCondition(patches, "fixture")};
        p.m.composer = {composer(){return -1}}.composer;
        const unknown = p.m.composer();
        p.m.composer = {${first}}.composer;
        const firstVariant = p.m.composer(4);
        const early = window.__officialTodoReceipt;
        p.m.composer = {${second}}.composer;
        p.m.unrelated = {${stock}}.unrelated;
        p.m.settings = {settings(){return 0}}.settings;
        return [pause, unknown, firstVariant, early, l.composer(4), l.unrelated(), l.settings(),
            window.__officialTodoReceipt, window.__codexEnhancerTodoNative.version];
    })()`);
    assert.deepEqual(Array.from(result), [false, -1, 5, undefined, 6, 3, 1, "fixture", 1]);
});

test("official TODO leaves an unknown renderer unsupported", (context) => {
    const app = mkdtempSync(join(tmpdir(), "official-todo-"));
    context.after(() => rmSync(app, { recursive: true, force: true }));
    const resources = join(app, "Contents", "Resources");
    assert.equal(prepareOfficialTodo(app), undefined);
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "webview.asar"), "unknown renderer");
    assert.equal(prepareOfficialTodo(app), undefined);
});
