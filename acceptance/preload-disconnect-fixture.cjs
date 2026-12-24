const { ipcRenderer } = require("electron");

const ssh = "remote-ssh-discovered:fixture";
const threadId = "00000000-0000-4000-8000-000000000011";
const checks = [];
const errors = new Set();
const replies = new Map();
let online = true;
let opened;
let pendingNavigation;
let opens = 0;
const nativeWrites = [];
const retiredIpc = [];
const panel = () => document.querySelector("[data-codex-enhancer-wide-board]");
const root = () => panel()?.firstElementChild?.shadowRoot;
const overlay = () => document.querySelector("[data-codex-enhancer-conversation-scrim]");
const toggle = () => document.querySelector("[data-codex-enhancer-conversation-toggle]");
function card(hostId) {
    const id = hostId === "local" ? threadId : JSON.stringify([hostId, threadId]);
    return root()?.querySelector(`[data-id="${CSS.escape(id)}"] .card-title`);
}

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
    if (method.startsWith("fs/") || method === "command/exec")
        return ipcRenderer.invoke("fixture:files", { method, params });
    switch (method) {
        case "thread/list":
            return { data: params.archived ? [] : [thread(hostId)], nextCursor: null };
        case "thread/read":
            return { thread: thread(hostId) };
        case "project/list":
            return {
                data:
                    hostId === ssh
                        ? [{ id: "remote-project", name: "Fixture", roots: [{ path: "/fixture" }] }]
                        : [],
                nextCursor: null,
            };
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
        case "data-home":
            return `/fixture/${command.hostId}`;
        case "local-project-memberships":
            return {};
        case "side-chat-links":
            return { kind: "available", links: [] };
        case "project-registry":
            return { entries: [], canCreate: true, canEdit: true, canRemove: true };
        case "watch-workspace": {
            const board = document.querySelector(
                `[data-codex-enhancer-workspace-watch="${command.id}"]`,
            );
            board.setAttribute(
                "data-codex-enhancer-workspace-navigation",
                JSON.stringify({ page: { kind: "draft" }, reason: "initial" }),
            );
            board.dispatchEvent(new Event("codex-enhancer:workspace-navigation"));
            return true;
        }
        case "new":
            opens++;
            opened = [command.hostId, command.projectId];
            return "composer";
        case "watch-main-conversation":
            document
                .querySelector(`[data-codex-enhancer-main-watch="${command.id}"]`)
                .setAttribute("data-codex-enhancer-product-mode", "work");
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
    async invoke(channel, input, update) {
        if (channel.startsWith("codex-enhancer:todo-")) {
            retiredIpc.push(channel);
            throw Error("retired channel");
        }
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
                if (/^(?:todo-|composer-(?:read|status|restore))/.test(input.kind))
                    retiredIpc.push(input.kind);
                return desktop(input);
            case "codex_desktop:message-from-view": {
                const { hostId, request } = input;
                if (/^(?:turn\/(?:start|interrupt)|thread\/start|worktree\/)/.test(request.method))
                    nativeWrites.push(request.method);
                return deliver({
                    type: "mcp-response",
                    hostId,
                    message: { id: request.id, result: await read(hostId, request) },
                });
            }
            case "codex-enhancer:board-config":
                return { taskSidebar: true };
            case "codex-enhancer:board-ledger":
                if (update) return { committed: true, ledger: update.next };
                return { batches: [], columnSorts: {} };
            case "codex-enhancer:board-records":
                return { records: {}, legacyCachedCards: [] };
            case "codex-enhancer:board-project-journal":
                return { revision: 0, intents: [], bindings: [] };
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

async function checkOverlayLanguage({ input, label, button, scrim, drawer, focused }) {
    const before = [
        nativeWrites.length,
        opens,
        ipcRenderer.listenerCount("codex-enhancer:board-relay"),
    ];
    const language = () => button.closest("[lang]")?.lang;
    for (const [locale, text] of [
        ["zh-CN", focused ? "还原到浮窗" : "展开会话"],
        ["en-US", focused ? "Restore window" : "Expand session"],
    ]) {
        document.documentElement.lang = locale;
        await until(
            () => language() === locale && root()?.querySelector(".board-page").lang === locale,
            "overlay locale",
        );
        const name = `${label} ${locale}`;
        check(
            name + " context",
            [scrim === overlay(), drawer === panel(), button === toggle(), drawer.inert],
            [true, true, true, focused],
        );
        check(
            name + " native input",
            [
                document.activeElement === input,
                input.value,
                input.selectionStart,
                input.selectionEnd,
            ],
            [true, `unsent ${label}`, 1, 4],
        );
        check(
            name + " actions",
            [nativeWrites.length, opens, ipcRenderer.listenerCount("codex-enhancer:board-relay")],
            before,
        );
        check(name + " labels", [button.ariaLabel, button.title], [text, text]);
    }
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
    input.setSelectionRange(1, 4);
    await checkOverlayLanguage({ input, label, button, scrim, drawer, focused });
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

function nativeToolbar(composer) {
    const toolbar = document.createElement("section");
    composer.after(toolbar);
    const observed = [];
    const picker = document.createElement("input");
    picker.type = "file";
    toolbar.append(picker);
    picker.onchange = () => observed.push(picker.files[0].name);
    const transfer = new DataTransfer();
    transfer.items.add(new File(["fixture"], "native.txt", { type: "text/plain" }));
    picker.files = transfer.files;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    for (const action of ["worktree", "approve", "stop", "edit"]) {
        const button = document.createElement("button");
        button.textContent = action;
        button.onclick = () => observed.push(action);
        toolbar.append(button);
        button.click();
    }
    check("native attachment and action handlers each receive one event", observed, [
        "native.txt",
        "worktree",
        "approve",
        "stop",
        "edit",
    ]);
    return { toolbar, picker };
}

function nativeFirstSend(composer) {
    const input = [];
    const request = {
        id: crypto.randomUUID(),
        method: "turn/start",
        params: {
            threadId,
            clientUserMessageId: crypto.randomUUID(),
            input: [{ type: "text", text: "hello" }],
        },
    };
    const dispatch = () =>
        window.dispatchEvent(
            new CustomEvent("codex-message-from-view", {
                detail: { type: "mcp-request", hostId: ssh, request },
            }),
        );
    composer.onkeydown = (event) => {
        if (event.defaultPrevented || event.isComposing || event.shiftKey || event.key !== "Enter")
            return;
        input.push(composer.textContent);
        dispatch();
    };
    composer.textContent = "hello";
    const enter = (options) =>
        composer.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Enter",
                bubbles: true,
                cancelable: true,
                ...options,
            }),
        );
    check(
        "IME and multiline input remain native",
        [enter({ isComposing: true }), enter({ shiftKey: true }), input.length],
        [true, true, 0],
    );
    enter({});
    dispatch();
    check("one native submit despite duplicate request observation", input, ["hello"]);
}

