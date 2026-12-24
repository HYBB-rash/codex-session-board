import assert from "node:assert/strict";
import { test } from "node:test";
import { getLocale, readText, setLocale } from "../../i18n/core.js";
import { diagnosticText, displayDiagnostic } from "../../i18n/diagnostics.js";
import { nativeConnectionIssue, nativeConnectionWire } from "../../i18n/wire/nativeConnection.js";
import { sideChatIssue } from "../../i18n/wire/sideChat.js";
import { createWindowWatches } from "../../runtime/board/file-watches.js";
import {
    createDesktopConnection,
    hostId,
    localHostId,
    type SidebarContext,
    type ThreadId,
} from "./connection.js";

const remoteName = "remote-ssh-discovered:fixture";
const thread = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" as ThreadId;

test("stopping the renderer retires native requests and releases its file watches", async () => {
    const lifetime = new AbortController();
    const methods: string[] = [];
    const context = delayedSidebarReply();
    const desktop = createDesktopConnection(
        {
            bootstrap: () => ({ catalogHostIds: [localHostId] }),
            async send(frame) {
                methods.push((frame as { request: { method: string } }).request.method);
            },
            sidebar: () => context.promise,
        },
        lifetime.signal,
    );
    desktop.knownHosts();
    const connection = desktop.capture(localHostId);
    const watch = desktop.taskFiles.watch(connection, "/tmp/task", "watch");
    const write = desktop.request(
        connection,
        "thread/metadata/update",
        { threadId: thread, projectId: "fixture" },
        100,
    );
    const pendingContext = desktop.context();
    lifetime.abort();
    lifetime.abort();
    context.resolve({});
    try {
        assert.deepEqual(methods, ["fs/watch", "thread/metadata/update", "fs/unwatch"]);
        for (const work of [watch, write, pendingContext]) await assert.rejects(work);
        assert.throws(() => desktop.knownHosts());
        assert.throws(() => desktop.capture(localHostId));
        assert.equal(desktop.receive({ type: "mcp-response", hostId: localHostId }), undefined);
    } finally {
        desktop.receive({
            type: "codex-app-server-connection-changed",
            hostId: localHostId,
            state: "error",
        });
        await Promise.allSettled([watch, write, pendingContext]);
    }
});

test("identical thread IDs on different hosts require matching native response hosts", async () => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    const frames: Array<{ hostId: string; request: { id: string } }> = [];
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId, remoteName] }),
        async send(frame) {
            frames.push(frame as (typeof frames)[number]);
        },
        async sidebar() {},
    });
    try {
        desktop.knownHosts();
        const remote = hostId(remoteName);
        assert.ok(remote);
        const localRead = desktop.read(desktop.capture(localHostId), thread, false);
        const remoteRead = desktop.read(desktop.capture(remote), thread, false);
        assert.equal(frames.length, 2);
        const [localFrame, remoteFrame] = frames;
        assert.ok(localFrame && remoteFrame);
        assert.notEqual(localFrame.request.id, remoteFrame.request.id);
        desktop.receive({
            type: "mcp-response",
            hostId: remote,
            message: { id: localFrame.request.id },
        });
        await assert.rejects(localRead, { message: nativeConnectionIssue.host });
        desktop.receive({
            type: "mcp-response",
            hostId: remote,
            message: { id: remoteFrame.request.id, result: { thread: { id: thread } } },
        });
        assert.equal((await remoteRead).id, thread);
    } finally {
        Reflect.set(globalThis, "window", original);
    }
});

test("a disconnected catalog host retires pending reads and prior connection epochs", async () => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    let catalog = [localHostId, remoteName];
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: catalog }),
        async send() {},
        async sidebar() {},
    });
    try {
        const remote = hostId(remoteName);
        assert.ok(remote);
        desktop.knownHosts();
        const before = desktop.capture(remote);
        const reading = desktop.read(before, thread, false);
        catalog = [localHostId];
        desktop.knownHosts();
        await assert.rejects(reading, { message: nativeConnectionIssue.changed });
        assert.throws(() => desktop.capture(remote), {
            message: nativeConnectionWire.offline(remote),
        });
        catalog = [localHostId, remoteName];
        desktop.knownHosts();
        assert.throws(() => desktop.assertCurrent(before), {
            message: nativeConnectionIssue.refresh,
        });
        assert.equal(desktop.capture(remote).hostId, remote);
    } finally {
        Reflect.set(globalThis, "window", original);
    }
});

