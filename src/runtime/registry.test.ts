import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { boardStorageChannels } from "./board/storage.js";
import { trustedAppFrame } from "./ipc/guard.js";
import { createSidebarRegistry, parseUiPayload } from "./registry.js";

const page = { title: "Session Board", body: "Codex Enhancer UI integration successful." };

test("sidebar registration rejects a duplicate id and dispose removes only that item", () => {
    const registry = createSidebarRegistry();
    const remove = registry.register("session-board", {
        id: "session-board",
        title: "Session Board",
        route: "/session-board",
        icon: "layout-dashboard",
        page,
    });
    assert.equal(registry.list().length, 1);
    assert.throws(
        () =>
            registry.register("other", {
                id: "session-board",
                title: "Other",
                route: "/other",
                page,
            }),
        /already registered: session-board/,
    );
    remove();
    assert.deepEqual(registry.list(), []);
});

test("sidebar registration rejects ids and routes that cannot be used as stable keys", () => {
    const registry = createSidebarRegistry();
    assert.throws(
        () => registry.register("ext", { id: "../x", title: "X", route: "/x", page }),
        /id is invalid/,
    );
    assert.throws(
        () =>
            registry.register("ext", {
                id: "session-board",
                title: "Session Board",
                route: "session-board",
                page,
            }),
        /route is invalid/,
    );
});

test("ui payload keeps the registered page text", () => {
    const state = parseUiPayload({
        autoOpen: true,
        items: [{ id: "session-board", title: "Session Board", route: "/session-board", page }],
    });
    assert.equal(state.autoOpen, true);
    assert.equal(state.items[0]?.page.body, page.body);
});

test("ipc accepts only the top-level app frame", () => {
    assert.equal(trustedAppFrame({ url: "app://-/index.html", parent: null }), true);
    assert.equal(trustedAppFrame({ url: "https://chatgpt.com/", parent: null }), false);
    assert.equal(trustedAppFrame({ url: "app://-/index.html", parent: {} }), false);
    assert.equal(trustedAppFrame(null), false);
    assert.equal(
        trustedAppFrame({ url: "app://-/index.html" } as { url: string; parent: unknown }),
        false,
    );
});

test("board storage bridges share account data and keep their channel permissions", (context) => {
    const directory = mkdtempSync(join(tmpdir(), "enhancer-board-storage-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const { desktop, official } = boardStorageChannels(directory);
    const account = '["account","user"]';
    const otherAccount = '["other","user"]';
    const cards = [{ id: "board-card" }];

    desktop["task-cache"](account, cards);
    assert.deepEqual(official["task-cache"](account), cards);
    assert.deepEqual(official["task-cache"](otherAccount), []);
    assert.throws(() => desktop["task-cache"](null), /enhancer IPC rejected/);
    assert.throws(() => official["task-cache"](null), /enhancer IPC rejected/);
    assert.equal(Object.hasOwn(official, "todo-cache"), false);
    assert.equal(Object.hasOwn(official, "board-project-journal"), false);
    assert.deepEqual(desktop["todo-cache"](account), []);
    assert.deepEqual(desktop["board-project-journal"](account), {
        revision: 0,
        bindings: [],
        intents: [],
    });
});
