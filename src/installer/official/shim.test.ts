import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createContext, Script } from "node:vm";
import { getLocale, setLocale } from "../../i18n/core.js";
import { bridgeDetail, bridgeDiagnostics } from "../../i18n/issues/bridge.js";
import { bridgeIssue, bridgePrefix } from "../../i18n/wire/bridge.js";
import {
    cloudConfirmationChannel,
    cloudRecordsChangedChannel,
} from "../../runtime/board/cloud-confirmation.js";

test("replacing the official bridge retires pending calls and the old renderer", async (context) => {
    const calls: number[] = [];
    const released: string[] = [];
    const owned = {
        stop() {
            released.push("owned");
            first.send("fixture:release-watch");
        },
    };
    const other = { stop: () => released.push("other") };
    const page = Object.assign(new EventTarget(), {
        __officialBridgeSend: (packet: string) => calls.push(JSON.parse(packet).id),
        __officialBridgeHost: owned,
        __codexEnhancerHost: owned,
        __officialRequire: undefined as ((name: string) => typeof import("electron")) | undefined,
        __officialBridgeReply: undefined as
            | ((id: number, ok: boolean, result: unknown) => void)
            | undefined,
        __officialBridgeReceive: undefined as
            | ((channel: string, value: unknown) => boolean)
            | undefined,
    });
    const hostListener = () => {};
    page.addEventListener("pagehide", hostListener);
    const sandbox = createContext({ window: page, setTimeout, clearTimeout });
    const shim = new Script(readFileSync(join(__dirname, "../../official/inject.js"), "utf8"));
    const install = () => {
        shim.runInContext(sandbox);
        const ipc = page.__officialRequire?.("electron").ipcRenderer;
        assert.ok(ipc);
        return ipc;
    };
    const first = install();
    const firstListener = context.mock.fn();
    const relayChannel = "codex-enhancer:board-relay";
    const request = { id: "first", path: "/api/sessions", account: "test" };
    try {
        first.on(relayChannel, firstListener);
        const receiveOld = page.__officialBridgeReceive;
        assert.equal(receiveOld?.(relayChannel, request), true);
        assert.equal(firstListener.mock.calls[0]?.arguments[0], undefined);
        assert.equal(firstListener.mock.calls[0]?.arguments[1], request);
        const old = first.invoke("fixture:write");
        const rejected = assert.rejects(old);
        const second = install();
        const secondListener = context.mock.fn();
        second.on(relayChannel, secondListener);
        assert.equal(receiveOld?.(relayChannel, request), false);
        assert.equal(page.__officialBridgeReceive?.(relayChannel, request), true);
        const confirmation = context.mock.fn();
        second.on(cloudConfirmationChannel, confirmation);
        assert.equal(page.__officialBridgeReceive?.(cloudConfirmationChannel, 6), true);
        assert.equal(confirmation.mock.calls[0]?.arguments[1], 6);
        assert.equal(receiveOld?.(cloudConfirmationChannel, 6), false);
        const records = context.mock.fn();
        second.on(cloudRecordsChangedChannel, records);
        assert.equal(page.__officialBridgeReceive?.(cloudRecordsChangedChannel, null), true);
        assert.equal(records.mock.calls[0]?.arguments[1], null);
        assert.equal(receiveOld?.(cloudRecordsChangedChannel, null), false);
        assert.equal(firstListener.mock.callCount(), 1);
        assert.equal(secondListener.mock.callCount(), 1);
        second.removeListener(relayChannel, secondListener);
        assert.equal(page.__officialBridgeReceive?.(relayChannel, request), false);
        assert.deepEqual(released, ["owned"]);
        assert.equal(getEventListeners(page, "pagehide").length, 2);
        await rejected;
        await assert.rejects(first.invoke("fixture:write"));
        assert.deepEqual(calls, [1, 2]);
        const next = second.invoke("fixture:read");
        const id = calls.at(-1);
        assert.ok(id);
        page.__officialBridgeReply?.(id, true, "new");
        assert.equal(await next, "new");
        page.__officialBridgeHost = owned;
        page.__codexEnhancerHost = other;
        page.dispatchEvent(new Event("pagehide"));
        assert.deepEqual(released, ["owned"]);
        assert.deepEqual(getEventListeners(page, "pagehide"), [hostListener]);
        await assert.rejects(second.invoke("fixture:read"));
        assert.equal(calls.length, 3);
    } finally {
        page.dispatchEvent(new Event("pagehide"));
    }
});

