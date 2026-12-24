import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readlinkSync, statSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { connect, mark, seedIdentity, targets, until } from "../composer/native-composer-cdp.mjs";
import { watchInput } from "./field.mjs";
import { configureLocale } from "./language-fixture.mjs";
import { monitorOwnership, waitForListener } from "./listener.mjs";
import { committed, confirmDocument, pinMainWorld } from "./startup-document.mjs";
import { record, trial } from "./trial.mjs";

const runtime = createRequire(import.meta.url);
const {
    connect: attach,
    evaluate,
    sidebarContext,
} = runtime("../../../dist/installer/official/attach.js");
const { bindDocument } = runtime("../../../dist/installer/official/document.js");
const { linuxConnectionOwner, linuxLoopbackOwner, linuxOwnsPort, linuxProcess } = runtime(
    "../../../dist/installer/official/linux-process.js",
);
const { createWindowWatches } = runtime("../../../dist/runtime/board/file-watches.js");
const pid = Number(process.env.APP_PID);
const port = Number(process.env.APP_CDP_PORT);
const trace = { stage: (stage) => mark("inject", stage), event: mark, end: mark };

function injection() {
    const file = runtime.resolve("../../../dist/installer/official/board.js");
    const controller = new Module(file);
    controller.filename = file;
    controller._compile(
        `${readFileSync(file, "utf8")}\nObject.assign(exports,{inject,monitorBridge});`,
        file,
    );
    return controller.exports;
}

async function inspectCache({ renderer, ids }) {
    const matches = [...document.querySelectorAll("script[type=module][src]")].filter((script) => {
        const url = new URL(script.src);
        return url.origin === location.origin && `webview${url.pathname}` === renderer;
    });
    if (matches.length !== 1) throw Error("unexpected renderer");
    const loader = (await import(matches[0].src)).__webpack_require__;
    return ids.map((id) => {
        if (!Object.hasOwn(loader.m, id) || typeof loader.m[id] !== "function")
            throw Error(`missing native factory: ${id}`);
        const source = Function.prototype.toString.call(loader.m[id]);
        const native = loader.c[id];
        if (!Object.hasOwn(loader.c, id) || !native || native.id !== id || !native.exports)
            throw Error(`unloaded or mismatched cache: ${id}`);
        const shape = Object.fromEntries(
            Object.entries(Object.getOwnPropertyDescriptors(native.exports))
                .filter(([key]) => key !== "__esModule")
                .map(([key, { get, value }]) => [
                    key,
                    get ? "getter" : typeof value === "function" ? value.length : typeof value,
                ]),
        );
        return { id, source, shape };
    });
}

async function cache(client, { renderer, mode, commands, preference }) {
    const roles = [mode, commands, preference];
    const { rpc } = JSON.parse(readFileSync("/case.json", "utf8"));
    const ids = [...roles, ...rpc.modules].map((r) => r.id);
    assert.equal(new Set(ids).size, ids.length);
    const loaded = await client.call(inspectCache, { renderer, ids });
    record("rpc-cache", loaded.slice(roles.length));
    const samples = loaded.slice(0, roles.length);
    for (const [i, { id, source, shape }] of samples.entries()) {
        const expected = roles[i];
        assert.equal(id, expected.id);
        assert.deepEqual(Object.keys(shape).sort(), expected.exports);
        const variants = [`${id}:(${source})`, `${id}:${source}`, source];
        assert(
            variants.some(
                (raw) => createHash("sha256").update(raw).digest("hex") === expected.sha256,
            ),
            `factory changed: ${id}`,
        );
    }
    return samples;
}

async function inject(connection, current, identity, startup) {
    const board = injection();
    assert(
        await evaluate(
            connection,
            `window.top===window && !Object.hasOwn(window,"__codexEnhancerTodoNative") && typeof window.electronBridge?.sendMessageFromView==="function" && !window.__officialBridgeInstalled && !window.__codexEnhancerHost`,
        ),
    );
    const { userId, accountId } = await sidebarContext(connection);
    assert.deepEqual({ userId, accountId }, identity);
    const channels = board.officialBoardChannels("/home/tester/ledger");
    const page = {
        connection,
        binding: `__officialBridgeSend_${crypto.randomUUID().replaceAll("-", "")}`,
        watches: createWindowWatches(),
    };
    const controller = new AbortController();
    const lease = board.monitorBridge(page, controller.signal, current, identity, trace);
    startup.abort = () => controller.abort();
    startup.drained = () => lease.done;
    await board.inject(page, channels, undefined, lease.ended, trace);
    assert(current());
    channels.pages.add(page);
    return async () => {
        await trial("lease", () => lease.ended.throwIfAborted(), {
            abort: () => controller.abort(),
            drained: () => lease.done,
            remove: () => channels.pages.delete(page),
        });
        assert(current());
        await evaluate(connection, "window.__officialBridgeStop()");
        assert(
            await evaluate(
                connection,
                "!window.__officialBridgeInstalled && !window.__officialBridgeHost",
            ),
        );
    };
}

async function commandOwners(client) {
    const { result } = await client.send("Runtime.evaluate", {
        expression: "document.documentElement",
        returnByValue: false,
    });
    const { objectId } = result;
    assert(objectId);
    return trial(
        "command-listeners",
        async () => {
            const { listeners } = await client.send("DOMDebugger.getEventListeners", {
                objectId,
                depth: 1,
            });
            return listeners.filter((listener) => listener.type === "codex-enhancer:stop-commands")
                .length;
        },
        { releaseObject: () => client.send("Runtime.releaseObject", { objectId }) },
    );
}

