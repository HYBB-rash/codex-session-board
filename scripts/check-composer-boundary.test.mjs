import assert from "node:assert/strict";
import test from "node:test";
import { composerBoundary } from "./check-composer-boundary.mjs";

test("Composer features cannot import build adapters or reach them through a loader", () => {
    const path = "src/runtime/board/todo-composer.ts";
    assert.deepEqual(
        composerBoundary(path, 'import type { ComposerAccess } from "../../composer/contract.js";'),
        [],
    );
    for (const source of [
        'import type { DesktopCommand } from "../../extensions/desktop/world.js";',
        'import { nativeComposerAccess } from "../composer-access.js";',
        'export * from "../../installer/todo-native-bridge.js";',
        "const load = () => import(path);",
        'const hook = require("src/installer/todo-native-bridge.js");',
        'type Adapter = import("../../installer/todo-native-bridge.js").Adapter;',
    ])
        assert.equal(composerBoundary(path, source).length, 1, source);
});