test("discovery verifies a live local host when the window has no startup catalog", async () => {
    const calls: Array<{ hostId: string; request: { id: string; method: string } }> = [];
    const desktop = createDesktopConnection({
        bootstrap: () => ({}),
        async send(frame) {
            calls.push(frame as (typeof calls)[number]);
        },
        async sidebar() {},
    });
    const prove = (hostId: string) => {
        const call = calls.at(-1);
        assert.equal(call?.hostId, localHostId);
        assert.equal(call?.request.method, "thread/loaded/list");
        desktop.receive({
            type: "mcp-response",
            hostId,
            message: { id: call?.request.id, result: { data: [thread], nextCursor: null } },
        });
    };
    const mismatch = desktop.discoverHosts();
    assert.throws(() => desktop.capture(localHostId), {
        message: nativeConnectionWire.offline(localHostId),
    });
    prove(remoteName);
    assert.deepEqual(await mismatch, []);
    const valid = desktop.discoverHosts();
    prove(localHostId);
    assert.deepEqual(await valid, [localHostId]);
    assert.equal(desktop.capture(localHostId).hostId, localHostId);
    await desktop.discoverHosts();
    assert.equal(calls.length, 2);
});

test("discovery cannot revive an explicitly disconnected local host", async () => {
    let id: string | undefined;
    const desktop = createDesktopConnection({
        bootstrap: () => ({}),
        async send(frame) {
            id = (frame as { request: { id: string } }).request.id;
        },
        async sidebar() {},
    });
    const discovery = desktop.discoverHosts();
    desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: localHostId,
        state: "disconnected",
    });
    desktop.receive({
        type: "mcp-response",
        hostId: localHostId,
        message: { id, result: { data: [thread], nextCursor: null } },
    });
    await discovery;
    assert.throws(() => desktop.capture(localHostId), {
        message: nativeConnectionWire.offline(localHostId),
    });
});

test("a bounded native call ignores a reply received after its deadline", async () => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    let lateReply: string | undefined;
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        async send(frame) {
            lateReply = (frame as { request: { id: string } }).request.id;
        },
        async sidebar() {},
    });
    try {
        desktop.knownHosts();
        const connection = desktop.capture(localHostId);
        await assert.rejects(desktop.read(connection, thread, false, 10), {
            message: nativeConnectionWire.timeout("thread/read"),
        });
        desktop.receive({
            type: "mcp-response",
            hostId: localHostId,
            message: { id: lateReply, error: { message: "late" } },
        });
        desktop.assertCurrent(connection);
    } finally {
        Reflect.set(globalThis, "window", original);
    }
});

test("native discovery and verified thread writes use the existing connection", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    const methods: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        async send(packet) {
            const { hostId, request } = packet as {
                hostId: string;
                request: { id: string; method: string; params: { threadId?: string } };
            };
            methods.push(request.method);
            assert.equal(hostId, localHostId);
            const result =
                request.method === "thread/read"
                    ? { thread: { id: thread } }
                    : { data: [], nextCursor: null };
            desktop.receive({ type: "mcp-response", hostId, message: { id: request.id, result } });
        },
        async sidebar() {
            assert.fail("原生发现、读取与元数据更新不需要打开侧栏");
        },
    });
    desktop.knownHosts();
    const connection = desktop.capture(localHostId);
    await desktop.list(connection, false, null, 100);
    await desktop.projects(connection, null);
    await desktop.turns(connection, thread, "summary");
    assert.deepEqual(methods.splice(0), ["thread/list", "project/list", "thread/turns/list"]);
    await desktop.read(connection, thread, false);
    await desktop.writeThread(connection, "thread/metadata/update", {
        threadId: thread,
        projectId: "fixture",
    });
    assert.deepEqual(methods, ["thread/read", "thread/metadata/update"]);
});

