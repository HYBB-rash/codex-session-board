import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { getEventListeners, once } from "node:events";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import extension from "../../extensions/extension.js";
import { createSidebarRegistry } from "../../runtime/registry.js";
import { connect } from "./attach.js";
import { initialMountMs, mountDeadline, readMountedSidebar } from "./board.js";
import { codexPage, parseLaunch, parsePort, targets } from "./launch.js";
import { boardTrace, observeChild } from "./trace.js";

const load = createRequire(__filename);
const port = 59578;
const unsupportedPid = Number.MAX_SAFE_INTEGER;
const appPage = {
    type: "page",
    id: "page-1",
    url: "app://-/index.html#/settings",
    webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/page-1`,
};

test("Windows can finish a cold workspace load without extending a lost mount", () => {
    const started = 1000;
    const cold = mountDeadline("win32", started);
    for (const elapsed of [0, 30_000, 58_000, 66_000]) {
        assert.ok(!cold(started + elapsed, false));
        assert.ok(elapsed < initialMountMs("win32"));
    }
    assert.ok(cold(started + 90_000, false));
    const warm = mountDeadline("win32", started);
    assert.ok(!warm(started + 12_000, true));
    assert.ok(!warm(started + 41_999, false));
    assert.ok(warm(started + 42_000, false));
    for (const platform of ["darwin", "linux"] as const) {
        assert.ok(mountDeadline(platform, started)(started + 30_000, false));
        assert.equal(initialMountMs(platform), 30_000);
    }
});

test("the debugging port must be a loopback-safe TCP port", () => {
    assert.equal(parsePort("59578\n/devtools/browser/abc"), 59578);
    assert.equal(parsePort("0\n"), null);
    assert.equal(parsePort("65536\n"), null);
    assert.equal(parsePort("not-a-port\n"), null);
    assert.equal(parsePort(""), null);
});

test("only the Codex app page is accepted as a debugging target", () => {
    const page = {
        type: "page",
        id: "page-1",
        url: "app://-/index.html#/settings",
        webSocketDebuggerUrl: "ws://127.0.0.1:59578/devtools/page/page-1",
    };
    assert.deepEqual(codexPage(page), {
        id: "page-1",
        url: "app://-/index.html#/settings",
        webSocketDebuggerUrl: "ws://127.0.0.1:59578/devtools/page/page-1",
    });
    assert.equal(codexPage({ ...page, type: "worker" }), null);
    assert.equal(codexPage({ ...page, url: "app://-/index.html-old" }), null);
    assert.equal(codexPage({ ...page, url: "https://example.com" }), null);
    assert.equal(codexPage({ ...page, webSocketDebuggerUrl: undefined }), null);
    assert.equal(codexPage(null), null);
});

test("the launch receipt requires every recorded identity", () => {
    const launch = {
        appDir: "/Applications/ChatGPT.app",
        binary: "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
        pid: 42,
        dataDir: "/Users/example/Library/Application Support/Codex",
        startedAt: "2026-11-26T00:00:00.000Z",
    };
    assert.deepEqual(parseLaunch(JSON.stringify(launch)), launch);
    assert.deepEqual(parseLaunch(JSON.stringify({ ...launch, created: "10" })), {
        ...launch,
        created: "10",
    });
    assert.equal(parseLaunch(JSON.stringify({ ...launch, created: 10 })), null);
    assert.equal(parseLaunch(JSON.stringify({ ...launch, pid: "42" })), null);
    assert.equal(parseLaunch(JSON.stringify({ ...launch, pid: 0 })), null);
    assert.equal(parseLaunch(""), null);
});

function mockPlatform(context: TestContext, value: NodeJS.Platform) {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    assert.ok(platform);
    Object.defineProperty(process, "platform", { ...platform, value });
    context.after(() => Object.defineProperty(process, "platform", platform));
}

function officialFixture(context: TestContext) {
    if (process.platform === "linux") mockPlatform(context, "darwin");
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "enhancer-official-")));
    context.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const output = path.join(root, "dist");
    fs.cpSync(path.resolve(__dirname, "../.."), output, { recursive: true });
    const official = path.join(output, "installer", "official");
    const launch = load(path.join(official, "launch.js")) as typeof import("./launch.js");
    const attach = load(path.join(official, "attach.js")) as typeof import("./attach.js");
    const board = load(path.join(official, "board.js")) as typeof import("./board.js");
    const appDir = path.join(root, "Stock.app");
    const dataDir = path.join(root, "profile");
    const binary = path.join(appDir, "Contents", "MacOS", "Stock");
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    fs.writeFileSync(binary, "");
    fs.mkdirSync(dataDir);
    const directory = path.join(root, "state", "window-v2", "official");
    const receipt = path.join(directory, "launch.json");
    const host = load(path.join(official, "mac-host.js")) as typeof import("./mac-host.js");
    const system = load(path.join(official, "mac-process.js")) as typeof import("./mac-process.js");
    const identity = { appDir, binary, dataDir, build: "fixture" };
    context.mock.method(host, "locateMac", () => identity);
    context.mock.method(host, "macDataDir", () => dataDir);
    context.mock.method(
        host,
        "ownsMacLaunch",
        (current: { created: string }) => current.created === "birth",
    );
    const owner = context.mock.method(system, "macSocketOwner", () => true);
    const stored = {
        ...identity,
        pid: process.pid,
        created: "birth",
        startedAt: new Date(Date.now() - 3000).toISOString(),
    };
    function writeReceipt(pid: number, created = stored.created) {
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(receipt, JSON.stringify({ ...stored, pid, created }));
    }
    return { ...launch, ...attach, ...board, directory, receipt, stored, writeReceipt, owner };
}

function eventsFor(directory: string) {
    const file = path.resolve(directory, "../../../logs/official-board.log");
    return fs
        .readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
}
function terminal(directory: string, reason: string) {
    const rows = eventsFor(directory);
    const first = rows.filter((r) => r.event === "controller-stopping");
    assert.equal(first.length, 1);
    assert.equal(first[0].reason, reason);
    assert.equal(rows.at(-1).event, "board-stopped");
    assert.equal(rows.at(-1).reason, reason);
    assert.equal(rows.at(-1).run, first[0].run);
    return first[0];
}

function fakeEndpoint(context: TestContext) {
    let targets: unknown[] = [];
    const fetch = context.mock.method(globalThis, "fetch", async (url: URL | Request | string) => {
        assert.equal(String(url), `http://127.0.0.1:${port}/json/list`);
        return Response.json(targets);
    });
    return { fetch, setTargets: (value: unknown[]) => (targets = value) };
}

