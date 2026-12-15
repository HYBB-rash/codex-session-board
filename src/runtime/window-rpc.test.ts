import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { hostId, isThreadId, localHostId } from "../extensions/desktop/identity.js";
import { nativeModeControl, usesWindowRpc } from "./sidebar-tasks.js";
import { type WindowRead, windowRpc } from "./window-rpc.js";

const updated = "/assets/348410.05d7693a3f.js";
const fedora = "/assets/348410.db75a7f5a0.js";
const previous = "/assets/348410.ea3d945f39.js";

test("Fedora enables the native menu only for one matching renderer and platform", (t) => {
    const location = { origin: "https://fixture.invalid" };
    const scripts = [{ src: location.origin + updated }];
    const window = { __officialPlatform: "win32" };
    const control = { checkVisibility: () => true };
    const controls = [control];
    let modeQueries = 0;
    const document = {
        querySelectorAll(selector: string) {
            if (selector.startsWith("script")) return scripts;
            modeQueries++;
            return controls;
        },
    };
    for (const [name, value] of Object.entries({ document, location, window })) {
        const prior = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() => {
            if (prior) Object.defineProperty(globalThis, name, prior);
            else Reflect.deleteProperty(globalThis, name);
        });
    }
    assert.equal(usesWindowRpc(), true);
    assert.equal(nativeModeControl(), undefined);
    assert.equal(modeQueries, 0);
    scripts.push({ src: location.origin + previous });
    assert.equal(usesWindowRpc(), false);
    scripts.pop();
    window.__officialPlatform = "darwin";
    assert.equal(usesWindowRpc(), false);
    scripts[0] = { src: location.origin + fedora };
    assert.equal(usesWindowRpc(), false);
    assert.equal(nativeModeControl(), undefined);
    assert.equal(modeQueries, 0);
    window.__officialPlatform = "linux";
    assert.equal(usesWindowRpc(), true);
    assert.equal(nativeModeControl(), control);
    controls.push(control);
    assert.equal(nativeModeControl(), undefined);
    controls.pop();
    scripts.push({ src: location.origin + previous });
    assert.equal(nativeModeControl(), undefined);
    scripts.pop();
    window.__officialPlatform = "win32";
    scripts.splice(0, 1, { src: `https://other.invalid${updated}` });
    assert.equal(usesWindowRpc(), false);
    scripts.splice(0, 1, { src: location.origin + previous });
    assert.equal(usesWindowRpc(), true);
});

function pageRpc(
    asset: string,
    platform: string,
    scripts: { src: string }[],
    registry: Record<string, unknown>,
) {
    const origin = "app://-";
    const window = { __officialPlatform: platform };
    Object.assign(window, { top: window });
    const source = windowRpc.toString().replace("import(entry.src)", "loadPinnedEntry(entry.src)");
    const request = runInNewContext(`(${source})`, {
        window,
        document: { querySelectorAll: () => scripts },
        location: { origin },
        URL: function rendererUrl(href: string) {
            return { origin, pathname: href.slice(origin.length) };
        },
        crypto,
        loadPinnedEntry: async (path: string) => {
            assert.equal(path, origin + asset);
            return { __webpack_require__: (id: string) => registry[id] };
        },
    }) as (request?: WindowRead) => Promise<unknown>;
    return request;
}

function nativeRegistry(asset: string) {
    const controller = new AbortController();
    const state = {
        current: true,
        replace: false,
        swapOnLookup: false,
        sends: 0,
        ready: true,
        host: "local",
        wrongLevel: false,
    };
    const client = {
        get hostId() {
            return asset !== previous ? state.host : undefined;
        },
    };
    const scope = {
        get(atom: string, key?: string) {
            if (atom === "catalog")
                return asset !== previous ? ["local", "remote-ssh:other"] : ["local"];
            assert.equal(atom, "host");
            assert.equal(key, "local");
            const hostId = asset === previous || state.wrongLevel ? state.host : undefined;
            return { status: state.ready ? "ready" : "disconnected", hostId, client };
        },
    };
    const binding = { scope, abortController: controller };
    const getBinding = () => (state.current ? binding : null);
    const registry = {
        iDH4: asset !== previous ? { l: getBinding } : { lv: getBinding },
        PhR6: { D: "catalog" },
        l00C: asset !== previous ? { M: "host" } : { VN: "host" },
        Dgwo: {
            V: (current: object, id: string) => {
                assert.equal(current, scope);
                if (state.swapOnLookup) state.current = false;
                assert.equal(id, "local");
                return {
                    async sendRequest(method: string) {
                        state.sends++;
                        if (state.replace) state.current = false;
                        assert.equal(method, "thread/loaded/list");
                        return "served";
                    },
                };
            },
        },
    };
    return { controller, state, registry };
}