test("official renderer retirement can release native watches after the service dies", async (context) => {
    const native = context.mock.fn();
    const service = context.mock.fn(() => {
        throw new Error("fixture service already exited");
    });
    const page = Object.assign(new EventTarget(), {
        electronBridge: { sendMessageFromView: native },
        __officialBridgeSend: service,
        __officialRequire: undefined as ((name: string) => typeof import("electron")) | undefined,
        __officialBridgeHost: undefined as { stop(): void } | undefined,
        __codexEnhancerHost: undefined as { stop(): void } | undefined,
    });
    const sandbox = createContext({ window: page, setTimeout, clearTimeout });
    const shim = new Script(readFileSync(join(__dirname, "../../official/inject.js"), "utf8"));
    shim.runInContext(sandbox);
    const first = page.__officialRequire?.("electron").ipcRenderer;
    assert.ok(first);
    const channel = "codex_desktop:message-from-view";
    const unwatch = {
        type: "mcp-request",
        hostId: "local",
        request: { id: "native-request", method: "fs/unwatch", params: { watchId: "first" } },
    };
    let release: Promise<unknown> | undefined;
    const host = {
        stop: () => {
            release = first.invoke(channel, unwatch);
        },
    };
    page.__officialBridgeHost = page.__codexEnhancerHost = host;
    try {
        shim.runInContext(sandbox);
        assert.ok(release);
        await release;
        assert.equal(native.mock.callCount(), 1);
        assert.equal(native.mock.calls[0]?.arguments[0], unwatch);
        await assert.rejects(first.invoke(channel, unwatch));
        assert.equal(native.mock.callCount(), 1);
        assert.equal(service.mock.callCount(), 0);
    } finally {
        page.dispatchEvent(new Event("pagehide"));
    }
});

test("a silent controller expires even without pagehide and cannot revive its old IPC", async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
    const host = { stop: context.mock.fn() };
    const page = Object.assign(new EventTarget(), {
        __officialBridgeSend: context.mock.fn(),
        __officialBridgeHost: host,
        __codexEnhancerHost: host,
        __officialBridgePulse: undefined as (() => boolean) | undefined,
        __officialRequire: undefined as ((name: string) => typeof import("electron")) | undefined,
    });
    const sandbox = createContext({ window: page, setTimeout, clearTimeout, Date });
    const shim = new Script(readFileSync(join(__dirname, "../../official/inject.js"), "utf8"));
    shim.runInContext(sandbox);
    const ipc = page.__officialRequire?.("electron").ipcRenderer;
    const renew = page.__officialBridgePulse;
    assert.ok(ipc && renew);
    const pending = assert.rejects(ipc.invoke("fixture:read"), { message: bridgeIssue.closed });
    context.mock.timers.tick(12000);
    assert.equal(renew(), true);
    context.mock.timers.tick(12000);
    assert.equal(host.stop.mock.callCount(), 0);
    context.mock.timers.tick(3001);
    await pending;
    assert.equal(renew(), false);
    assert.equal(host.stop.mock.callCount(), 1);
    assert.equal(page.__officialRequire, undefined);
    assert.equal(page.__officialBridgeSend, undefined);
    assert.equal(getEventListeners(page, "pagehide").length, 0);
    await assert.rejects(ipc.invoke("fixture:write"), { message: bridgeIssue.disconnected });
});

test("the bridge keeps its wire format while diagnostics follow the receiving window", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const closed = new Map(bridgeDiagnostics).get(bridgeIssue.closed);
    const channel = "fixture:{channel}$&";
    const timeout = bridgePrefix.timeout + channel;
    assert.equal(timeout, "看板请求超时：fixture:{channel}$&");
    assert.equal(bridgeIssue.closed, "官方窗口已关闭");
    setLocale("en-US");
    assert.equal(closed?.(), "The official window has closed.");
    assert.equal(bridgeDetail(timeout), "Board request timed out: fixture:{channel}$&");
    assert.equal(
        bridgeDetail(`${bridgePrefix.unsupported}fs`),
        "The official window doesn’t support the module fs.",
    );
    setLocale("zh-CN");
    assert.equal(closed?.(), bridgeIssue.closed);
    assert.equal(bridgeDetail(timeout), timeout);
    assert.equal(bridgeDetail(`unrecognized ${timeout}`), undefined);
});