interface SocketCall {
    id: number;
    method: string;
    params?: { name?: string; expression?: string };
}

function fakeSocket(context: TestContext, autoOpen = true) {
    const addresses: string[] = [];
    const calls: SocketCall[] = [];
    const closed: string[] = [];
    const sockets = new Map<string, EventTarget>();
    const byAddress = new Map<string, SocketCall[]>();
    let current: EventTarget | undefined;
    function testSocket(endpoint: URL) {
        const socket = new EventTarget();
        current = socket;
        addresses.push(endpoint.href);
        sockets.set(endpoint.href, socket);
        const commands = byAddress.get(endpoint.href) ?? [];
        byAddress.set(endpoint.href, commands);
        if (autoOpen)
            queueMicrotask(() => {
                socket.dispatchEvent(new Event("open"));
                channel("undici:websocket:open").publish({
                    websocket: socket,
                    address: { address: "127.0.0.1", family: "IPv4", port: 35185 },
                });
            });
        return Object.assign(socket, {
            send(body: string) {
                const request = JSON.parse(body) as SocketCall;
                calls.push(request);
                commands.push(request);
                const expression = request.params?.expression;
                const account = { accountId: "fixture", userId: "user", sections: [] };
                const value = expression?.includes("enhancerDesktopWorld.sampleDesktopContext()")
                    ? { stage: "ready", value: account }
                    : expression?.includes('desktopWorld({"kind":"context"})')
                      ? account
                      : true;
                const frame = { id: "main", loaderId: "doc", url: appPage.url };
                const targetInfo = {
                    targetId: endpoint.pathname.split("/").at(-1),
                    type: "page",
                    url: appPage.url,
                };
                if (request.method === "Runtime.enable")
                    socket.dispatchEvent(
                        new MessageEvent("message", {
                            data: JSON.stringify({
                                method: "Runtime.executionContextCreated",
                                params: {
                                    context: {
                                        id: 42,
                                        uniqueId: "generation",
                                        auxData: { isDefault: true, frameId: frame.id },
                                    },
                                },
                            }),
                        }),
                    );
                const result = {
                    id: request.id,
                    result: { result: { value }, frameTree: { frame }, targetInfo },
                };
                queueMicrotask(() =>
                    socket.dispatchEvent(
                        new MessageEvent("message", { data: JSON.stringify(result) }),
                    ),
                );
            },
            close() {
                closed.push(endpoint.href);
                socket.dispatchEvent(new Event("close"));
            },
        });
    }
    const before = globalThis.WebSocket;
    globalThis.WebSocket = testSocket as unknown as typeof WebSocket;
    context.after(() => {
        globalThis.WebSocket = before;
    });
    return {
        addresses,
        calls,
        closed,
        commands: (address: string) => byAddress.get(address) ?? [],
        emit: (event: Event, address?: string) =>
            (address === undefined ? current : sockets.get(address))?.dispatchEvent(event),
        listeners: (type: string) => (current ? getEventListeners(current, type).length : 0),
    };
}

