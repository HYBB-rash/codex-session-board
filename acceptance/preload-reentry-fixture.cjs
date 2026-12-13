const { ipcRenderer } = require("electron");
const items = "codex-enhancer:ui-items";
const relay = "codex-enhancer:board-relay";
const native = "codex_desktop:message-for-view";
const update = "codex-enhancer:board-update";
const result = "codex-enhancer:board-result";
const launcher = "[data-codex-enhancer-item]";
const page = "[data-codex-enhancer-page]";
const checks = [];
const mutations = [];
const sends = [];
const channels = [relay, native, items];
const unrelated = [];
const polls = new Set();
const deadlines = new Map();
let initial;
let mutation;
let fail = false;
let install;

function menu(title, autoOpen = false) {
    return {
        items: [{ id: "session-board", title, route: "/board", page: { title, body: title } }],
        autoOpen,
    };
}

function check(name, actual, expected) {
    const observation = {
        name,
        actual,
        expected,
        pass: JSON.stringify(actual) === JSON.stringify(expected),
    };
    checks.push(observation);
    ipcRenderer.send("fixture:check", observation);
}

const interactionListeners = new Map();
function watchInteractions(target, types) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type, listener, options) => {
        if (types.includes(type)) {
            interactionListeners.set(listener, type);
            options?.signal?.addEventListener(
                "abort",
                () => interactionListeners.delete(listener),
                { once: true },
            );
        }
        return add(type, listener, options);
    };
}
function observeResources() {
    watchInteractions(window, [
        "keydown",
        "keyup",
        "codex-enhancer:todo-submit",
        "codex-enhancer:todo-result",
        "codex-enhancer:todo-draft-write",
        "codex-enhancer:todo-changed",
    ]);
    watchInteractions(document, [
        "codex-enhancer:can-switch-mode",
        "codex-enhancer:can-search",
        "codex-enhancer:can-navigate",
    ]);
    for (const channel of channels) ipcRenderer.on(channel, () => unrelated.push(channel));
    const timeout = window.setTimeout.bind(window);
    const cancel = window.clearTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => {
        const id = timeout(() => {
            deadlines.delete(id);
            callback(...args);
        }, delay);
        deadlines.set(id, delay);
        return id;
    };
    window.clearTimeout = (id) => {
        deadlines.delete(id);
        cancel(id);
    };
    const interval = window.setInterval.bind(window);
    const clearInterval = window.clearInterval.bind(window);
    window.setInterval = (callback, delay, ...args) => {
        const id = interval(callback, delay, ...args);
        if (delay === 4000) polls.add(id);
        return id;
    };
    window.clearInterval = (id) => {
        polls.delete(id);
        clearInterval(id);
    };
}

function resources() {
    let windowDeliveries = 0;
    const packet = {
        get hostId() {
            windowDeliveries++;
            return null;
        },
    };
    window.dispatchEvent(
        new MessageEvent("message", { data: packet, source: window, origin: location.origin }),
    );
    return [
        ...channels.map((channel) => ipcRenderer.listenerCount(channel)),
        polls.size,
        windowDeliveries,
    ];
}

