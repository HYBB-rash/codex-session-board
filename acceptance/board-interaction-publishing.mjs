import { createDesktopConnection } from "../src/extensions/desktop/connection.ts";
import { emptyLedger } from "../src/extensions/ledger.ts";
import { createBoardService } from "../src/extensions/service.ts";
import { defaults } from "../src/extensions/settings.ts";
import { createTaskSidebarBoard } from "../src/runtime/board/task-sidebar.ts";
import { mountEnhancerBoard } from "../src/ui/entry/desktop/mount.ts";
import { mountTaskSidebar } from "../src/ui/entry/desktop/tasks.ts";
import { createSessionChanges } from "../src/ui/session-changes.ts";

const ssh = "remote-ssh:fixture";
const delay = () => new Promise((resolve) => setTimeout(resolve, 70));
function check(condition, reason) {
    if (!condition) throw new Error(reason);
}

function memoryFiles() {
    const bytes = new Map();
    const link = (draft, destination) => {
        if (bytes.has(destination) || !bytes.has(draft)) return { exitCode: 1 };
        bytes.set(destination, bytes.get(draft));
        return { exitCode: 0 };
    };
    function run(command, cwd) {
        if (command[3] === "enhancer-task-directory") return { exitCode: 0 };
        if (command[3] === "enhancer-ledger-publication") {
            if (atob(bytes.get(`${cwd}/identity`)) !== command[4]) return { exitCode: 73 };
            return link(`${cwd}/${command[5]}`, `${cwd}/${command[6]}`);
        }
        if (command[0] === "/bin/ln") return link(command[1], command[2]);
        throw new Error("Unexpected native command");
    }
    return (method, { path, command, cwd, dataBase64 }) => {
        if (method === "command/exec") return run(command, cwd);
        if (method === "fs/readDirectory")
            return {
                entries: [...bytes.keys()]
                    .filter((key) => key.startsWith(`${path}/`))
                    .map((key) => ({
                        fileName: key.slice(path.length + 1),
                        isFile: true,
                    })),
            };
        if (method === "fs/readFile") return { dataBase64: bytes.get(path) };
        if (method === "fs/writeFile") bytes.set(path, dataBase64);
        else if (method === "fs/remove") bytes.delete(path);
        else check(method === "fs/watch" || method === "fs/unwatch", `unexpected ${method}`);
        return {};
    };
}

function nativeRows(count) {
    const updatedAt = Date.now() / 1000;
    return Array.from({ length: count }, (_, index) => ({
        id: crypto.randomUUID(),
        name: `row ${index}`,
        cwd: "/fixture",
        source: "vscode",
        preview: "",
        projectId: null,
        updatedAt,
        createdAt: updatedAt - 1,
        section: null,
        sectionEnteredAt: null,
        ephemeral: false,
        status: { type: "idle" },
        turns: [],
    }));
}

function pause() {
    const held = Promise.withResolvers(),
        released = Promise.withResolvers();
    return {
        ready: held.promise,
        wait() {
            held.resolve();
            return released.promise;
        },
        release: released.resolve,
    };
}

function observedBoard(issues, signal) {
    const rows = nativeRows(33 + issues);
    const damaged = new Set(rows.slice(33).map((row) => row.id));
    const files = memoryFiles();
    const archive = pause(),
        inspect = pause();
    let paused = false;
    const page = (data) => ({ data, nextCursor: null });
    async function list(host, { archived, includedThreadIds }) {
        if (paused && host === ssh && archived) await archive.wait();
        const listing = host === ssh ? rows.slice(2) : rows.slice(0, 2);
        return page(
            archived
                ? []
                : listing.filter(({ id }) => !includedThreadIds || includedThreadIds.includes(id)),
        );
    }
    async function reply(host, method, params) {
        const { threadId } = params;
        if (method === "thread/list") return list(host, params);
        if (["thread/loaded/list", "project/list"].includes(method)) return page([]);
        if (damaged.has(threadId)) throw new Error("isolated unreadable session");
        if (method === "thread/read") {
            if (paused && host === ssh) await inspect.wait();
            return { thread: rows.find(({ id }) => id === threadId) };
        }
        if (method === "thread/turns/list")
            return page([
                {
                    id: `turn-${threadId}`,
                    status: "completed",
                    items: [{ id: "input", type: "userMessage" }],
                },
            ]);
        return files(method, params);
    }
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: ["local", ssh] }),
        async sidebar({ kind, hostId }) {
            if (kind === "context")
                return { accountId: "isolated", userId: "fixture", sections: [] };
            if (kind === "data-home") return hostId === ssh ? "/fixture/ssh" : "/fixture/local";
            if (kind === "side-chat-links") return { kind: "available", links: [] };
            if (kind === "project-registry") return { entries: [] };
            return false;
        },
        async send({ hostId, request: { id, method, params } }) {
            const message = await reply(hostId, method, params).then(
                (result) => ({ id, result }),
                (error) => ({ id, error: { message: error.message } }),
            );
            desktop.receive({ type: "mcp-response", hostId, message });
        },
    });
    const service = createBoardService(desktop, {
        signal,
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => emptyLedger(),
        settings: async () => ({
            ...defaults,
            taskState: "host",
            pageSize: 100,
            historyPerPoll: 20,
        }),
        authority() {},
        proof() {},
    });
    return {
        service,
        archive,
        inspect,
        damaged,
        start() {
            paused = true;
            service.notice(ssh, rows[2].id);
            return service.refresh();
        },
    };
}