test("a late socket event cannot replace the first handshake result", async (context) => {
    const socket = fakeSocket(context, false);
    context.mock.timers.enable({ apis: ["setTimeout"] });
    for (const first of ["timeout", "error", "open"]) {
        const result = connect(appPage.webSocketDebuggerUrl, 50);
        if (first !== "timeout") socket.emit(new Event(first));
        context.mock.timers.tick(50);
        socket.emit(new Event("open"));
        socket.emit(new Event("error"));
        if (first === "open") {
            const connection = await result;
            assert.ok((await connection.call("Runtime.enable")).result);
            connection.close();
        } else {
            await assert.rejects(result, { reason: first === "timeout" ? "timeout" : "handshake" });
        }
    }
    assert.deepEqual(socket.closed, Array(3).fill(appPage.webSocketDebuggerUrl));
});

test("handshake cleanup releases listeners and closes only undelivered sockets", async (context) => {
    const socket = fakeSocket(context, false);
    context.mock.timers.enable({ apis: ["setTimeout"] });
    for (const first of ["timeout", "error", "open"]) {
        const before = socket.closed.length;
        const result = connect(appPage.webSocketDebuggerUrl, 50);
        if (first === "timeout") context.mock.timers.tick(50);
        else socket.emit(new Event(first));
        if (first === "open") {
            const connection = await result;
            assert.equal(socket.closed.length, before);
            assert.equal(socket.listeners("error"), 0);
            assert.equal(socket.listeners("open"), 0);
            connection.close();
        } else {
            await assert.rejects(result, {
                reason: first === "timeout" ? "timeout" : "handshake",
            });
            assert.equal(socket.listeners("open"), 0);
            assert.equal(socket.listeners("error"), 0);
            socket.emit(new Event("open"));
            socket.emit(new Event("error"));
            assert.equal(socket.listeners("message"), 0);
        }
        assert.equal(socket.closed.length, before + 1);
    }
});

function registeredBoardItems() {
    const registry = createSidebarRegistry();
    extension.setup({
        log() {},
        ui: { registerSidebarItem: registry.register.bind(null, extension.id) },
    });
    const items = registry.list().map(({ extensionId: _owner, ...item }) => item);
    assert.deepEqual(
        items.map(({ id, icon, route }) => ({ id, icon, route })),
        [{ id: "session-board", icon: "layout-dashboard", route: "/session-board" }],
    );
    const [board] = items;
    assert.ok(board?.title && board.page.body);
    assert.equal(board.title, board.page.title);
    return items;
}

