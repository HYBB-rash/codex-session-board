import { createDesktopConnection } from "../src/extensions/desktop/connection.ts";
import { emptyLedger } from "../src/extensions/ledger.ts";
import { createBoardService } from "../src/extensions/service.ts";
import { defaults } from "../src/extensions/settings.ts";
import { withCloudBoard } from "../src/runtime/board/authority/ports/window.ts";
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

function observedBoard(issues, signal, cold) {
    const count = cold ?? 33;
    const rows = nativeRows(count + issues);
    if (cold !== undefined)
        for (const row of rows)
            Object.assign(row, {
                updatedAt: 2,
                createdAt: 1,
                status: { type: "notLoaded" },
                source: "exec",
                path: `/fixture/${row.id}`,
                sessionId: row.id,
            });
    const damaged = new Set(rows.slice(count).map((row) => row.id));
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
    const waiting = new Set(
        cold === undefined ? [] : rows.slice(2 + defaults.historyPerPoll).map(({ id }) => id),
    );
    async function readThread(host, id) {
        if (paused && host === ssh) await inspect.wait();
        return { thread: rows.find((row) => row.id === id) };
    }
    async function reply(host, method, params) {
        const { threadId } = params;
        if (method === "thread/list") return list(host, params);
        if (["thread/loaded/list", "project/list"].includes(method)) return page([]);
        if (waiting.has(threadId)) await inspect.wait();
        if (damaged.has(threadId)) throw new Error("isolated unreadable session");
        if (method === "thread/read") return readThread(host, threadId);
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
        names: new Map(rows.map((row) => [row.name, row.id])),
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
    check(expected.length === 33 + fixture.damaged.size, `initial cards ${expected.length}`);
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
            unplaced: sessions
                .filter(({ state, canOpen, canDefer }) => state === null && canOpen && !canDefer)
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
            unplaced: [...ui.board.querySelectorAll("#unplaced-cards .card-title:enabled")]
                .map((label) => fixture.names.get(label.textContent))
                .sort()
                .join(),
            count: ui.board.querySelectorAll(".session-summary").length,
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
                ({ same, unplaced, count }) =>
                    !same || unplaced !== [...fixture.damaged].sort().join() || count !== 0,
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

export async function exerciseSubscription() {
    const changes = createSessionChanges();
    const panel = document.createElement("main");
    document.body.append(panel);
    let reads = 0;
    let refreshes = 0;
    const id = crypto.randomUUID();
    const card = { id, hostId: ssh, state: "review", accessId: "first", title: "第一条访问" };
    const initial = {
        accountScope: "fixture",
        states: { review: "待审阅" },
        sessions: [card],
        health: { connected: true },
        projectCatalog: { loaded: true, items: [] },
    };
    let current = initial;
    let hold;
    async function request(path, _body, _origin, signal) {
        if (path === "/api/refresh") refreshes++;
        if (path !== "/api/sessions") return {};
        reads++;
        if (!hold) return current;
        hold.signal = signal;
        return hold.promise;
    }
    const attach = () =>
        mountEnhancerBoard(
            panel,
            request,
            () => {},
            { open() {}, close() {} },
            undefined,
            undefined,
            changes,
        );
    const elapsed = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const title = () =>
        panel.firstElementChild.shadowRoot.querySelector(".card-title")?.textContent;
    let dispose = attach();
    try {
        await elapsed(8500);
        check(
            reads === 1 && !refreshes && title()?.includes(card.title),
            `idle board reads ${reads}, refreshes ${refreshes}`,
        );
        const pending = Promise.withResolvers();
        hold = pending;
        for (let count = 0; count < 12; count++) changes.nativeChanged();
        await delay();
        check(reads === 2, `notification burst requested ${reads - 1} snapshots`);
        const finish = changes.patch(initial.accountScope, card, { title: "第一次修改" });
        await delay();
        check(
            title()?.includes("第一次修改") && card.title === "第一条访问",
            "shared optimistic edit leaked into a publication",
        );
        hold = undefined;
        const next = { ...card, accessId: "second", title: "第二次访问" };
        current = { ...initial, sessions: [next] };
        changes.nativeChanged();
        await delay();
        check(
            pending.signal?.aborted &&
                title()?.includes(next.title) &&
                !changes.busy(initial.accountScope, next),
            "rotation retained a stale read, write lock or optimistic edit",
        );
        pending.resolve(initial);
        finish();
        await delay();
        check(
            reads === 3 && title()?.includes(next.title),
            "stale subscription overwrote the current connection",
        );
        dispose();
        dispose = attach();
        await delay();
        check(reads === 4, "remount did not take one fresh snapshot");
        panel.hidden = true;
        await delay();
        current = { ...initial, sessions: [] };
        changes.nativeChanged();
        await delay();
        check(
            reads === 5 && !title(),
            "a hidden board retained revoked content or duplicate subscriptions",
        );
        panel.hidden = false;
        await delay();
        current = initial;
        await elapsed(17000);
        check(
            reads === 7 && !refreshes && title()?.includes(card.title),
            `missed notice recovery reads ${reads}, refreshes ${refreshes}`,
        );
    } finally {
        dispose();
        panel.remove();
    }
}

export async function exerciseAccess() {
    const panel = document.createElement("main");
    document.body.append(panel);
    const changes = createSessionChanges();
    const accountScope = "owner";
    const local = {
        id: "local",
        source: "codex",
        hostId: "local",
        title: "Online",
        state: "review",
        canOpen: true,
        accessId: "local",
    };
    const remote = { ...local, id: "remote", hostId: ssh, title: "Withdrawn", accessId: "ssh-one" };
    const work = {
        ...local,
        id: "work",
        source: "cloud",
        cloudSource: "work",
        title: "Workspace",
        accessId: "work-one",
    };
    const initial = {
        accountScope,
        states: { review: "待审阅" },
        sessions: [local, remote],
        archivedSessions: [{ ...remote, id: "history", archived: true }],
        recoveringSessions: [
            {
                id: "other",
                hostId: "remote-ssh:other",
                title: "Withdrawn recovery",
                reason: "pending",
                lastState: null,
            },
        ],
        health: { connected: true },
        projectCatalog: { loaded: true, items: [] },
    };
    const gate = Promise.withResolvers();
    let held = false;
    let current = initial;
    let delayed = 0;
    const native = {
        accountScope: () => current.accountScope || undefined,
        cloudAccount: () => (current.accountScope ? { accountScope } : undefined),
        snapshot: () => current,
        async desktopSnapshot() {
            if (current.offline) throw new Error("account revoked");
            return current;
        },
    };
    const cloud = {
        generation: () => (current.accountScope ? "active" : undefined),
        owns: (id) => id === work.id,
        async snapshot(base) {
            if (held) {
                delayed++;
                await gate.promise;
            }
            return { ...base, sessions: [...base.sessions, work] };
        },
    };
    const request = withCloudBoard(
        cloud,
        native,
        async (path) =>
            path === "/api/archive-read"
                ? {
                      turns: [
                          {
                              id: "turn",
                              messages: [
                                  {
                                      id: "message",
                                      role: "agentMessage",
                                      text: "Retired transcript",
                                  },
                              ],
                          },
                      ],
                  }
                : {},
        "route",
    );
    const close = mountEnhancerBoard(
        panel,
        request,
        () => {},
        { open() {}, close() {} },
        undefined,
        undefined,
        changes,
    );
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const ids = () =>
        [...root.querySelectorAll("article.card")]
            .map((row) => row.dataset.id)
            .sort()
            .join();
    try {
        await delay();
        check(ids() === "local,remote,work", `initial merged board missing ${ids()}`);
        find("#archive-history-open").click();
        await delay();
        find('[data-archive-id="history"] button').click();
        await delay();
        check(root.textContent.includes("Retired transcript"), "archive body did not mount");
        panel.hidden = true;
        await delay();
        held = true;
        current = { ...initial, sessions: [local], archivedSessions: [] };
        changes.nativeChanged();
        await delay();
        check(delayed > 0, "cloud ledger was not held");
        check(
            ids() === "local,work" && !root.textContent.includes("Retired transcript"),
            `revoked content waited for the ledger ${ids()}`,
        );
        check(root.textContent.includes("Withdrawn recovery"), "neighbor in recovery disappeared");
        current = { ...current, recoveringSessions: [] };
        changes.nativeChanged();
        await delay();
        check(
            !root.textContent.includes("Withdrawn recovery"),
            "recovery-only host waited for the ledger",
        );
        current = { ...current, accountScope: "", offline: true, sessions: [] };
        changes.nativeChanged();
        await delay();
        check(
            !ids() && !find("dialog[open]"),
            "revoked account remained in a hidden desktop board",
        );
        gate.resolve();
        await delay();
        check(!ids(), "late cloud read restored an old account");
        current = {
            ...initial,
            sessions: [{ ...remote, accessId: "ssh-two" }],
            archivedSessions: [],
        };
        changes.nativeChanged();
        await delay();
        panel.hidden = false;
        await delay();
        check(
            ids() === "remote,work" && !root.textContent.includes("Retired transcript"),
            `new visit failed ${ids()}`,
        );
    } finally {
        gate.resolve();
        close();
        panel.remove();
    }
}

export async function exerciseHistory({ count, issues }) {
    const lifetime = new AbortController();
    const { service, damaged, inspect, names } = observedBoard(issues, lifetime.signal, count);
    const expected = [...names.values()].sort().join();
    const samples = [];
    const stop = service.subscribe((view) =>
        samples.push(
            view.sessions
                .map((row) => row.threadId)
                .sort()
                .join(),
        ),
    );
    await service.refresh();
    let ui = mount(service);
    const renders = [];
    const rendered = (root, selector) =>
        [...root.querySelectorAll(selector)]
            .map((title) => names.get(title.textContent.trim()))
            .sort()
            .join();
    const render = () => renders.push(rendered(ui.board, ".card-title:enabled"));
    const observer = new MutationObserver(render);
    await delay();
    observer.observe(ui.board, { childList: true, subtree: true, characterData: true });
    try {
        for (let pass = 0; pass <= Math.ceil((count + issues) / 20); pass++) {
            const view = service.snapshot();
            const verified = view.sessions.filter((row) => row.state === "review");
            if (!pass && count) check(verified.length > 0, "verified cards withheld");
            ui.refresh();
            await delay();
            render();
            check(
                view.sessions.length === count + issues &&
                    !view.recoveringSessions.length &&
                    !view.scanningSessions?.length,
                "accessible sessions withheld during history reads",
            );
            check(
                rendered(ui.sidebar, "[data-task-id]:enabled .task-title-text") === expected,
                "sidebar cards delayed, duplicated or disabled",
            );
            check(
                !ui.sidebar.querySelector(".session-summary,.history-scan") &&
                    !ui.board.querySelector(".session-summary,#session-scan,#session-recovery"),
                "technical progress visible",
            );
            check(
                view.sessions.every(
                    (row) =>
                        row.canOpen &&
                        (row.state === null
                            ? !row.canDefer
                            : row.state === "review" && !damaged.has(row.threadId)),
                ),
                "unknown state hidden or guessed",
            );
            inspect.release();
            if (verified.length === count && !issues) break;
            await service.reconcile(true);
        }
        const final = service.snapshot().sessions;
        check(
            final.filter((row) => row.state === "review").length === count,
            "missing final cards",
        );
        check(
            final
                .filter((row) => row.state === null)
                .map((row) => row.threadId)
                .sort()
                .join() === [...damaged].sort().join(),
            "incorrect unassigned sessions",
        );
        const published = samples[0] === "" && expected ? samples.slice(1) : samples;
        check(
            published.length && published.every((rows) => rows === expected),
            "subscription lost sessions",
        );
        check(
            renders.every((rows) => rows === expected),
            "board cards delayed, duplicated or disabled",
        );
        observer.disconnect();
        ui.dispose();
        ui = mount(service);
        await delay();
        check(
            !ui.board.querySelector("#session-scan") && !ui.sidebar.querySelector(".history-scan"),
            "remount restarted scan",
        );
    } finally {
        inspect.release();
        observer.disconnect();
        stop();
        ui.dispose();
        lifetime.abort();
    }
}