async function ownership(client) {
    const result = await client.evaluate(`({
        tasks:document.querySelectorAll("[data-codex-enhancer-tasks]").length,
        boards:document.querySelectorAll('[data-codex-enhancer-page="session-board"]').length,
        host:!!(window.__codexEnhancerHost || window.__officialBridgeHost || window.__officialBridgeStop),
        commands:document.documentElement.hasAttribute("data-codex-enhancer-commands") || document.documentElement.hasAttribute("data-codex-enhancer-command-release-failed")
    })`);
    return { ...result, owners: await commandOwners(client) };
}

function listenerIdentity() {
    assert.equal(readlinkSync(`/proc/${pid}/exe`), "/usr/lib/chatgpt/ChatGPT");
    const owner = linuxProcess(pid);
    assert.equal(owner?.group, pid);
    const binary = "/usr/lib/chatgpt/ChatGPT";
    const installed = statSync(binary, { bigint: true });
    const running = statSync(`/proc/${pid}/exe`, { bigint: true });
    assert.equal(running.dev, installed.dev);
    assert.equal(running.ino, installed.ino);
    assert.equal(owner.binary, binary);
    for (const arg of [
        `--lang=${process.env.SYSTEM_LOCALE}`,
        "--user-data-dir=/home/tester/profile",
        "--remote-debugging-address=127.0.0.1",
        "--remote-debugging-port=0",
    ]) {
        const flag = arg.split("=")[0];
        assert.deepEqual(
            owner.args.filter((x) => x.split("=")[0] === flag),
            [arg],
        );
    }
    assert(!owner.args.some((arg) => /^--(type|no-sandbox|disable-.*sandbox)(=|$)/.test(arg)));
    const file = readFileSync("/home/tester/profile/DevToolsActivePort", "utf8");
    assert.equal(file.split("\n")[0], String(port));
    return {
        created: owner.created,
        binary,
        pid,
        port,
        inode: String(running.ino),
        device: String(running.dev),
        portFile: createHash("sha256").update(file).digest("hex"),
    };
}

function uncontested() {
    const rows = execFileSync("/usr/bin/ss", ["-Hnltpe", `sport = :${port}`], {
        encoding: "utf8",
        timeout: 2000,
    }).trim();
    return !rows || linuxLoopbackOwner(rows, port, pid, (id) => linuxProcess(id)?.parent === pid);
}

async function officialPage() {
    const { initial, attempts } = await waitForListener({
        identity: listenerIdentity,
        owns: () => linuxOwnsPort(port, pid),
        uncontested,
    });
    mark("verified-listener", { attempts });
    const deadline = performance.now() + 18000;
    const target = await until(async () => {
        const pages = await targets();
        return pages.length === 1 && pages[0];
    }, "one official window");
    assert.deepEqual(listenerIdentity(), initial);
    assert(linuxOwnsPort(port, pid));
    record("official-host", initial);
    return { target, initial, deadline };
}

const identityOptions = { localTurn: process.env.LANGUAGE_PROBE !== "native" };

async function session(roles, { target, initial: host, deadline }, client, startup) {
    const proof = await committed(client, target, deadline);
    assert.deepEqual(listenerIdentity(), host);
    assert(linuxOwnsPort(port, pid));
    const context = await pinMainWorld(client, target, proof);
    record("committed-document", { ...proof, context });
    await configureLocale(client);
    const identity = await seedIdentity(client, false, process.env.APP_LOCALE, identityOptions);
    assert(identity.userId && identity.accountId);
    await confirmDocument(client, target, proof);
    const factories = await cache(client, roles);
    let peer;
    const { check: current, next } = monitorOwnership(
        () => isDeepStrictEqual(listenerIdentity(), host) && linuxOwnsPort(port, pid),
        () => linuxConnectionOwner(pid, port, peer),
        (event, info) => record(event, { ...info, pid, port, peer }),
    );
    const socket = await attach(target.webSocketDebuggerUrl, 4000, (local) => {
        peer = local;
        return current();
    });
    startup.socket = () => socket.close();
    const connection = await bindDocument(socket, target.id);
    startup.document = () => connection.close();
    const initial = await ownership(client);
    await client.call(watchInput);
    const stop = await inject(connection, current, identity, startup);
    return {
        client,
        factories,
        next,
        current,
        close: () =>
            trial(
                "teardown",
                async () => {
                    const active = await trial("command-owners", () => commandOwners(client), {
                        stop,
                    });
                    const final = await ownership(client);
                    const lifecycle = { initial, active, final };
                    record("lifecycle", lifecycle);
                    return lifecycle;
                },
                { document: () => connection.close(), client: () => client.close() },
            ),
    };
}

export async function open(roles) {
    const page = await officialPage();
    assert.equal(
        new URL(page.target.webSocketDebuggerUrl).pathname,
        `/devtools/page/${page.target.id}`,
    );
    const client = connect(page.target);
    const startup = {};
    return trial(
        "startup",
        () => session(roles, page, client, startup),
        {},
        () =>
            trial("startup-cleanup", async () => {}, {
                abort: () => startup.abort?.(),
                drained: () => startup.drained?.(),
                connection: () => (startup.document ?? startup.socket)?.(),
                client: () => client.close(),
            }),
    );
}