test("the official sidebar returns the entry registered by the ordinary extension", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    fakeEndpoint(context).setTargets([appPage]);
    const socket = fakeSocket(context);
    const signals = context.mock.method(process, "once");
    const service = app.serveOfficialBoard();
    try {
        await context.waitFor(() =>
            assert.ok(fs.existsSync(path.join(app.directory, "board.json"))),
        );
        const name = socket.calls.find(({ method }) => method === "Runtime.addBinding")?.params
            ?.name;
        assert.ok(name);
        const payload = JSON.stringify({
            id: 1,
            method: "invoke",
            channel: "codex-enhancer:ui-items",
            args: [],
        });
        const data = JSON.stringify({
            method: "Runtime.bindingCalled",
            params: { name, payload, executionContextId: 42 },
        });
        socket.emit(new MessageEvent("message", { data }));
        const reply = await context.waitFor(() => {
            const value = socket.calls.find(({ params }) =>
                params?.expression?.includes("&& window.__officialBridgeReply?.(1, true, "),
            )?.params?.expression;
            assert.ok(value);
            return value;
        });
        const items = registeredBoardItems();
        const deliver = context.mock.fn();
        const send = () => {};
        const page = {
            [name]: send,
            __officialBridgeSend: () => {},
            __officialBridgeReply: deliver,
        };
        runInNewContext(reply, { window: page });
        assert.equal(deliver.mock.callCount(), 0);
        page.__officialBridgeSend = send;
        runInNewContext(reply, { window: page });
        assert.deepEqual(JSON.parse(JSON.stringify(deliver.mock.calls[0]?.arguments)), [
            1,
            true,
            { items, autoOpen: false },
        ]);
    } finally {
        for (const {
            arguments: [signal, stop],
        } of signals.mock.calls) {
            if (signal !== "SIGTERM" && signal !== "SIGINT") continue;
            process.removeListener(signal, stop);
            stop();
        }
        await service;
        terminal(app.directory, "signal");
        assert.ok(
            socket.calls.some(({ params }) =>
                params?.expression?.endsWith("&& window.__officialBridgeStop?.()"),
            ),
        );
    }
});

test("the official board attaches new windows and retires only the closing window", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    const first = appPage.webSocketDebuggerUrl;
    const second = `ws://127.0.0.1:${port}/devtools/page/page-2`;
    const nextPage = { ...appPage, id: "page-2", webSocketDebuggerUrl: second };
    const { setTargets } = fakeEndpoint(context);
    setTargets([appPage]);
    const socket = fakeSocket(context);
    const signals = context.mock.method(process, "once");
    const service = app.serveOfficialBoard();
    const receipt = path.join(app.directory, "board.json");
    const bindings = (address: string) =>
        socket.commands(address).filter(({ method }) => method === "Runtime.addBinding");
    const wait = { timeout: 5500, interval: 50 };
    try {
        await context.waitFor(() => assert.ok(fs.existsSync(receipt)), wait);
        setTargets([nextPage, appPage]);
        await context.waitFor(() => assert.equal(bindings(second).length, 1), wait);
        const secondName = bindings(second)[0]?.params?.name;
        assert.ok(secondName);
        assert.notEqual(secondName, bindings(first)[0]?.params?.name);
        assert.deepEqual(socket.addresses, [first, second]);
        assert.deepEqual(socket.closed, []);

        setTargets([nextPage]);
        await context.waitFor(() => assert.deepEqual(socket.closed, [first]), wait);
        assert.ok(fs.existsSync(receipt));
        assert.equal(bindings(second).length, 1);

        socket.emit(
            new MessageEvent("message", {
                data: JSON.stringify({ method: "Page.loadEventFired" }),
            }),
            second,
        );
        await context.waitFor(() => assert.equal(bindings(second).length, 2), wait);
        assert.notEqual(bindings(second)[1]?.params?.name, secondName);
        assert.deepEqual(socket.addresses, [first, second, second]);
        assert.ok(fs.existsSync(receipt));
    } finally {
        for (const {
            arguments: [signal, stop],
        } of signals.mock.calls) {
            if (signal !== "SIGTERM" && signal !== "SIGINT") continue;
            process.removeListener(signal, stop);
            stop();
        }
        await service;
    }
    assert.equal(fs.existsSync(receipt), false);
    assert.deepEqual(socket.closed, [first, second, second]);
    const events = eventsFor(app.directory);
    const attempts = events.filter((row) => row.event === "page-attempt");
    assert.equal(attempts.length, 3);
    assert.equal(attempts[1].page, attempts[2].page);
    assert.notEqual(attempts[0].page, attempts[1].page);
    assert.deepEqual(
        events.filter((row) => row.event === "page-ended").map((row) => row.reason),
        ["target-absent", "Page.loadEventFired", "controller-stopping"],
    );
    for (const name of ["document-bound", "peer-verified", "board-injected", "page-retired"]) {
        assert.deepEqual(
            events.filter((row) => row.event === name).map((row) => row.attempt),
            [1, 2, 3],
        );
    }
    terminal(app.directory, "signal");
});

