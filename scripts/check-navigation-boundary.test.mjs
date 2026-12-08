import assert from "node:assert/strict";
import { test } from "node:test";
import { navigationBoundary } from "./check-navigation-boundary.mjs";

const path = "src/runtime/board/navigation.ts";

test("Navigation consumers can use public and board types and cannot access native adapters", () => {
    assert.deepEqual(
        navigationBoundary(path, 'import type { Navigation } from "../../navigation/contract.js";'),
        [],
    );
    for (const source of [
        'import type { ConversationRouter } from "../../extensions/desktop/conversation-route.js";',
        'import { startUiHost } from "../host.js";',
        'export * from "../navigation-access.js";',
        "const run = await import(adapter);",
        'const native = document.querySelector("section");',
        'const fiber = target["__reactFiber$"];',
        'const anchor = target.querySelector("[data-app-shell-workspace]");',
        "const draft = state.submittedThreadId;",
    ])
        assert.notEqual(navigationBoundary(path, source).length, 0, source);
});