test("SSH project write probes require the live connection to reject an absent required field", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    let catalog = [remoteName];
    const methods: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: catalog }),
        async send(packet) {
            const { hostId, request } = packet as {
                hostId: string;
                request: { id: string; method: string; params: object };
            };
            assert.deepEqual(request.params, {});
            methods.push(request.method);
            const message =
                request.method === "project/delete"
                    ? "Invalid request: unknown variant `project/delete`"
                    : "Invalid request: missing field `projectId`";
            desktop.receive({
                type: "mcp-response",
                hostId,
                message: { id: request.id, error: { code: -32600, message } },
            });
        },
        async sidebar() {},
    });
    desktop.knownHosts();
    const remote = hostId(remoteName);
    assert.ok(remote);
    const connection = desktop.capture(remote);
    assert.equal(await desktop.projectRegistry.supportsWrite(connection, "rename"), true);
    assert.equal(await desktop.projectRegistry.supportsWrite(connection, "changeDirectory"), true);
    assert.equal(await desktop.projectRegistry.supportsWrite(connection, "remove"), false);
    assert.deepEqual(methods, ["project/update", "project/delete"]);
    catalog = [];
    desktop.knownHosts();
    catalog = [remoteName];
    desktop.knownHosts();
    assert.equal(
        await desktop.projectRegistry.supportsWrite(desktop.capture(remote), "rename"),
        true,
    );
    assert.deepEqual(methods, ["project/update", "project/delete", "project/update"]);
});

test("loaded pagination sends its opaque cursor and requires UUID rows with an explicit next cursor", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    const requests: object[] = [];
    let result: unknown;
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [remoteName] }),
        async send(packet) {
            const { request, hostId: sentHost } = packet as {
                hostId: string;
                request: { id: string; method: string; params: object };
            };
            assert.equal(sentHost, remoteName);
            assert.equal(request.method, "thread/loaded/list");
            requests.push(request.params);
            desktop.receive({
                type: "mcp-response",
                hostId: sentHost,
                message: { id: request.id, result },
            });
        },
        async sidebar() {},
    });
    desktop.knownHosts();
    const remote = hostId(remoteName);
    assert.ok(remote);
    const connection = desktop.capture(remote);
    result = { data: [thread], nextCursor: "opaque" };
    assert.deepEqual(await desktop.loaded(connection, null, 100), result);
    result = { data: [], nextCursor: null };
    assert.deepEqual(await desktop.loaded(connection, "opaque", 100), result);
    assert.deepEqual(requests, [
        { cursor: null, limit: 100 },
        { cursor: "opaque", limit: 100 },
    ]);
    for (const invalid of [
        { data: [{ id: thread }], nextCursor: null },
        { data: ["not-a-uuid"], nextCursor: null },
        { data: [] },
        { data: [], nextCursor: "" },
    ]) {
        result = invalid;
        await assert.rejects(desktop.loaded(connection, null, 100), {
            message: nativeConnectionWire.page("thread/loaded/list"),
        });
    }
});

const sidebarContext: SidebarContext = {
    accountId: "account",
    userId: "user",
    sections: [],
};

function sideChatConnection(sidebar: Parameters<typeof createDesktopConnection>[0]["sidebar"]) {
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        async send() {},
        sidebar,
    });
    desktop.knownHosts();
    return { desktop, connection: desktop.capture(localHostId) };
}

function delayedSidebarReply() {
    let resolve = (_value: unknown) => {};
    const promise = new Promise<unknown>((finish) => {
        resolve = finish;
    });
    return { promise, resolve };
}

test("native side chat links send the scoped identity and validate the response", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    let result: unknown = { kind: "available", links: [] };
    const { desktop, connection } = sideChatConnection(async (command) => {
        assert.deepEqual(command, {
            kind: "side-chat-links",
            hostId: localHostId,
            accountId: sidebarContext.accountId,
            userId: sidebarContext.userId,
        });
        return result;
    });
    assert.deepEqual(await desktop.sideChatLinks(connection, sidebarContext), result);
    result = { kind: "unavailable", reason: "missing capability" };
    assert.deepEqual(await desktop.sideChatLinks(connection, sidebarContext), result);
    result = { kind: "available", links: [{ parentThreadId: thread, childThreadId: false }] };
    assert.deepEqual(await desktop.sideChatLinks(connection, sidebarContext), {
        kind: "unavailable",
        reason: sideChatIssue.invalidLinks,
    });
});