test("status and attach keep each unavailable endpoint distinct", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    const { fetch } = fakeEndpoint(context);
    assert.deepEqual(await app.officialStatus(), {
        launch: null,
        running: false,
        port: null,
        target: false,
    });
    await assert.rejects(app.attachOfficial, { message: "官方 Codex 尚未通过看板启动器启动" });

    app.writeReceipt(unsupportedPid);
    assert.equal((await app.officialStatus()).running, false);
    await assert.rejects(app.attachOfficial, { message: "官方 Codex 进程已退出" });

    app.writeReceipt(process.pid);
    assert.equal((await app.officialStatus()).port, null);
    await assert.rejects(app.attachOfficial, { message: "官方 Codex 没有可用的调试端口" });
    assert.equal(fetch.mock.callCount(), 0);

    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    assert.deepEqual(await app.officialStatus(), {
        launch: app.stored,
        running: true,
        port,
        target: false,
    });
    await assert.rejects(app.attachOfficial, { message: "官方 Codex 窗口尚未准备好" });
    assert.equal(fetch.mock.callCount(), 2);
});

test("launch reuses the ready profile and attach requires its exact loopback socket", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    const { fetch, setTargets } = fakeEndpoint(context);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    setTargets([
        { ...appPage, type: "worker" },
        { ...appPage, webSocketDebuggerUrl: "ws://localhost/" },
        { ...appPage, webSocketDebuggerUrl: "ws://127.0.0.1:6957/" },
        { ...appPage, webSocketDebuggerUrl: `ws://user@127.0.0.1:${port}/` },
    ]);

    assert.equal((await app.officialStatus()).target, false);
    await assert.rejects(app.attachOfficial, { message: "官方 Codex 窗口尚未准备好" });
    await assert.rejects(app.connect("ws://localhost/"), {
        message: "Codex 调试入口不是本机回环地址",
    });
    assert.equal(fetch.mock.callCount(), 2);

    const { addresses, calls } = fakeSocket(context);
    setTargets([appPage]);
    assert.deepEqual(await app.launchOfficial({}), app.stored);
    const attached = await app.attachOfficial();
    assert.equal(attached.port, port);
    assert.equal(attached.page.id, appPage.id);
    assert.deepEqual(addresses, [appPage.webSocketDebuggerUrl]);
    try {
        assert.equal(await app.evaluate(attached.connection, "true"), true);
    } finally {
        attached.connection.close();
    }
    assert.deepEqual(calls.at(-1)?.params, {
        expression: "true",
        awaitPromise: true,
        returnByValue: true,
        uniqueContextId: "generation",
    });
});

test("a listener swap after discovery closes the connection before the first command", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    fakeEndpoint(context).setTargets([appPage]);
    const socket = fakeSocket(context);
    app.owner.mock.mockImplementation(
        (_pid: number, _port: number, connected: boolean) => !connected,
    );
    await assert.rejects(app.attachOfficial(), { reason: "ownership" });
    assert.deepEqual(socket.closed, [appPage.webSocketDebuggerUrl]);
    assert.deepEqual(socket.calls, []);
});

test("a stale controller receipt cannot cause an official process to be terminated", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    const { directory } = app;
    app.writeReceipt(unsupportedPid);
    const board = path.join(directory, "board.json");
    fs.writeFileSync(board, '{"pid":1}');
    assert.equal(await app.stopOfficialBoard(), false);
    const service = { pid: unsupportedPid, appPid: process.pid, port, startedAt: "fixture" };
    fs.writeFileSync(board, JSON.stringify(service));
    assert.deepEqual(await app.boardStatus(), { service, running: false, injected: false });
    assert.equal(await app.stopOfficialBoard(), false);
    assert.equal(fs.existsSync(board), true);
    assert.equal(fs.existsSync(app.receipt), true);
    assert.equal(await app.stopOfficial(), false);
    assert.equal(fs.existsSync(app.receipt), true);
});