function createInstaller(entry) {
    const ipc = {
        on(channel, listener) {
            if (fail && channel === items) throw new Error("fixture registration failure");
            return ipcRenderer.on(channel, listener);
        },
        removeListener: (channel, listener) => ipcRenderer.removeListener(channel, listener),
        send(channel, value) {
            sends.push({ channel, value });
        },
        sendSync: () => ({ catalogHostIds: [] }),
        invoke(channel, ...args) {
            if (channel === items) return initial;
            if (channel === update) {
                mutations.push(args);
                return mutation;
            }
            return Promise.reject(new Error(`fixture has no ${channel}`));
        },
    };
    return () =>
        new Function("require", "process", entry)((name) => {
            if (name === "electron") return { ipcRenderer: ipc };
            throw new Error(`Unexpected module ${name}`);
        }, process);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
async function deliver(channel, payload) {
    await ipcRenderer.invoke("fixture:deliver", channel, payload);
    await settle();
}

const write = (id) => deliver(relay, { id, path: "/api/plugin-update", body: {} });
const results = (id) =>
    sends
        .filter((entry) => entry.channel === result && entry.value.id === id)
        .map((entry) => entry.value);
const labels = () =>
    [...document.querySelectorAll(launcher)].map((element) => element.textContent.trim());

async function replaceTwice() {
    const oldItems = Promise.withResolvers();
    initial = oldItems.promise;
    const oldMutation = Promise.withResolvers();
    mutation = oldMutation.promise;
    install();
    const first = window.__codexEnhancerHost;
    check("initial IPC listeners, polls and window deliveries", resources(), [2, 2, 2, 1, 1]);
    await write("in-flight");
    check("in-flight operation reached update boundary once", mutations, [[true]]);
    initial = Promise.resolve(menu("Auto-open", true));
    mutation = Promise.resolve("updated");
    install();
    await settle();
    initial = Promise.resolve(menu("Current"));
    install();
    await settle();
    check("three entries own one set of resources", resources(), [2, 2, 2, 1, 1]);
    check("replacement mounted one launcher", labels(), ["Current"]);
    const mounts = () => sends.filter(({ value }) => value?.stage === "sidebar-mounted").length;
    const beforeRelease = mounts();
    oldItems.resolve(menu("Expired"));
    oldMutation.resolve("expired-result");
    await settle();
    check("late state cannot overwrite replacement launcher", labels(), ["Current"]);
    check("late state cannot remount previous host", mounts(), beforeRelease);
    check("retired relay cannot emit a late receipt", results("in-flight"), []);
    await new Promise((resolve) => setTimeout(resolve, 1300));
    check("retired auto-open cannot mount a page", document.querySelectorAll(page).length, 0);
    first.stop();
    first.stop();
    check("stale host stop preserves replacement launcher", labels(), ["Current"]);
}

async function useAndStopReplacement() {
    await deliver(items, { items: [] });
    check("current native UI notification removes launcher", labels(), []);
    await deliver(items, menu("Live notification"));
    check("replacement handles native UI notification", labels(), ["Live notification"]);
    const before = mutations.length;
    await write("new");
    check("new mutation executes once", mutations.length - before, 1);
    check("new mutation returns one receipt", results("new"), [{ id: "new", value: "updated" }]);
    document.querySelector(launcher)?.click();
    await settle();
    check(
        "native launcher mounts bundled board",
        Boolean(document.querySelector(page)?.firstElementChild?.shadowRoot),
        true,
    );
    const active = window.__codexEnhancerHost;
    active.stop();
    active.stop();
    check("closing the bundled board leaves no deadlines", [...deadlines.values()], []);
    check("double stop releases all owned resources", resources(), [1, 1, 1, 0, 0]);
    check(
        "stop removes real page and launcher",
        document.querySelectorAll(`${page}, ${launcher}`).length,
        0,
    );
}

async function remountUi() {
    const sidebar = document.createElement("div");
    sidebar.setAttribute("data-app-action-sidebar-scroll", "");
    sidebar.style.height = "100px";
    document.body.prepend(sidebar);
    install();
    await settle();
    const runtime = window.__codexEnhancerHost;
    const [poll] = polls;
    const tasks = "[data-codex-enhancer-tasks]";
    const anchor = "data-codex-enhancer-main-watch";
    const retired = [];
    for (let i = 0; i < 20; i++) {
        const surface = sidebar.querySelector(tasks);
        const id = `hidden-${i}`;
        document.querySelector(launcher).click();
        await settle();
        check(
            `mounted surfaces ${i}`,
            [
                document.querySelectorAll(page).length,
                document.querySelectorAll(tasks).length,
                !!surface?.hasAttribute(anchor),
            ],
            [1, 1, true],
        );
        const root = document.querySelector(page).firstElementChild.shadowRoot;
        const editor = document.createElement("dialog");
        root.append(editor);
        editor.showModal();
        runtime.unmountUi();
        const permits = () =>
            document.documentElement.dispatchEvent(
                new Event("codex-enhancer:can-switch-mode", { cancelable: true }),
            );
        check(
            `mounted input boundary ${i}`,
            [editor.isConnected, permits(), ...[...interactionListeners.values()].sort()],
            [
                true,
                false,
                "codex-enhancer:can-navigate",
                "codex-enhancer:can-search",
                "codex-enhancer:can-switch-mode",
                "keydown",
                "keyup",
            ],
        );
        editor.close();
        runtime.unmountUi();
        runtime.unmountUi();
        check(
            `unmounted input boundary ${i}`,
            [
                permits(),
                interactionListeners.size,
                document.documentElement.hasAttribute("data-codex-escape-boundary"),
            ],
            [true, 0, false],
        );
        retired.push(surface);
        await write(id);
        check(
            `unmounted service ${i}`,
            [
                ...resources(),
                polls.has(poll),
                window.__codexEnhancerHost === runtime,
                document.querySelectorAll(
                    `${tasks}, ${launcher}, ${page}, [data-codex-enhancer-task-style]`,
                ).length,
                results(id).length,
            ],
            [2, 2, 1, 1, 1, true, true, 0, 1],
        );
        runtime.mountUi();
        runtime.mountUi();
        await settle();
        check(`remounted resources ${i}`, resources(), [2, 2, 2, 1, 1]);
    }
    check(
        "old surfaces released their main conversation watches",
        retired.every((node) => node && !node.isConnected && !node.hasAttribute(anchor)),
        true,
    );
    runtime.unmountUi();
    window.dispatchEvent(new Event("pagehide"));
    runtime.mountUi();
    check("hidden pagehide leaves no deadlines", [...deadlines.values()], []);
    check("hidden pagehide retires the owner permanently", resources(), [1, 1, 1, 0, 0]);
    sidebar.remove();
}

async function reconnectAfterPagehide() {
    install();
    await settle();
    window.dispatchEvent(new Event("pagehide"));
    check("pagehide releases all owned resources", resources(), [1, 1, 1, 0, 0]);
    check("pagehide removes launcher", labels(), []);
    const unrelatedBefore = unrelated.length;
    const stoppedWrites = mutations.length;
    await write("stopped");
    await deliver(native, {
        type: "codex-app-server-connection-changed",
        hostId: "local",
        state: "disconnected",
    });
    await deliver(items, menu("Stopped"));
    check(
        "unrelated renderer listeners still receive native events",
        unrelated.slice(unrelatedBefore),
        channels,
    );
    check("stopped instance cannot dispatch a write", mutations.length, stoppedWrites);
    check("stopped instance cannot remount", labels(), []);
    install();
    await settle();
    await deliver(native, {
        type: "codex-app-server-connection-changed",
        hostId: "local",
        state: "connected",
    });
    await write("reconnected");
    check("new instance answers after pagehide and reconnect", results("reconnected"), [
        { id: "reconnected", value: "updated" },
    ]);
    check("new instance owns the restored launcher", labels(), ["Current"]);
    window.__codexEnhancerHost.stop();
}

async function recoverFromFailedStart() {
    fail = true;
    install();
    fail = false;
    check(
        "partial registration reports the injected failure",
        sends.some(
            ({ value }) =>
                value?.stage === "preload-failed" &&
                value.error.includes("fixture registration failure"),
        ),
        true,
    );
    check("partial registration releases all owned resources", resources(), [1, 1, 1, 0, 0]);
    install();
    await Promise.resolve();
    check("failed registration can retry", resources(), [2, 2, 2, 1, 1]);
    check("retry remounts launcher", labels(), ["Current"]);
    window.__codexEnhancerHost.stop();
}

ipcRenderer.once("fixture:start", async (_event, entry) => {
    try {
        install = createInstaller(entry);
        observeResources();
        await replaceTwice();
        await useAndStopReplacement();
        await remountUi();
        await reconnectAfterPagehide();
        await recoverFromFailedStart();
        ipcRenderer.send("fixture:result", { checks });
    } catch (error) {
        ipcRenderer.send("fixture:result", { checks, error: String(error.stack ?? error) });
    }
});