test("a native side chat link reply fails after connection replacement or its deadline", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    const pending = delayedSidebarReply();
    const { desktop, connection } = sideChatConnection(() => pending.promise);
    const old = desktop.sideChatLinks(connection, sidebarContext);
    for (const state of ["error", "connected"]) {
        desktop.receive({
            type: "codex-app-server-connection-changed",
            hostId: localHostId,
            state,
        });
    }
    pending.resolve({ kind: "available", links: [] });
    await assert.rejects(old, { message: nativeConnectionIssue.refresh });

    const late = delayedSidebarReply();
    const next = sideChatConnection(() => late.promise);
    await assert.rejects(next.desktop.sideChatLinks(next.connection, sidebarContext, 10), {
        message: sideChatIssue.linksTimeout,
    });
    late.resolve({ kind: "available", links: [] });
    next.desktop.assertCurrent(next.connection);
});

function windowCatalog(...ids: string[]) {
    return ids.map((hostId) => ({ hostId, client: thread }));
}

test("window RPC discovers only live hosts and retires reads across reconnection", async () => {
    let catalog = [localHostId];
    const pending = delayedSidebarReply();
    const desktop = createDesktopConnection({
        bootstrap: assert.fail,
        send: () => assert.fail(),
        sidebar: () => assert.fail(),
        windowRpc: () => async (request) => {
            if (!request) return windowCatalog(...catalog);
            assert.equal(request.hostId, localHostId);
            assert.equal(request.method, "thread/read");
            return pending.promise;
        },
    });
    assert.deepEqual(desktop.knownHosts(), []);
    assert.deepEqual(await desktop.discoverHosts(), catalog);
    const before = desktop.capture(localHostId);
    const read = desktop.read(before, thread, false);
    catalog = [];
    await desktop.discoverHosts();
    await assert.rejects(read, { message: nativeConnectionIssue.changed });
    assert.throws(() => desktop.capture(localHostId), {
        message: nativeConnectionWire.offline(localHostId),
    });
    catalog = [localHostId];
    await desktop.discoverHosts();
    pending.resolve({ thread: { id: thread } });
    assert.throws(() => desktop.assertCurrent(before), { message: nativeConnectionIssue.refresh });
    assert.equal((await desktop.read(desktop.capture(localHostId), thread, false)).id, thread);
});

test("a rejected native RPC is never retried through the old desktop channel", async () => {
    const desktop = createDesktopConnection({
        bootstrap: assert.fail,
        send: () => assert.fail(),
        sidebar: () => assert.fail(),
        windowRpc: () => async (request) => {
            if (!request) return windowCatalog(localHostId);
            throw new Error("native reply lost");
        },
    });
    await desktop.discoverHosts();
    await assert.rejects(
        desktop.writeThread(desktop.capture(localHostId), "thread/metadata/update", {
            threadId: thread,
            projectId: "fixture",
        }),
        /native reply lost/,
    );
});

test("a cancelled unload restores only the same document's current watches", {
    timeout: 2000,
}, async () => {
    const restored = delayedSidebarReply();
    const lifetime = new AbortController();
    const calls: string[] = [];
    const desktop = createDesktopConnection(
        {
            bootstrap: () => ({ catalogHostIds: [localHostId] }),
            async send(frame) {
                const { hostId, request } = frame as {
                    hostId: string;
                    request: { id: string; method: string; params: { watchId: string } };
                };
                calls.push(`${request.method} ${request.params.watchId}`);
                if (calls.length === 3) restored.resolve(true);
                desktop.receive({ type: "mcp-response", hostId, message: { id: request.id } });
            },
            sidebar: () => assert.fail(),
        },
        lifetime.signal,
    );
    await desktop.discoverHosts();
    const connection = desktop.capture(localHostId);
    await desktop.taskFiles.watch(connection, "/tmp/task", "one");
    desktop.suspendWatches();
    desktop.suspendWatches();
    await desktop.discoverHosts();
    await desktop.discoverHosts();
    await restored.promise;
    desktop.assertCurrent(connection);
    lifetime.abort();
    assert.deepEqual(calls, ["fs/watch one", "fs/unwatch one", "fs/watch one", "fs/unwatch one"]);
});