async function disconnectDraft() {
    await connection(true);
    const drawer = panel();
    const composer = document.createElement("div");
    composer.className = "ProseMirror";
    composer.contentEditable = "true";
    document.querySelector("main").append(composer);
    root().getElementById("new-session").click();
    const host = await until(
        () => root().querySelector("#new-target[open] #new-host"),
        "new host picker",
    );
    host.click();
    const option = await until(
        () =>
            root()
                .getElementById(host.getAttribute("aria-controls"))
                ?.querySelector(`[data-option-id="host:${ssh}"]`),
        "SSH draft option",
    );
    option.click();
    await until(() => host.dataset.value === `host:${ssh}`, "SSH host selected");
    const submit = await until(
        () => root().querySelector("#new-target-open:enabled"),
        "SSH draft submit",
    );
    submit.click();
    const focus = await until(toggle, "draft focus control");
    check("SSH draft uses selected host and project", opened, [ssh, "remote-project"]);
    check("one native composer opening with no automatic send", [opens, nativeWrites], [1, []]);
    const { toolbar, picker } = nativeToolbar(composer);
    nativeFirstSend(composer);
    composer.textContent = "unsent remote draft";
    focus.click();
    check("SSH draft focused", drawer.inert, true);
    await connection(false);
    check(
        "SSH draft released",
        !overlay() && !toggle() && !drawer.inert && root().activeElement?.id === "refresh",
        true,
    );
    check(
        "SSH draft preserved",
        [composer.isConnected, composer.textContent],
        [true, "unsent remote draft"],
    );
    check(
        "unsent native attachment retained",
        [picker.isConnected, await picker.files[0].text()],
        [true, "fixture"],
    );
    toolbar.remove();
    composer.remove();
    await connection(true);
    check(
        "reconnect never replays the first turn, interruption or worktree request",
        [opens, nativeWrites],
        [1, []],
    );
    check("reconnection does not reopen a revoked draft", !overlay() && panel() === drawer, true);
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

function observeIntervals() {
    const intervals = new Map();
    const start = window.setInterval.bind(window);
    const stop = window.clearInterval.bind(window);
    window.setInterval = (callback, delay, ...args) => {
        const id = start(callback, delay, ...args);
        intervals.set(id, delay);
        return id;
    };
    window.clearInterval = (id) => {
        intervals.delete(id);
        stop(id);
    };
    return () => [...intervals.values()].sort();
}

function fixtureMenu() {
    const control = document.getElementById("mode");
    const menu = document.getElementById("choices");
    control.onkeydown = (event) => {
        if (event.key === "Enter") control.ariaExpanded = "false";
    };
    return async () => {
        control.ariaExpanded = "true";
        const choice = await until(
            () => menu.querySelector("[data-codex-enhancer-choice]"),
            "third mode",
        );
        choice.click();
        await until(
            () =>
                control.hasAttribute("data-codex-enhancer-mode") &&
                control.ariaExpanded === "false",
            "selected mode",
        );
    };
}

function selectNativeMode(tasks, mode) {
    const button = document.getElementById("mode");
    const title = mode === "work" ? "ChatGPT Work" : "Codex";
    button.firstElementChild.textContent = title;
    button.ariaLabel = `Switch mode, current mode: ${title}`;
    const choices = document.getElementById("choices");
    choices.children[mode === "work" ? 0 : 1].append(choices.querySelector("svg"));
    tasks.setAttribute("data-codex-enhancer-product-mode", mode);
}

async function repeatDrawer(opener, enter, intervals) {
    const tasks = document.querySelector("[data-codex-enhancer-tasks]");
    const watch = tasks.getAttribute("data-codex-enhancer-main-watch");
    const hot = root();
    const expected = intervals();
    const services = ipcRenderer.listenerCount("codex-enhancer:board-relay");
    const visits = new Set();
    for (let i = 0; i < 20; i++) {
        const current = panel();
        visits.add(current.getAttribute("data-codex-enhancer-workspace-watch"));
        const field = root().getElementById("refresh");
        field.focus();
        if (root().activeElement !== field) throw Error(`could not focus refresh ${i}`);
        root().getElementById("board-collapse").click();
        await until(
            () => !panel() && current.hidden && tasks.shadowRoot.activeElement === opener,
            "collapsed to handle",
        );
        if (
            intervals().length !== 1 ||
            document.querySelector("[data-codex-enhancer-workspace-watch]")
        )
            throw Error(`retained drawer polling or route ${i}: ${intervals()}`);
        selectNativeMode(tasks, i % 2 ? "work" : "codex");
        await until(() => !opener.checkVisibility(), "native mode restored");
        await enter();
        await until(() => opener.checkVisibility(), "Enhancer handle visible");
        if (panel() || !hot.host.isConnected) throw Error("mode re-entry lost the hidden board");
        opener.click();
        await until(
            () => root()?.activeElement === field,
            `restored focus ${i} ${root() === hot} ${root()?.activeElement?.id} ${field.isConnected} ${intervals()}`,
        );
        if (
            root() !== hot ||
            intervals().join() !== expected.join() ||
            tasks.getAttribute("data-codex-enhancer-main-watch") !== watch ||
            ipcRenderer.listenerCount("codex-enhancer:board-relay") !== services
        )
            throw Error(`resource count changed in cycle ${i}`);
    }
    check(
        "twenty visits with one service, stable timers and a new route per opening",
        [visits.size, services, expected],
        [20, 1, [2000, 4000, 4000]],
    );
}

async function run(entry) {
    document.documentElement.lang = "en-US";
    const intervals = observeIntervals();
    document.body.innerHTML = `<script type="module" src="/assets/348410.72fffc68ce.js"></script>
        <div data-sidebar-navigation-root="true"><nav><button id="mode" aria-label="Switch mode, current mode: ChatGPT Work" aria-expanded="false" aria-haspopup="menu" data-size="lg" data-optically-align="start" aria-controls="choices"><span class="sr-only">ChatGPT Work</span></button></nav></div>
        <div role="menu" id="choices" aria-labelledby="mode"><div role="menuitem"><div><span><span>ChatGPT Work</span><span>Work description</span></span><svg></svg></div></div><div role="menuitem">Codex</div></div>
        <nav><button data-sidebar-destination>Chats</button></nav>
        <div data-app-shell-frame style="height:760px">
        <div data-app-shell-workspace data-app-shell-workspace-row style="position:relative;height:100%;display:flex">
        <header data-app-shell-titlebar style="position:absolute;inset:0 0 auto 260px;height:36px">
        <div data-app-shell-header-slot="end"><div><div></div></div></div></header>
        <aside style="width:260px">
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
    const enter = fixtureMenu();
    check("official sidebar before selecting Enhancer", opener.checkVisibility(), false);
    await enter();
    opener.click();
    await until(() => card(ssh) && card("local"), "same ID on both hosts");
    await repeatDrawer(opener, enter, intervals);
    await disconnect("local", false);
    for (const focused of [false, true]) {
        await connection(true);
        await disconnect(ssh, focused);
    }
    await disconnectWhileOpening();
    await disconnectDraft();
    window.__codexEnhancerHost.stop();
    check("no retired cache or native composer IPC", retiredIpc, []);
    check("timers after shutdown", intervals(), []);
}

ipcRenderer.once("fixture:start", async (_event, entry) => {
    try {
        await run(entry);
        ipcRenderer.send("fixture:result", { checks });
    } catch (error) {
        ipcRenderer.send("fixture:result", { checks, error: String(error.stack ?? error) });
    }
});