test("an expected PID and a later receipt must refer to the very same launch", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    const { fetch, setTargets } = fakeEndpoint(context);
    const { addresses } = fakeSocket(context);
    setTargets([appPage]);
    await assert.rejects(app.attachOfficial(process.pid + 1), { issue: "hostChanged" });
    assert.equal(fetch.mock.callCount(), 0);
    await assert.rejects(
        app.attachOfficial(process.pid, appPage.id, undefined, {
            ...app.stored,
            created: "another",
        }),
        /已更换/,
    );
    assert.deepEqual(addresses, []);
});

test("a running legacy window cannot be adopted or force-closed by the new service", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    app.writeReceipt(process.pid);
    const board = path.join(app.directory, "board.json");
    const receipt = JSON.stringify({
        pid: process.pid,
        appPid: process.pid,
        port,
        startedAt: "fixture",
    });
    fs.writeFileSync(board, receipt);
    await assert.rejects(app.startOfficialBoard(process.pid), /退出旧版/);
    assert.equal(fs.readFileSync(board, "utf8"), receipt);
});

test("the controller accepts only its own stop request and never signals a receipt PID", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    fakeEndpoint(context).setTargets([appPage]);
    const socket = fakeSocket(context);
    const kill = context.mock.method(process, "kill", (pid: number, signal?: string | number) => {
        assert.equal(signal, 0);
        return pid === process.pid;
    });
    const service = app.serveOfficialBoard();
    const board = path.join(app.directory, "board.json");
    await context.waitFor(() => assert.ok(fs.existsSync(board)));
    const receipt = JSON.parse(fs.readFileSync(board, "utf8"));
    fs.writeFileSync(
        path.join(app.directory, "stop-request.json"),
        JSON.stringify({ ...receipt, instance: "other" }),
    );
    await new Promise((resolve) => setTimeout(resolve, 1250));
    assert.ok(fs.existsSync(board));
    assert.equal(await app.stopOfficialBoard(), true);
    await service;
    terminal(app.directory, "stop-request");
    assert.ok(kill.mock.calls.every(({ arguments: args }) => args[1] === 0));
    assert.deepEqual(socket.closed, [appPage.webSocketDebuggerUrl]);
    assert.ok(!fs.existsSync(board) && fs.existsSync(app.receipt));
});

test("a ready page or a product-mode marker cannot stand in for the mounted sidebar", async () => {
    const host = { sidebarMounted: () => false };
    const binding = () => {};
    const window = {
        bridge: binding,
        __officialBridgeSend: binding,
        __officialBridgeInstalled: true,
        __officialBridgeHost: host,
        __codexEnhancerHost: host,
    };
    const document = { readyState: "complete", querySelector: () => ({ isConnected: true }) };
    const read = () =>
        readMountedSidebar(
            {
                call: async (method, params) => {
                    assert.equal(method, "Runtime.evaluate");
                    const { expression } = params as { expression: string };
                    return {
                        result: {
                            result: { value: runInNewContext(expression, { window, document }) },
                        },
                    };
                },
                onEvent: () => () => {},
                close: () => {},
            },
            "bridge",
        );
    assert.equal(await read(), false);
    host.sidebarMounted = () => true;
    assert.equal(await read(), true);
    window.__officialBridgeSend = () => {};
    assert.equal(await read(), false);
});

