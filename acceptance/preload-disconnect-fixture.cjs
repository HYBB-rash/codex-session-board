const { ipcRenderer } = require("electron");

const ssh = "remote-ssh-discovered:fixture";
const threadId = "00000000-0000-4000-8000-000000000011";
const checks = [];
const errors = new Set();
const replies = new Map();
let online = true;
let opened;
let pendingNavigation;
const panel = () => document.querySelector("[data-codex-enhancer-wide-board]");
const root = () => panel()?.firstElementChild?.shadowRoot;
const overlay = () => document.querySelector("[data-codex-enhancer-conversation-scrim]");
const toggle = () => document.querySelector("[data-codex-enhancer-conversation-toggle]");
const card = (hostId) =>
    [...(root()?.querySelectorAll(".card-title") ?? [])].find(
        (button) => button.textContent.trim() === hostId,
    );

function check(name, actual, expected) {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    const observation = { name, actual, expected, pass };
    checks.push(observation);
    ipcRenderer.send("fixture:check", observation);
}

async function until(read, label) {
    const limit = performance.now() + 7000;
    while (performance.now() < limit) {
        const value = read();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 40));
    }
    throw Error(`${label}: ${[...errors].join(", ")}`);
}

function thread(hostId) {
    return {
        id: threadId,
        name: hostId,
        preview: "",
        cwd: "/fixture",
        projectId: null,
        updatedAt: 1,
        createdAt: 1,
        recencyAt: null,
        section: null,
        sectionEnteredAt: null,
        ephemeral: false,
        source: "vscode",
        status: { type: "idle" },
        turns: [],
    };
}

function read(hostId, { method, params }) {
    switch (method) {
        case "thread/list":
            return { data: params.archived ? [] : [thread(hostId)], nextCursor: null };
        case "thread/read":
            return { thread: thread(hostId) };
        case "project/list":
        case "thread/loaded/list":
        case "thread/turns/list":
            return { data: [], nextCursor: null };
        default:
            errors.add(method);
            throw Error(method);
    }
}

function deliver(packet) {
    return ipcRenderer.invoke("fixture:deliver", "codex_desktop:message-for-view", packet);
}

function desktop(command) {
    switch (command.kind) {
        case "context":
            return { accountId: "account", userId: "user", sections: [] };
        case "side-chat-links":
            return { kind: "available", links: [] };
        case "project-registry":
            return { entries: [], canCreate: true, canEdit: true, canRemove: true };
        case "watch-workspace":
        case "watch-main-conversation":
            return true;
        case "open":
            opened = [command.hostId, command.threadId];
            return pendingNavigation?.promise ?? true;
        case "watch-conversation": {
            const anchor = document.querySelector(
                `[data-codex-enhancer-conversation-watch="${command.id}"]`,
            );
            anchor.setAttribute("data-codex-enhancer-conversation-route", "current");
            return true;
        }
        default:
            throw Error(command.kind);
    }
}

const ipc = {
    on: (...args) => ipcRenderer.on(...args),
    removeListener: (...args) => ipcRenderer.removeListener(...args),
    send(channel, value) {
        if (channel === "codex-enhancer:board-result") {
            replies.set(value.id, value);
            return;
        }
        if (value?.error) errors.add(value.error);
    },
    sendSync: () => ({ catalogHostIds: online ? ["local", ssh] : ["local"] }),
    async invoke(channel, input) {
        switch (channel) {
            case "codex-enhancer:ui-items":
                return {
                    items: [
                        {
                            id: "session-board",
                            title: "Board",
                            route: "/board",
                            page: { title: "Board", body: "Board" },
                        },
                    ],
                    autoOpen: false,
                };
            case "codex-enhancer:board-desktop":
                return desktop(input);
            case "codex_desktop:message-from-view": {
                const { hostId, request } = input;
                return deliver({
                    type: "mcp-response",
                    hostId,
                    message: { id: request.id, result: read(hostId, request) },
                });
            }
            case "codex-enhancer:board-config":
                return { taskSidebar: true };
            case "codex-enhancer:board-ledger":
                return { batches: [], columnSorts: {} };
            case "codex-enhancer:board-records":
                return { records: {}, legacyCachedCards: [] };
            case "codex-enhancer:board-project-journal":
                return { revision: 0, intents: [], bindings: [] };
            case "codex-enhancer:todo-cache":
            case "codex-enhancer:task-cache":
                return [];
            default:
                throw Error(channel);
        }
    },
};

async function connection(connected) {
    online = connected;
    await deliver({
        type: "codex-app-server-connection-changed",
        hostId: ssh,
        state: connected ? "connected" : "disconnected",
    });
    await until(() => card("local") && Boolean(card(ssh)) === connected, "host visibility");
}

