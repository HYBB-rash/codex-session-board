import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { patchMode261209, patchModel261209 } from "./todo-native-settings-261209.js";

const setter = `async function(e,t,n){let{serviceTier:l,threadSettings:i,daybreak:o,persistAsDefault:r}=n??{};
if(eW){observe(l,r)}let d=eW&&!1===r,s=d||persist(e,t,n);return s}`;

test("draft model options are intercepted before destructuring without changing ordinary defaults", async () => {
    const observed: unknown[] = [];
    const context = {
        eW: true,
        observe: (...entry: unknown[]) => observed.push(entry),
        persist: () => observed.push("persist"),
    };
    const source = `(${patchModel261209(setter)})`;
    await runInNewContext(source, context)("model", "medium", { serviceTier: "priority" });
    const model = (draft: boolean, options: object) =>
        draft ? { ...options, persistAsDefault: false } : null;
    const todo = { ...context, __codexEnhancerTodoNative: { model } };
    await runInNewContext(source, todo)("model", "high", { serviceTier: "default" });
    assert.equal(await runInNewContext(source, { ...todo, eW: false })("model", "high"), false);
    assert.deepEqual(observed, [["priority", undefined], "persist", ["default", false]]);
});

test("changed or ambiguous native settings stop the build adapter", () => {
    assert.throws(() => patchModel261209(setter + setter), /setting changed/);
    assert.throws(() => patchModel261209(setter.replace("!1===r", "!1===i")), /persistence/);
    assert.throws(() => patchMode261209("V7vi(e,t,n){return {}}"), /setting changed/);
});