test("a late unwatch cannot remove the replacement connection's subscription", async () => {
    const lifetime = new AbortController();
    const calls: string[] = [];
    const desktop = createDesktopConnection(
        {
            bootstrap: assert.fail,
            send: () => assert.fail(),
            sidebar: () => assert.fail(),
            windowRpc: () => async (request) => {
                if (!request) return windowCatalog(localHostId);
                calls.push(request.method);
                return {};
            },
        },
        lifetime.signal,
    );
    await desktop.discoverHosts();
    const old = desktop.capture(localHostId);
    await desktop.taskFiles.watch(old, "/tmp/task", "same");
    desktop.suspendWatches();
    desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: localHostId,
        state: "disconnected",
    });
    await desktop.discoverHosts();
    await desktop.taskFiles.watch(desktop.capture(localHostId), "/tmp/task", "same");
    assert.throws(() => desktop.taskFiles.unwatch(old, "same"), {
        message: nativeConnectionIssue.refresh,
    });
    lifetime.abort();
    assert.deepEqual(calls, ["fs/watch", "fs/unwatch", "fs/watch", "fs/unwatch"]);
});

test("a new document cleans up a lost native unwatch before subscribing", async () => {
    const owner = createWindowWatches();
    const prior = crypto.randomUUID();
    const current = crypto.randomUUID();
    const native = new Set<string>();
    function attach(dropUnwatch: boolean) {
        const lifetime = new AbortController();
        const desktop = createDesktopConnection(
            {
                bootstrap: assert.fail,
                send: () => assert.fail(),
                sidebar: () => assert.fail(),
                recordWatch: async (...args) => owner(...args),
                windowRpc: () => async (request) => {
                    if (!request) return windowCatalog(localHostId);
                    const { watchId } = request.params as { watchId: string };
                    if (request.method === "fs/watch") native.add(watchId);
                    else if (dropUnwatch) throw new Error("old renderer is gone");
                    else native.delete(watchId);
                    return {};
                },
            },
            lifetime.signal,
        );
        return {
            async start(id: string) {
                await desktop.discoverHosts();
                await desktop.taskFiles.watch(desktop.capture(localHostId), "/tmp/task", id);
            },
            stop: () => lifetime.abort(),
        };
    }
    const old = attach(true);
    await old.start(prior);
    old.stop();
    assert.deepEqual([...native], [prior]);
    const next = attach(false);
    await next.start(current);
    assert.deepEqual([...native], [current]);
    next.stop();
    assert.deepEqual([...native], []);
});

test("a window catalog started before disconnection cannot revive the old host", async () => {
    const pending = delayedSidebarReply();
    const desktop = createDesktopConnection({
        bootstrap: assert.fail,
        send: () => assert.fail(),
        sidebar: () => assert.fail(),
        windowRpc: () => async () => pending.promise,
    });
    const read = desktop.discoverHosts();
    desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: localHostId,
        state: "disconnected",
    });
    pending.resolve(windowCatalog(localHostId, remoteName));
    await read;
    assert.equal(desktop.connected(localHostId), false);
    const remote = hostId(remoteName);
    assert.ok(remote);
    assert.equal(desktop.connected(remote), true);
});

test("an older window discovery cannot revoke a newer connection", async () => {
    const pending = delayedSidebarReply();
    let first = true;
    const desktop = createDesktopConnection({
        bootstrap: assert.fail,
        send: () => assert.fail(),
        sidebar: () => assert.fail(),
        windowRpc: () => async () => (first ? pending.promise : windowCatalog(localHostId)),
    });
    const old = desktop.discoverHosts();
    first = false;
    await desktop.discoverHosts();
    const current = desktop.capture(localHostId);
    pending.resolve([]);
    await old;
    desktop.assertCurrent(current);
});