async function boardRequest(path, body) {
    const id = crypto.randomUUID();
    await ipcRenderer.invoke("fixture:deliver", "codex-enhancer:board-relay", { id, path, body });
    const result = await until(() => replies.get(id), path);
    replies.delete(id);
    return result;
}

async function verifyRevocation(label, remoteId) {
    await connection(false);
    const { value } = await boardRequest("/api/refresh", {});
    check(
        `${label} online hosts`,
        value.sessions.map(({ hostId }) => hostId),
        ["local"],
    );
    const previous = opened;
    const { error } = await boardRequest("/api/open", { id: remoteId });
    check(`${label} stale card denied`, !!error && previous === opened, true);
}

function clickCard(hostId) {
    const title = card(hostId);
    const group = title.closest("details");
    if (group) group.open = true;
    title.focus();
    opened = undefined;
    title.click();
}

async function disconnect(hostId, focused) {
    const label = `${hostId} ${focused ? "focused" : "floating"}`;
    const drawer = panel();
    const remoteId = card(ssh).closest(".card").dataset.id;
    clickCard(hostId);
    const button = await until(toggle, "session layout control");
    check(`${label} navigation`, opened, [hostId, threadId]);
    const scrim = overlay();
    if (focused) button.click();
    check(`${label} entered`, drawer.inert, focused);
    const input = document.querySelector("textarea");
    input.focus();
    input.value = `unsent ${label}`;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await verifyRevocation(label, remoteId);
    check(`${label} draft`, [input.isConnected, input.value], [true, `unsent ${label}`]);
    check(`${label} same board`, panel() === drawer, true);
    if (hostId === ssh) {
        check(`${label} released`, !overlay() && !toggle() && !scrim.isConnected, true);
        check(
            `${label} board interactive`,
            !drawer.inert &&
                !drawer.firstElementChild.inert &&
                root().activeElement?.id === "refresh",
            true,
        );
    } else {
        check(`${label} unrelated host`, overlay() === scrim && !panel().inert, true);
    }
    if (overlay()) {
        if (panel().inert) toggle().click();
        overlay().click();
    }
}

async function disconnectWhileOpening() {
    await connection(true);
    const remoteId = card(ssh).closest(".card").dataset.id;
    const held = Promise.withResolvers();
    pendingNavigation = held;
    clickCard(ssh);
    await until(() => opened, "navigation submitted");
    pendingNavigation = undefined;
    check("pending target", opened, [ssh, threadId]);
    const loading = panel().querySelector("[data-codex-enhancer-conversation-loading]");
    check("navigation still pending", !!loading && !toggle(), true);
    await verifyRevocation("pending", remoteId);
    check(
        "pending overlay retired before receipt",
        !overlay() && loading?.isConnected === false,
        true,
    );
    check("pending request returned focus", root().activeElement?.id, "refresh");
    clickCard("local");
    await until(toggle, "local session available before late reply");
    const next = overlay();
    check("same ID on a new route", opened, ["local", threadId]);
    held.resolve(true);
    await boardRequest("/api/refresh", {});
    check(
        "late navigation preserved local overlay",
        !!next && overlay() === next && !!toggle(),
        true,
    );
    next.click();
}

async function run(entry) {
    document.body.innerHTML = `<nav><button data-sidebar-destination>Chats</button></nav>
        <div data-app-shell-frame><header data-app-shell-titlebar style="height:36px">
        <div data-app-shell-header-slot="end"><div><div></div></div></div></header>
        <div data-app-shell-workspace style="height:760px;display:flex"><aside style="width:260px">
        <nav><div data-app-action-sidebar-scroll></div></nav></aside>
        <main data-app-shell-main-surface tabindex="-1" style="flex:1">
        <div data-thread-find-target="conversation"><textarea></textarea></div></main></div></div>`;
    new Function("require", "process", entry)((name) => {
        if (name === "electron") return { ipcRenderer: ipc };
        throw Error(name);
    }, process);
    const opener = await until(
        () =>
            document
                .querySelector("[data-codex-enhancer-tasks]")
                ?.shadowRoot?.getElementById("board-expand"),
        "expand",
    );
    opener.click();
    await until(() => card(ssh) && card("local"), "same ID on both hosts");
    await disconnect("local", false);
    for (const focused of [false, true]) {
        await connection(true);
        await disconnect(ssh, focused);
    }
    await disconnectWhileOpening();
    window.__codexEnhancerHost.stop();
}

ipcRenderer.once("fixture:start", async (_event, entry) => {
    try {
        await run(entry);
        ipcRenderer.send("fixture:result", { checks });
    } catch (error) {
        ipcRenderer.send("fixture:result", { checks, error: String(error.stack ?? error) });
    }
});
