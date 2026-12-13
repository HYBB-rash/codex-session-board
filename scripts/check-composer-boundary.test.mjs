import assert from "node:assert/strict";
import test from "node:test";
import { composerBoundary } from "./check-composer-boundary.mjs";

const observer = "src/runtime/board/native-send.ts";

test("the native send observer accepts readback but cannot own editor input or issue RPC", () => {
    for (const source of [
        'import type { Card } from "../../extensions/service.js";',
        'import { isCurrentConnection } from "../../extensions/desktop/connection.js";',
        'if (request.method !== "turn/start" && request.method !== "turn/interrupt") return;',
    ])
        assert.deepEqual(composerBoundary(observer, source), []);
    for (const source of [
        'import type { DesktopCommand } from "../../extensions/desktop/world.js";',
        'import { nativeComposerAccess } from "../composer-access.js";',
        'export * from "../../installer/todo-native-bridge.js";',
        "const load = () => import(path);",
        'const hook = require("src/installer/todo-native-bridge.js");',
        'type Adapter = import("../../installer/todo-native-bridge.js").Adapter;',
        'window.addEventListener("keydown", save);',
        'desktop["send"](payload);',
        'dispatch({method:"turn/start"});',
        'const stop = "turn/interrupt";',
        "const { invoke } = ipcRenderer;",
    ])
        assert.ok(composerBoundary(observer, source).length, source);
});

test("removed private composer hooks cannot reappear through another runtime module", () => {
    const path = "src/runtime/disguised.ts";
    for (const source of [
        'import type { ComposerAccess } from "../composer/contract.js";',
        'export * from "../installer/official/todo.js";',
        "const hook = window.__codexEnhancerTodoNative;",
        'const hook = Reflect.get(window,"__codexEnhancerTodoNative");',
        'window.addEventListener("codex-enhancer:todo-submit", () => {});',
        'document.querySelector("[data-codex-enhancer-todo-submit]");',
        'navigate({ kind: "composer-restore", draft });',
        'if (method === "turn/start") sendAgain();',
    ])
        assert.ok(composerBoundary(path, source).length, source);
    for (const path of ["src/runtime/board/todo-composer.ts", "src/composer/contract.ts"])
        assert.ok(composerBoundary(path, "").length);
    assert.deepEqual(composerBoundary(path, 'navigate({kind:"new", projectId:null});'), []);
});