test("a native reply queued before reconnection cannot complete an old read", async () => {
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        sidebar: () => assert.fail(),
        async send(frame) {
            const {
                request: { id },
            } = frame as { request: { id: string } };
            desktop.receive({
                type: "mcp-response",
                hostId: localHostId,
                message: { id, result: { thread: { id: thread } } },
            });
            for (const state of ["disconnected", "connected"])
                desktop.receive({
                    type: "codex-app-server-connection-changed",
                    hostId: localHostId,
                    state,
                });
        },
    });
    desktop.knownHosts();
    await assert.rejects(desktop.read(desktop.capture(localHostId), thread, false), {
        message: nativeConnectionIssue.refresh,
    });
});

test("replacing a native client under one host ID invalidates the previous edit epoch", async () => {
    let client = crypto.randomUUID();
    const calls: unknown[] = [];
    const desktop = createDesktopConnection({
        bootstrap: assert.fail,
        send: () => assert.fail(),
        sidebar: () => assert.fail(),
        windowRpc: () => async (request) => {
            if (!request) return [{ hostId: localHostId, client }];
            calls.push(request.client);
            return {};
        },
    });
    await desktop.discoverHosts();
    const before = desktop.capture(localHostId);
    await desktop.discoverHosts();
    desktop.assertCurrent(before);
    client = crypto.randomUUID();
    await desktop.discoverHosts();
    await assert.rejects(
        desktop.writeThread(before, "thread/metadata/update", {
            threadId: thread,
            projectId: "fixture",
        }),
        { message: nativeConnectionIssue.refresh },
    );
    await desktop.writeThread(desktop.capture(localHostId), "thread/metadata/update", {
        threadId: thread,
        projectId: "fixture",
    });
    assert.deepEqual(calls, [client]);
});

test("renderer shutdown clears a stalled window catalog deadline", async (context) => {
    const lifetime = new AbortController();
    const native = delayedSidebarReply();
    const desktop = createDesktopConnection(
        {
            bootstrap: assert.fail,
            send: () => assert.fail(),
            sidebar: () => assert.fail(),
            windowRpc: () => async () => native.promise,
        },
        lifetime.signal,
    );
    const clear = context.mock.method(globalThis, "clearTimeout");
    const scan = desktop.discoverHosts();
    lifetime.abort();
    const clearedAtExit = clear.mock.callCount();
    await assert.rejects(scan);
    assert.equal(clearedAtExit, 1);
    native.resolve([]);
});

test("a document clears the pending side chat timer during shutdown", async (context) => {
    const lifetime = new AbortController();
    const pending = delayedSidebarReply();
    const desktop = createDesktopConnection(
        {
            bootstrap: () => ({ catalogHostIds: [localHostId] }),
            send: () => assert.fail(),
            sidebar: () => pending.promise,
        },
        lifetime.signal,
    );
    desktop.knownHosts();
    const clear = context.mock.method(globalThis, "clearTimeout");
    const scan = desktop.sideChatLinks(desktop.capture(localHostId), sidebarContext, 3000);
    lifetime.abort();
    const clearedAtExit = clear.mock.callCount();
    await assert.rejects(scan);
    pending.resolve({ kind: "available", links: [] });
    assert.equal(clearedAtExit, 1);
});

test("desktop diagnostics keep host identifiers and external messages unchanged", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const host = "remote-ssh:用户 (a) {host}";
    const raw = nativeConnectionWire.offline(host);
    const detail = diagnosticText(new Error(raw));
    setLocale("en-US");
    assert.equal(readText(detail), `Codex disconnected from host ${host}.`);
    assert.equal(
        displayDiagnostic(nativeConnectionWire.timeout("thread/read")),
        "Codex request timed out (thread/read).",
    );
    assert.equal(
        displayDiagnostic(nativeConnectionWire.page("project/list")),
        "Invalid page response from Codex (project/list).",
    );
    for (const message of [
        "Codex thread/unknown 请求超时",
        "Codex thread/read 分页回执无效",
        "Codex 连接已断开 (external process)",
        "project not found: 项目名称",
    ])
        assert.equal(displayDiagnostic(message), message);
    setLocale("zh-CN");
    assert.equal(readText(detail), raw);
    assert.equal(
        displayDiagnostic(nativeConnectionWire.timeout("thread/read")),
        "Codex thread/read 请求超时",
    );
});
