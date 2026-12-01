import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { type TestContext } from "node:test";
import { codexPage, parseLaunch, parsePort } from "./launch.js";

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
    assert.equal(parseLaunch(JSON.stringify({ ...launch, pid: "42" })), null);
    assert.equal(parseLaunch(""), null);
});

function officialFixture(context: TestContext) {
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
    function writeReceipt(pid: number) {
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(receipt, JSON.stringify({ ...stored, pid }));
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

function fakeSocket(context: TestContext) {
    const addresses: string[] = [];
    const calls: unknown[] = [];
    function testSocket(endpoint: URL) {
        const socket = new EventTarget();
        addresses.push(endpoint.href);
        queueMicrotask(() => socket.dispatchEvent(new Event("open")));
        return Object.assign(socket, {
            send(body: string) {
                const request = JSON.parse(body) as { id: number };
                calls.push(request);
                const result = { id: request.id, result: { result: { value: true } } };
                queueMicrotask(() =>
                    socket.dispatchEvent(
                        new MessageEvent("message", { data: JSON.stringify(result) }),
                    ),
                );
            },
            close() {
                socket.dispatchEvent(new Event("close"));
            },
        });
    }
    const before = globalThis.WebSocket;
    globalThis.WebSocket = testSocket as unknown as typeof WebSocket;
    context.after(() => {
        globalThis.WebSocket = before;
    });
    return { addresses, calls };
}

test("status and attach keep each unavailable endpoint distinct", async (context) => {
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

test("launch reuses the ready profile and attach retains the loopback socket check", async (context) => {
    const app = officialFixture(context);
    const { fetch, setTargets } = fakeEndpoint(context);
    app.writeReceipt(process.pid);
    fs.writeFileSync(path.join(app.stored.dataDir, "DevToolsActivePort"), `${port}\n`);
    setTargets([
        { ...appPage, type: "worker" },
        { ...appPage, webSocketDebuggerUrl: "ws://localhost/" },
    ]);

    assert.deepEqual(await app.launchOfficial(app.stored), app.stored);
    assert.equal((await app.officialStatus()).target, true);
    await assert.rejects(app.attachOfficial, { message: "Codex 调试入口不是本机回环地址" });
    assert.equal(fetch.mock.callCount(), 3);

    const { addresses, calls } = fakeSocket(context);
    setTargets([appPage]);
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

test("launch checks a fresh endpoint before requiring the process to be live", async (context) => {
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

test("both official process receipts stop and clear the recorded file independently", async (context) => {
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