function mount(service) {
    const board = document.createElement("main"),
        sidebar = document.createElement("aside");
    document.body.append(sidebar, board);
    const changes = createSessionChanges();
    const stop = service.subscribe(changes.nativeChanged);
    const unmount = mountEnhancerBoard(
        board,
        (path, body) =>
            path === "/api/sessions" ? service.desktopSnapshot() : service.request(path, body),
        () => {},
        { open() {}, close() {} },
        undefined,
        undefined,
        changes,
    );
    const tasks = createTaskSidebarBoard(service, { subscribe: () => () => {} });
    const unmountSidebar = mountTaskSidebar(
        {
            container: sidebar,
            setNativeSectionsHidden() {},
            watchEnhancer(accept) {
                accept(true);
                return () => {};
            },
        },
        tasks,
        () => {},
        () => () => {},
        changes,
    );
    return {
        refresh: changes.nativeChanged,
        sidebar: sidebar.shadowRoot,
        board: board.firstElementChild.shadowRoot,
        dispose() {
            unmountSidebar();
            unmount();
            stop();
            sidebar.remove();
            board.remove();
        },
    };
}

function monitor(ui, fixture) {
    const history = [];
    const expected = fixture.service
        .snapshot()
        .sessions.map(({ id }) => id)
        .sort();
    check(expected.length === 33, `initial cards ${expected.length}`);
    const ids = (root, selector, key) =>
        [...root.querySelectorAll(selector)].map((element) => element.dataset[key]).sort();
    const sample = ({ sessions, recoveringSessions }, when) =>
        history.push({
            when,
            same:
                sessions
                    .map(({ id }) => id)
                    .sort()
                    .join() === expected.join(),
            normal: sessions.length,
            count: recoveringSessions.length,
            recovery: recoveringSessions
                .map(({ threadId }) => threadId)
                .sort()
                .join(),
        });
    const original = [
        ...ui.board.querySelectorAll("article.card"),
        ...ui.sidebar.querySelectorAll("[data-task-id]"),
    ];
    check(original.length === expected.length * 2, "missing initial board or sidebar rows");
    const render = () => {
        const cards = ids(ui.board, "article.card", "id");
        const tasks = ids(ui.sidebar, "[data-task-id]", "taskId");
        history.push({
            when: "render",
            same:
                cards.join() === expected.join() &&
                tasks.join() === expected.join() &&
                original.every((row) => row.isConnected),
            normal: cards.length,
            sidebar: tasks.length,
            recovery: [...ui.board.querySelectorAll("#session-recovery li")]
                .map((li) => [...fixture.damaged].find((id) => li.textContent.includes(id)))
                .sort()
                .join(),
            count: ui.board.querySelectorAll("#session-recovery li").length,
        });
    };
    const observer = new MutationObserver(render);
    for (const root of [ui.board, ui.sidebar])
        observer.observe(root, { childList: true, subtree: true, characterData: true });
    const stop = fixture.service.subscribe((snapshot) => sample(snapshot, "subscription"));
    return {
        async inspect(when) {
            sample(await fixture.service.desktopSnapshot(), when);
            ui.refresh();
            await delay();
            render();
        },
        check() {
            const failure = history.find(
                ({ same, recovery, count }) =>
                    !same ||
                    recovery !== [...fixture.damaged].sort().join() ||
                    count !== fixture.damaged.size,
            );
            const counts = new Set(
                history.map(
                    ({ when, normal, count, sidebar }) =>
                        `${when} ${normal}/${count} sidebar=${sidebar ?? "n/a"}`,
                ),
            );
            check(!failure, `unstable session identities or counts: ${[...counts].join(" | ")}`);
            check(
                history.filter(({ when }) => when === "subscription").length >= 2,
                "missing publication",
            );
        },
        dispose() {
            observer.disconnect();
            stop();
        },
    };
}

export async function exercise(issues) {
    const lifetime = new AbortController();
    const fixture = observedBoard(issues, lifetime.signal);
    for (let pass = 0; pass < 3; pass++) await fixture.service.refresh();
    const ui = mount(fixture.service);
    await fixture.service.refresh();
    await delay();
    const track = monitor(ui, fixture);
    try {
        await track.inspect("before");
        const refresh = fixture.start();
        await fixture.archive.ready;
        await track.inspect("archive");
        fixture.archive.release();
        await fixture.inspect.ready;
        await track.inspect("inspect");
        fixture.inspect.release();
        await refresh;
        await track.inspect("after");
        track.check();
    } finally {
        fixture.archive.release();
        fixture.inspect.release();
        track.dispose();
        ui.dispose();
        lifetime.abort();
    }
}
