import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionBoundary } from "./check-session-boundary.mjs";

test("new UI, transport and platform modules cannot import session authority", () => {
    const paths = [
        "ui/new.ts",
        "compat/new.ts",
        "bin/new.ts",
        "extensions/desktop/new.ts",
        "new-feature/index.ts",
        "runtime/new.ts",
    ];
    for (const path of paths) {
        const from = path.includes("desktop") ? ".." : "../extensions";
        assert.equal(
            sessionBoundary(`src/${path}`, `import { executionRecord } from '${from}/lifecycle.js'`)
                .length,
            1,
        );
        assert.equal(sessionBoundary(`src/${path}`, `import('${from}/records.js')`).length, 1);
        assert.equal(
            sessionBoundary(`src/${path}`, `export * from '${from}/task-store.js'`).length,
            1,
        );
        assert.equal(
            sessionBoundary(
                `src/${path}`,
                `import { readSessionIntent } from '${from}/session-intent.js'`,
            ).length,
            0,
        );
    }
    assert.equal(
        sessionBoundary(
            "src/ui/App.vue",
            `<script setup lang="ts">import "../extensions/lifecycle.ts";</script>`,
        ).length,
        1,
    );
});

test("ordinary board modules cannot read or reexport session authority", () => {
    const path = "src/runtime/board/new-adapter.ts";
    const imports = [
        "import { observeCloudRecord } from '../../extensions/lifecycle.js'",
        "export * from '../../extensions/records.js'",
        "import('../../extensions/task-store.js')",
    ];
    assert.equal(sessionBoundary(path, imports.join("\n")).length, imports.length);
    assert.deepEqual(
        sessionBoundary(
            "src/runtime/board/authority/new-owner.ts",
            "import { decideCloudWrite } from '../../../extensions/lifecycle.js'",
        ),
        [],
    );
    assert.deepEqual(
        sessionBoundary(
            path,
            "import { readSessionIntent } from '../../extensions/session-intent.js'",
        ),
        [],
    );
});
