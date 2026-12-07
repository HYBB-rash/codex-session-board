import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { boardStorageChannels } from "./board/storage.js";
import { boardFrame, trustedAppFrame } from "./ipc/guard.js";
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

test("board IPC accepts the Codex shell with route restoration parameters", () => {
    const url = "app://-/index.html?restoreLastRoute=1";
    assert.equal(boardFrame({ senderFrame: { url, parent: null } }), true);
    assert.equal(boardFrame({ senderFrame: { url, parent: {} } }), false);
    assert.equal(
        boardFrame({ senderFrame: { url: url.replace("index.html", "other.html"), parent: null } }),
        false,
    );
});

test("board storage bridges share account data and keep their channel permissions", (context) => {
    const directory = mkdtempSync(join(tmpdir(), "enhancer-board-storage-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const desktop = boardStorageChannels(directory, "desktop");
    const official = boardStorageChannels(directory, "official");
    const desktopCache = desktop.get("codex-enhancer:task-cache");
    const officialCache = official.get("codex-enhancer:task-cache");
    assert.ok(desktopCache && officialCache);
    const account = '["account","user"]';
    const otherAccount = '["other","user"]';
    const cards = [{ id: "board-card" }];

    desktopCache(account, cards);
    assert.deepEqual(officialCache(account), cards);
    assert.deepEqual(officialCache(otherAccount), []);
    assert.throws(() => desktopCache(null), /enhancer IPC rejected/);
    assert.throws(() => officialCache(null), /enhancer IPC rejected/);
    const desktopTodos = desktop.get("codex-enhancer:todo-cache");
    const officialTodos = official.get("codex-enhancer:todo-cache");
    assert.ok(desktopTodos && officialTodos);
    assert.deepEqual(desktopTodos(account), []);
    officialTodos(account, cards);
    assert.deepEqual(desktopTodos(account), cards);
    assert.deepEqual(officialTodos(otherAccount), []);
    assert.equal(
        official.has("codex-enhancer:board-project-journal"),
        process.platform === "linux",
    );
    const officialConfig = official.get("codex-enhancer:board-config");
    assert.ok(officialConfig);
    assert.deepEqual(officialConfig(account), {
        mode: "four",
        syncTitles: false,
        pageSize: 100,
        maxPages: 100,
        historyPerPoll: 20,
        ...(process.platform === "darwin" && { taskSidebar: true, recentResults: true }),
    });
    assert.deepEqual(desktop.get("codex-enhancer:board-project-journal")?.(account), {
        revision: 0,
        bindings: [],
        intents: [],
    });
});
