import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import extension from "../../extensions/extension.js";
import { createSidebarRegistry } from "../../runtime/registry.js";
import { connect } from "./attach.js";
import { codexPage, parseLaunch, parsePort, stopProcess } from "./launch.js";

const load = createRequire(__filename);
const port = 59578;
const unsupportedPid = Number.MAX_SAFE_INTEGER;
const appPage = {
    type: "page",
    id: "page-1",
    url: "app://-/index.html#/settings",
    webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/page-1`,
};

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

test("a changed process identity prevents forced shutdown", async (context) => {
    const kill = context.mock.method(process, "kill", () => true);
    let now = 0;
    context.mock.method(Date, "now", () => {
        const current = now;
        now += 5000;
        return current;
    });
    await stopProcess(123, () => false);
    assert.equal(kill.mock.callCount(), 0);
    const original = context.mock.fn(() => kill.mock.callCount() === 0);
    await stopProcess(123, original);
    assert.equal(original.mock.callCount(), 2);
    assert.deepEqual(
        kill.mock.calls.map(({ arguments: args }) => args),
        [[123, "SIGTERM"]],
    );
});

function officialFixture(context: TestContext) {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    if (process.platform === "linux" && platform) {
        Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
        context.after(() => Object.defineProperty(process, "platform", platform));
    }
    const root = fs.mkdtempSync(path.join(tmpdir(), "enhancer-official-"));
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
    const directory = path.join(root, "state", "official");
    const receipt = path.join(directory, "launch.json");
    const stored = { appDir, binary, dataDir, pid: process.pid, startedAt: "fixture" };
    function writeReceipt(pid: number, created?: string) {
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(receipt, JSON.stringify({ ...stored, pid, created }));
    }
    return { ...launch, ...attach, ...board, directory, receipt, stored, writeReceipt };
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
        if (autoOpen) queueMicrotask(() => socket.dispatchEvent(new Event("open")));
        return Object.assign(socket, {
            send(body: string) {
                const request = JSON.parse(body) as SocketCall;
                calls.push(request);
                commands.push(request);
                const value = request.params?.expression?.includes(
                    'desktopWorld({"kind":"context"})',
                )
                    ? { accountId: "fixture", userId: "user", sections: [] }
                    : true;
                const result = { id: request.id, result: { result: { value } } };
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
            const message =
                first === "timeout" ? "连接 Codex 调试入口超时" : "连接 Codex 调试入口失败";
            await assert.rejects(result, { message });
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
                message:
                    first === "timeout" ? "连接 Codex 调试入口超时" : "连接 Codex 调试入口失败",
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
    assert.deepEqual(items, [
        {
            id: "session-board",
            title: "会话看板",
            icon: "layout-dashboard",
            route: "/session-board",
            page: { title: "会话看板", body: "当前窗口无法挂载会话看板。" },
        },
    ]);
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
        const data = JSON.stringify({ method: "Runtime.bindingCalled", params: { name, payload } });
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
        socket.emit(new Event("close"), first);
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
    assert.deepEqual(await app.launchOfficial(app.stored), app.stored);
    const attached = await app.attachOfficial();
    assert.equal(attached.port, port);
    assert.equal(attached.page.id, appPage.id);
    assert.deepEqual(addresses, [appPage.webSocketDebuggerUrl]);
    try {
        assert.equal(await app.evaluate(attached.connection, "true"), true);
    } finally {
        attached.connection.close();
    }
    assert.deepEqual(calls, [
        {
            id: 1,
            method: "Runtime.evaluate",
            params: { expression: "true", awaitPromise: true, returnByValue: true },
        },
    ]);
});

test("launch checks a fresh endpoint before requiring the process to be live", {
    skip: process.platform === "win32",
}, async (context) => {
    const app = officialFixture(context);
    const { fetch, setTargets } = fakeEndpoint(context);
    const commands = load("node:child_process") as typeof import("node:child_process");
    context.mock.method(commands, "execFileSync", () => "");
    const spawn = context.mock.method(commands, "spawn", () => {
        return { pid: unsupportedPid, unref() {} } as ReturnType<typeof commands.spawn>;
    });
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    setTargets([appPage]);

    const options = { ...app.stored, extraArgs: ["--fixture"], timeoutMs: 500 };
    const result = await app.launchOfficial(options);
    assert.equal(result.pid, unsupportedPid);
    assert.deepEqual(app.readLaunch(), result);
    assert.equal(fs.statSync(app.receipt).mode & 0o777, 0o600);
    assert.equal(fs.statSync(app.directory).mode & 0o777, 0o700);
    assert.deepEqual(spawn.mock.calls[0]?.arguments.slice(0, 2), [
        app.stored.binary,
        ["--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", "--fixture"],
    ]);
    assert.equal(await app.stopOfficial(), true);

    setTargets([]);
    await assert.rejects(app.launchOfficial(options), /Codex 未在限定时间内提供看板入口/);
    assert.equal(fs.existsSync(app.receipt), false);
    assert.equal(fetch.mock.callCount(), 2);
});

test("both official process receipts stop and clear the recorded file independently", {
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
    assert.equal(await app.stopOfficialBoard(), true);
    assert.equal(fs.existsSync(board), false);
    assert.equal(fs.existsSync(app.receipt), true);
    assert.equal(await app.stopOfficial(), true);
    assert.equal(fs.existsSync(app.receipt), false);
});

function simulateWindows(context: TestContext, directory: string) {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    assert.ok(platform);
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    const { SystemRoot: systemRoot } = process.env;
    Object.assign(process.env, { SystemRoot: directory });
    context.after(() => {
        Object.defineProperty(process, "platform", platform);
        if (systemRoot === undefined) Reflect.deleteProperty(process.env, "SystemRoot");
        else Object.assign(process.env, { SystemRoot: systemRoot });
    });
}

test("Windows refuses stale launch and port ownership before and after attachment", async (context) => {
    const app = officialFixture(context);
    simulateWindows(context, app.directory);
    const { fetch, setTargets } = fakeEndpoint(context);
    const { addresses, closed } = fakeSocket(context);
    const commands = load("node:child_process") as typeof import("node:child_process");
    const pid = process.pid;
    const instance = { pid, binary: app.stored.binary, created: "10" };
    const snapshot = { instances: [instance], listeners: [{ pid, address: "127.0.0.1" }] };
    const changed = { ...snapshot, instances: [{ ...instance, created: "20" }] };
    const probes = [changed, snapshot, changed];
    const query = context.mock.method(commands, "execFileSync", () =>
        JSON.stringify(probes.shift()),
    );
    app.writeReceipt(pid, instance.created);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    setTargets([appPage]);

    await assert.rejects(app.attachOfficial(pid + 1), {
        message: "看板服务对应的官方 Codex 启动实例已变更",
    });
    assert.equal(query.mock.callCount(), 0);
    await assert.rejects(app.attachOfficial(pid), { message: "官方 Codex 没有可用的调试端口" });
    assert.equal(fetch.mock.callCount(), 0);
    assert.deepEqual(addresses, []);

    await assert.rejects(app.attachOfficial(pid), {
        message: "官方 Codex 调试端口的进程归属已变更",
    });
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(addresses, [appPage.webSocketDebuggerUrl]);
    assert.deepEqual(closed, addresses);
    assert.equal(await app.stopOfficial(), false);
    assert.equal(fs.existsSync(app.receipt), true);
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
