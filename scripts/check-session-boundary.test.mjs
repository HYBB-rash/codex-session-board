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
            sessionBoundary(
                `src/${path}`,
                `export * from '${from}/session-authority/task-store.js'`,
            ).length,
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
        "import('../../extensions/session-authority/task-store.js')",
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

test("ordinary modules use window ports and cannot import cloud authority files", () => {
    const path = "src/runtime/board/new-presentation.ts";
    const imports = [
        "import { cloudCatalogueStore } from './authority/cloud-catalog-store.js'",
        "export * from './authority/cloud-write-journal.js'",
        "import('./authority/cloud-record-evidence.js')",
        "const store = require('./authority/storage.js')",
        "import { createBoardAuthority } from './authority/ports/host.js'",
    ];
    assert.equal(sessionBoundary(path, imports.join("\n")).length, imports.length);
    for (const caller of ["src/extensions/new.ts", "src/migration/new.ts"]) {
        assert.equal(
            sessionBoundary(caller, "import '../runtime/board/authority/cloud-write-store.js'")
                .length,
            1,
        );
    }
    assert.deepEqual(
        sessionBoundary(path, "import { createCloudBoard } from './authority/ports/window.js'"),
        [],
    );
    assert.deepEqual(
        sessionBoundary("src/runtime/main.ts", "import './board/authority/ports/host.js'"),
        [],
    );
    assert.deepEqual(
        sessionBoundary("src/runtime/board/authority/ports/host.ts", "import '../storage.js'"),
        [],
    );
});

test("an extension cannot reach the host journals through its directory membership", () => {
    const path = "src/extensions/new-presentation.ts";
    const imports = [
        "import './session-authority/task-store.js'",
        "export * from './session-authority/windows-ledger.js'",
        "import('./session-authority/todo-store.js')",
        "import './session-authority/ports/todo.js'",
        "import './session-authority/new-internal.js'",
    ];
    assert.equal(sessionBoundary(path, imports.join("\n")).length, imports.length);
    assert.equal(
        sessionBoundary(
            "src/extensions/todo/new.ts",
            "export * from '../session-authority/task-store.js'",
        ).length,
        1,
    );
    assert.equal(
        sessionBoundary(
            "src/extensions/todo/new.ts",
            "import { createTodoStore } from '../session-authority/ports/todo.js'",
        ).length,
        1,
    );
    assert.deepEqual(
        sessionBoundary("src/extensions/service.ts", "import './session-authority/task-store.js'"),
        [],
    );
});

test("new extensions and migration code cannot import session decision or installed writes", () => {
    assert.equal(sessionBoundary("src/extensions/new.ts", "import './lifecycle.js'").length, 1);
    assert.equal(
        sessionBoundary("src/migration/new.ts", "export * from '../extensions/records.js'").length,
        1,
    );
    assert.equal(
        sessionBoundary("src/runtime/new.ts", "import './board/authority/ports/new.js'").length,
        1,
    );
    assert.deepEqual(
        sessionBoundary(
            "src/migration/new.ts",
            "import type { CardRecord } from '../extensions/session-record.js'",
        ),
        [],
    );
});

test("a local Node loader must respect the same session dependency boundary", () => {
    const source = `
        import { createRequire as loader } from 'node:module';
        function getStore() { return load('../runtime/board/authority/storage.js'); }
        const load = loader(__filename);
        loader(__filename)('./session-authority/task-store.js');
        load('./session-intent.js');
    `;
    assert.equal(sessionBoundary("src/extensions/new.ts", source).length, 2);
});
