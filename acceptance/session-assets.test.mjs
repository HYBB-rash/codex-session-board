import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const retired =
    /(?:\/api\/priority\b|\bpriority-(?:sort|tag|entry|feedback)\b|\/api\/todo\/|\bnew-todo\b|\bcolumn-todo\b|\bdata-todo-[\w-]+|\btodo-(?:run|card|create|edit|delete|handoff|attachments|status|picker)\b|\btodo(?:Supported|Handoffs|SortColumn|StoreId|Cache)\b|\bhiddenThreads\b|\bpendingThread\b|\b__codexEnhancerTodoNative\b|\bcodex-enhancer:todo-)/;
const obsoleteModule = /(?:^|\/)(?:todos?|priority)(?:[-.][^/]*)?\.(?:c?js|mjs|jsx|css)$/;

function checkAsset(path, bytes) {
    assert.doesNotMatch(path, obsoleteModule);
    const keyword = bytes.match(retired)?.[0];
    assert.equal(keyword, undefined, `${path} still contains ${keyword}`);
}

function verifyModules(directory) {
    const paths = readdirSync(directory, { recursive: true });
    assert.ok(paths.length > 0);
    for (const name of paths) {
        if (!/\.(?:c?js|mjs|jsx|css|html|json|webmanifest)$/.test(name)) continue;
        checkAsset(name, readFileSync(join(directory, name), "utf8"));
    }
}

test("Web, PWA and MCP ship only active Session controls", () => {
    const runtime = join(import.meta.dirname, "../dist");
    const assets = join(runtime, "board-assets");
    verifyModules(assets);
    verifyModules(join(runtime, "ui"));
    for (const name of ["board.js", "mcp.html"]) {
        const client = readFileSync(join(assets, name), "utf8");
        for (const feature of [
            "new-session",
            "/api/new",
            "/api/archive",
            "/api/projects",
            "/api/sessions",
            "/api/state",
            "/api/column-sort",
        ]) {
            assert.ok(client.includes(feature), `${name} lacks ${feature}`);
        }
    }
    const registry = JSON.parse(readFileSync(join(assets, "board-operations.json"), "utf8"));
    for (const tool of ["Snapshot", "Refresh", "Sort", "Open", "New", "Update", "Archive"]) {
        assert.ok(
            registry.some(({ action }) => action === tool),
            tool,
        );
    }
    const worker = readFileSync(join(assets, "sw.js"), "utf8");
    assert.match(worker, /no-store/);
    assert.doesNotMatch(worker, /\bcaches\.(?:open|match|put)\b/);
});

test("stale bundled controls fail the candidate check without banning ordinary text", () => {
    for (const [name, bytes] of [
        ["board.js", "/api/todo/run"],
        ["mcp.html", "data-todo-id"],
        ["sw.js", "todoHandoffs"],
        ["board.js", "/api/priority"],
        ["mcp.html", "priority-sort"],
        ["cached.css", ".priority-entry"],
        ["ui/priority.js", ""],
        ["cached.css", "#column-todo"],
        ["old/chunk.js", "todoSupported"],
        ["ui/todos.js", ""],
        ["todo-run-settings.js", ""],
    ])
        assert.throws(() => checkAsset(name, bytes), assert.AssertionError);
    checkAsset("session.js", "user-authored TODO note");
});