test("an unscoped check cannot choose a window by its position in discovery", {
    skip: process.platform === "win32",
}, async (t) => {
    const app = officialFixture(t);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    const second = {
        ...appPage,
        id: "other",
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/other`,
    };
    fakeEndpoint(t).setTargets([appPage, second]);
    const socket = fakeSocket(t);
    await assert.rejects(app.attachOfficial(), /多个官方窗口/);
    assert.deepEqual(socket.addresses, []);
    const attached = await app.attachOfficial(process.pid, second.id);
    assert.deepEqual(socket.addresses, [second.webSocketDebuggerUrl]);
    attached.connection.close();
});

test("the rejected port sample keeps its cause without a second ownership probe", (t) => {
    const app = officialFixture(t);
    const file = path.join(app.stored.dataDir, "DevToolsActivePort");
    assert.equal(app.inspectPort(app.stored).fault?.reason, "port-missing");
    fs.writeFileSync(file, "malformed");
    const later = new Date(Date.now() + 10000).toISOString();
    assert.equal(app.inspectPort({ ...app.stored, startedAt: later }).fault?.reason, "port-stale");
    assert.equal(app.inspectPort(app.stored).fault?.reason, "port-invalid");
    fs.writeFileSync(file, String(port));
    assert.equal(
        app.inspectPort({ ...app.stored, created: "other" }).fault?.reason,
        "host-identity",
    );
    app.owner.mock.mockImplementationOnce(() => {
        throw Object.assign(new Error("private user and account"), { code: "ETIMEDOUT" });
    });
    const error = app.inspectPort(app.stored);
    assert.deepEqual(error, {
        port: null,
        fault: { reason: "probe-error", stage: "owner", error: "ETIMEDOUT" },
    });
    assert.equal(app.owner.mock.callCount(), 1);
    app.owner.mock.mockImplementationOnce(() => {
        fs.writeFileSync(file, String(port + 1));
        return true;
    });
    assert.equal(app.inspectPort(app.stored).fault?.reason, "port-changed");
    assert.equal(app.owner.mock.callCount(), 2);
    assert.equal(app.officialPort(app.stored), port + 1);
});

test("an orphaned child records pre-mount IPC loss before aborting", {
    skip: process.platform === "win32" || Boolean(process.connected),
}, async (t) => {
    const app = officialFixture(t);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), String(port));
    await app.serveOfficialBoard(JSON.stringify(app.stored));
    terminal(app.directory, "parent-disconnected");
    assert.ok(!fs.existsSync(path.join(app.directory, "board.json")));
});

for (const file of ["board", "launch"]) {
    test(`${file} receipt replacement is logged before controller cleanup`, {
        skip: process.platform === "win32",
    }, async (t) => {
        const app = officialFixture(t);
        app.writeReceipt(process.pid);
        fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), String(port));
        fakeEndpoint(t).setTargets([appPage]);
        fakeSocket(t);
        const service = app.serveOfficialBoard();
        await t.waitFor(() => assert.ok(fs.existsSync(path.join(app.directory, "board.json"))));
        const replaced = path.join(app.directory, `${file}.json`);
        const contents = JSON.stringify({
            ...JSON.parse(fs.readFileSync(replaced, "utf8")),
            instance: "other",
        });
        fs.writeFileSync(replaced, contents);
        await service;
        assert.equal(fs.readFileSync(replaced, "utf8"), contents);
        terminal(app.directory, file === "board" ? "controller-receipt" : "launch-receipt");
    });
}

test("the launcher and a controller refused before the board loads share only a diagnostic run", {
    skip: process.platform === "win32",
}, async (t) => {
    const { directory } = officialFixture(t);
    const root = path.resolve(directory, "../../..");
    const records: object[] = [];
    const trace = boardTrace("launcher", undefined, (event, fields) =>
        records.push({ event, ...fields }),
    );
    const proc = fork(
        path.join(root, "dist/bin/codex-enhancer.js"),
        ["official", "serve", "private-marker"],
        {
            execArgv: [],
            silent: true,
            env: { ...process.env, CODEX_ENHANCER_LAUNCH_RUN: trace.run },
        },
    );
    const exited = observeChild(proc, trace);
    const [code] = await once(proc, "exit");
    assert.equal(code, 1);
    assert.ok(exited());
    const text = fs.readFileSync(path.join(root, "logs/official-board.log"), "utf8");
    const rows = text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    assert.ok(
        rows.every(
            (row) =>
                row.run === trace.run &&
                row.pid === proc.pid &&
                row.monoMs > 0 &&
                row.processOrigin > 0,
        ),
    );
    assert.deepEqual(
        rows.map((row) => row.event),
        ["child-entry", "controller-stopping", "serve-failed", "controller-exit"],
    );
    assert.equal(rows[1].phase, "ipc");
    assert.equal(rows[3].code, code);
    assert.equal(rows[3].reason, "handoff-failed");
    assert.ok(!text.includes("private-marker"));
    assert.ok(JSON.stringify(records.at(-1)).includes('"code":1'));
});

test("an early child signal has a separate result even without a controller log", {
    skip: process.platform === "win32",
}, async () => {
    const records: object[] = [];
    const trace = boardTrace("launcher", undefined, (event, fields) =>
        records.push({ event, ...fields }),
    );
    const child = spawn(process.execPath, ["-e", 'process.kill(process.pid,"SIGTERM")'], {
        stdio: "ignore",
    });
    const exited = observeChild(child, trace);
    const [code, signal] = await once(child, "exit");
    assert.equal(code, null);
    assert.equal(signal, "SIGTERM");
    assert.ok(exited());
    assert.ok(JSON.stringify(records.at(-1)).includes('"signal":"SIGTERM"'));
});

function windowsBoard(t: TestContext) {
    mockPlatform(t, "win32");
    const app = officialFixture(t);
    const root = path.dirname(app.stored.appDir);
    const env = process.env;
    process.env = { ...env, APPDATA: root };
    t.after(() => {
        process.env = env;
    });
    app.stored.dataDir = app.defaultDataDir();
    fs.mkdirSync(app.stored.dataDir, { recursive: true });
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), String(port));
    app.writeReceipt(process.pid);
    const windows = load(
        path.join(root, "dist/installer/official/windows.js"),
    ) as typeof import("./windows.js");
    t.mock.method(windows, "windowsProcessCreated", () => "controller");
    const owner = t.mock.method(windows, "windowsHostOwner", () => true);
    return { app, owner };
}

test("the Windows supervisor waits for a single page attach read and rejects a changed listener", async (t) => {
    const { app, owner } = windowsBoard(t);
    const socket = fakeSocket(t);
    let reads = 0;
    let started = 0;
    let finished = 0;
    let checked = 0;
    t.mock.method(globalThis, "fetch", async () => {
        if (++reads === 2) {
            started = performance.now();
            await delay(1100);
            finished = performance.now();
        }
        return Response.json([appPage]);
    });
    owner.mock.mockImplementation(() => {
        if (started && !checked) checked = performance.now();
        return !finished;
    });
    await app.serveOfficialBoard();
    t.diagnostic(
        `attach read ${Math.round(finished - started)} ms, next owner check +${Math.round(checked - started)} ms`,
    );
    assert.ok(started && finished && checked >= finished);
    assert.equal(reads, 2);
    assert.equal(terminal(app.directory, "host-identity").phase, "before-targets");
    assert.deepEqual(socket.addresses, []);
});

for (const phase of ["before", "after"]) {
    test(`Windows attach rejects a receipt replaced while waiting ${phase} target discovery`, async (t) => {
        const { app, owner } = windowsBoard(t);
        const socket = fakeSocket(t);
        let release!: () => void;
        const pending = new Promise<void>((done) => {
            release = done;
        });
        const { fetch, setTargets } = fakeEndpoint(t);
        setTargets([appPage]);
        function holdRead() {
            fetch.mock.mockImplementationOnce(async () => {
                await pending;
                return Response.json([]);
            });
            return app.targets(port);
        }
        let other = phase === "before" ? holdRead() : undefined;
        if (phase === "after")
            fetch.mock.mockImplementationOnce(async () => {
                other = holdRead();
                return Response.json([appPage]);
            });
        const attaching = app.attachOfficial(process.pid, appPage.id, undefined, app.stored);
        await new Promise<void>((done) => setImmediate(done));
        const checks = owner.mock.callCount();
        app.writeReceipt(process.pid, "replaced");
        release();
        await assert.rejects(attaching, { issue: "hostChanged" });
        assert.deepEqual(await other, []);
        assert.equal(checks, phase === "before" ? 0 : 1);
        assert.equal(owner.mock.callCount(), checks);
        assert.deepEqual(socket.addresses, []);
    });
}

test("a Windows peer probe waits for the active target response and still rejects a changed owner", async (t) => {
    mockPlatform(t, "win32");
    let resolve!: (value: Response) => void;
    const promise = new Promise<Response>((done) => {
        resolve = done;
    });
    t.mock.method(globalThis, "fetch", () => promise);
    const socket = fakeSocket(t);
    const listing = targets(port);
    const order: string[] = [];
    let approved = true;
    const opening = connect(appPage.webSocketDebuggerUrl, 4000, () => {
        order.push("peer");
        return approved;
    });
    await new Promise<void>((done) => setImmediate(done));
    approved = false;
    order.push("response");
    resolve(Response.json([appPage]));
    const result = await opening.catch(() => null);
    result?.close();
    assert.deepEqual(await listing, [appPage]);
    assert.deepEqual(order, ["response", "peer"]);
    assert.equal(result, null);
    assert.equal(socket.calls.length, 0);
    assert.deepEqual(socket.closed, [appPage.webSocketDebuggerUrl]);
});