function fixture(asset = updated, platform = asset === fedora ? "linux" : "win32") {
    const origin = "app://-";
    const scripts = [{ src: origin + asset }];
    const { controller, state, registry } = nativeRegistry(asset);
    const request = pageRpc(asset, platform, scripts, registry);
    const read = (client: string) =>
        request({
            hostId: localHostId,
            method: "thread/loaded/list",
            params: { limit: 1 },
            timeoutMs: 2500,
            client,
        });
    const discover = async () => (await request()) as { hostId: string; client: string }[];
    return { read, discover, state, controller, scripts, request };
}

for (const asset of [updated, fedora, previous]) {
    test(`window RPC binds ${asset} to the original live client`, async () => {
        const { discover, read, state, controller } = fixture(asset);
        const [local] = await discover();
        assert.ok(local && local.hostId === "local");
        await assert.rejects(read(crypto.randomUUID()), /原生连接已更换/);
        assert.equal(state.sends, 0);
        assert.equal(await read(local.client), "served");
        state.ready = false;
        await assert.rejects(read(local.client), /原生主机未连接/);
        state.ready = true;
        state.host = "remote-ssh:other";
        await assert.rejects(read(local.client), /原生主机未连接/);
        state.host = "local";
        controller.abort();
        await assert.rejects(read(local.client), /窗口尚未连接/);
        assert.equal(state.sends, 1);
    });
}

test("window RPC rejects platform mismatches, discards stale readback and refuses an ambiguous document", async () => {
    await assert.rejects(fixture(fedora, "win32").discover(), /无法确认/);
    await assert.rejects(fixture(updated, "darwin").discover(), /无法确认/);
    const { discover, read, state, scripts } = fixture();
    const [local] = await discover();
    assert.ok(local);
    state.replace = true;
    await assert.rejects(read(local.client), /原生连接已更换/);
    scripts.push({ src: `app://-${previous}` });
    await assert.rejects(discover(), /无法确认/);
    assert.equal(state.sends, 1);
});

for (const asset of [updated, fedora]) {
    test(`${asset} requires client identity and leaves unverified secondary operations unavailable`, async () => {
        const { discover, read, state, request } = fixture(asset);
        const hosts = await discover();
        assert.equal(hosts.length, 1);
        const local = hosts[0];
        assert.ok(local);
        const remote = hostId("remote-ssh:other");
        const threadId = crypto.randomUUID();
        assert.ok(remote && isThreadId(threadId));
        const extra = { hostId: localHostId, client: local.client, threadId };
        await assert.rejects(
            request({
                ...extra,
                hostId: remote,
                method: "thread/loaded/list",
                params: { limit: 1 },
                timeoutMs: 1200,
            }),
            /原生主机未连接/,
        );
        assert.equal(
            await request({ ...extra, kind: "read-user-stop", clickedAt: 50, turnId: "turn" }),
            undefined,
        );
        assert.equal(
            JSON.stringify(
                await request({
                    ...extra,
                    kind: "archive",
                    action: "restore",
                    accountId: "a",
                    userId: "u",
                }),
            ),
            JSON.stringify({ status: "rejected", message: "请在官方会话菜单中归档" }),
        );
        state.wrongLevel = true;
        await assert.rejects(read(local.client), /原生主机未连接/);
        assert.equal(state.sends, 0);
    });

    test(`a dispatcher changing scope during lookup cannot start a native request on ${asset}`, async () => {
        const { discover, read, state } = fixture(asset);
        const [host] = await discover();
        assert.ok(host);
        state.swapOnLookup = true;
        await assert.rejects(read(host.client), /原生连接已更换/);
        assert.equal(state.sends, 0);
    });
}
