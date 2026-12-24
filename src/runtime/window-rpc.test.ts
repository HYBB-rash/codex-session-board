import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { fedoraWindowApis } from "../extensions/desktop/fedora-modules.js";
import { fedoraProfiles } from "../extensions/desktop/fedora-profiles.js";
import { hostId, isThreadId, localHostId } from "../extensions/desktop/identity.js";
import { getLocale, readText, setLocale } from "../i18n/core.js";
import { diagnosticText } from "../i18n/diagnostics.js";
import { nativeWindowIssue } from "../i18n/wire/nativeWindow.js";
import { nativeModeControl, usesWindowRpc } from "./sidebar-tasks.js";
import { type WindowRead, windowRpc, windowRpcArguments, windowRpcSource } from "./window-rpc.js";

const updated = "/assets/348410.05d7693a3f.js";
const fedora = "/assets/348410.db75a7f5a0.js";
const previous = "/assets/348410.ea3d945f39.js";

test("Fedora enables the native menu only for one matching renderer and platform", (t) => {
    const location = { origin: "https://fixture.invalid" };
    const scripts = [{ src: location.origin + updated }];
    const window = { __officialPlatform: "win32" };
    const control = {
        id: "mode",
        isConnected: true,
        closest: () => null,
        ariaExpanded: "false",
        textContent: "Codex",
        ariaLabel: "Current: Codex",
        checkVisibility: () => true,
    };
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
    cache?: Record<string, unknown>,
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
        Set,
        loadPinnedEntry: async (path: string) => {
            assert.equal(path, origin + asset);
            return {
                __webpack_require__: Object.assign((id: string) => registry[id], { c: cache }),
            };
        },
    }) as typeof windowRpc;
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
                return asset === updated ? ["local", "remote-ssh:other"] : ["local"];
            if (atom === "connection") return { status: "ready", hostId: key, client };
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
        l00C: asset !== previous ? { M: "host", V: "connection" } : { VN: "host" },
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

test("direct and serialized preloads bind the same reviewed entries and observer", () => {
    const args = windowRpcArguments(undefined, "observer");
    const source = windowRpcSource(undefined, "observer");
    const [, , , , reviewed, , observe, profiles] = args;
    assert(reviewed?.length && profiles && observe);
    assert(source.includes(JSON.stringify(reviewed)));
    assert(source.includes(JSON.stringify(profiles)));
    assert(source.includes(observe.toString()));
    for (const [version, api] of fedoraWindowApis) {
        const entries = fedoraProfiles.filter((row) => row.version === version);
        assert.equal(entries.length, 1, version);
        const [entry] = entries;
        assert(entry && reviewed.includes(entry.renderer));
        assert.deepEqual(profiles[entry.renderer], api);
    }
});

for (const [version, api] of fedoraWindowApis) {
    test(`reviewed Fedora ${version} uses only the bound cache and retires stale modules`, async () => {
        const asset = "/assets/348410.fixture.js";
        const { registry, state } = nativeRegistry(asset);
        const ids: Readonly<Record<string, string>> = api.ids;
        const cached = Object.fromEntries(
            Object.entries(registry).map(([key, exports]) => {
                const id = ids[key] ?? key;
                return [id, { id, exports }];
            }),
        );
        const scripts = [{ src: "app://-" + asset }];
        const request = pageRpc(asset, "linux", scripts, registry, cached);
        let watch = "";
        const invoke = (input?: WindowRead) =>
            request(
                input,
                "owner",
                undefined,
                undefined,
                [asset],
                undefined,
                (_owner, _signal, _scope, _cache, sideId = "Ioto") => {
                    watch = sideId;
                },
                { [asset]: api },
            );
        const [host] = (await invoke()) as { client: string }[];
        assert(host?.client);
        assert.equal(watch, api.ids.Ioto ?? "Ioto");
        const read = () =>
            invoke({
                hostId: localHostId,
                client: host.client,
                method: "thread/loaded/list",
                params: { limit: 1 },
                timeoutMs: 2500,
            });
        assert.equal(await read(), "served");
        const route = api.ids.Dgwo ?? "Dgwo";
        const row = cached[route];
        assert(row);
        row.id = "other";
        await assert.rejects(read(), { message: nativeWindowIssue.modules });
        delete cached[route];
        await assert.rejects(read(), { message: nativeWindowIssue.modules });
        assert.equal(state.sends, 1);
    });
}

for (const asset of [updated, fedora, previous]) {
    test(`window RPC binds ${asset} to the original live client`, async () => {
        const { discover, read, state, controller } = fixture(asset);
        const [local] = await discover();
        assert.ok(local && local.hostId === "local");
        await assert.rejects(read(crypto.randomUUID()), { message: nativeWindowIssue.replaced });
        assert.equal(state.sends, 0);
        assert.equal(await read(local.client), "served");
        state.ready = false;
        await assert.rejects(read(local.client), { message: nativeWindowIssue.offline });
        state.ready = true;
        state.host = "remote-ssh:other";
        await assert.rejects(read(local.client), { message: nativeWindowIssue.offline });
        state.host = "local";
        controller.abort();
        await assert.rejects(read(local.client), { message: nativeWindowIssue.disconnected });
        assert.equal(state.sends, 1);
    });
}

test("window RPC rejects platform mismatches, discards stale readback and refuses an ambiguous document", async () => {
    await assert.rejects(fixture(fedora, "win32").discover(), {
        message: nativeWindowIssue.platform,
    });
    await assert.rejects(fixture(updated, "darwin").discover(), {
        message: nativeWindowIssue.platform,
    });
    const { discover, read, state, scripts } = fixture();
    const [local] = await discover();
    assert.ok(local);
    state.replace = true;
    await assert.rejects(read(local.client), { message: nativeWindowIssue.replaced });
    scripts.push({ src: `app://-${previous}` });
    await assert.rejects(discover(), { message: nativeWindowIssue.window });
    assert.equal(state.sends, 1);
});

for (const asset of [updated, fedora]) {
    test(`${asset} rejects mismatched clients, missing stop ownership and absent archive handlers`, async () => {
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
            { message: nativeWindowIssue.offline },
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
            JSON.stringify({ status: "rejected", message: nativeWindowIssue.archive }),
        );
        state.wrongLevel = true;
        await assert.rejects(read(local.client), { message: nativeWindowIssue.offline });
        assert.equal(state.sends, 0);
    });

    test(`a dispatcher changing scope during lookup cannot start a native request on ${asset}`, async () => {
        const { discover, read, state } = fixture(asset);
        const [host] = await discover();
        assert.ok(host);
        state.swapOnLookup = true;
        await assert.rejects(read(host.client), { message: nativeWindowIssue.replaced });
        assert.equal(state.sends, 0);
    });
}

function fedoraHosts() {
    const remote = "remote-ssh:fixture";
    const control = "remote-control:fixture";
    const registry = new Map([localHostId, remote, control].map((hostId) => [hostId, { hostId }]));
    const state = { disconnected: "", stale: "", swap: false, sends: [] as string[] };
    const scope = {
        get(atom: string, id: string) {
            if (atom === "catalog") return ["local", remote, control, "durable:private"];
            const client = registry.get(id);
            assert.ok(client);
            if (atom === "raw") return { client, status: "ready" };
            assert.equal(atom, "view");
            return {
                hostId: id,
                status: state.disconnected === id ? "disconnected" : "ready",
                client: state.stale === id ? { ...client } : client,
            };
        },
    };
    const binding = { scope, abortController: new AbortController() };
    const rpc = pageRpc(fedora, "linux", [{ src: "app://-" + fedora }], {
        iDH4: { l: () => binding },
        PhR6: { D: "catalog" },
        l00C: { M: "raw", V: "view" },
        Dgwo: {
            V: (_scope: object, id: string) => ({
                async sendRequest() {
                    state.sends.push(id);
                    if (state.swap) registry.set(id, { hostId: id });
                    return id;
                },
            }),
        },
    });
    const discover = async () => (await rpc()) as { hostId: string; client: string }[];
    const read = (id: string, client: string) =>
        rpc({
            hostId: hostId(id) ?? localHostId,
            client,
            method: "thread/loaded/list",
            params: {},
            timeoutMs: 1000,
        });
    return { remote, control, state, registry, discover, read };
}

test("Fedora pairs the native connection view with the bound client on each eligible host", async () => {
    const { remote, control, state, registry, discover, read } = fedoraHosts();
    const hosts = await discover();
    assert.equal(
        JSON.stringify(hosts.map((row) => row.hostId)),
        JSON.stringify(["local", remote, control]),
    );
    const [local, ssh, rc] = hosts;
    assert.ok(local && ssh && rc);
    assert.equal(new Set(hosts.map((row) => row.client)).size, 3);
    for (const row of hosts) assert.equal(await read(row.hostId, row.client), row.hostId);
    await assert.rejects(read(remote, local.client), { message: nativeWindowIssue.replaced });
    await assert.rejects(read(remote, ""), { message: nativeWindowIssue.unverified });
    state.disconnected = remote;
    assert.equal((await discover()).length, 2);
    await assert.rejects(read(remote, ssh.client), { message: nativeWindowIssue.offline });
    state.disconnected = "";
    state.stale = remote;
    await assert.rejects(read(remote, ssh.client), { message: nativeWindowIssue.offline });
    state.stale = "";
    registry.set(remote, { hostId: control });
    await assert.rejects(read(remote, ssh.client), { message: nativeWindowIssue.offline });
    assert.deepEqual(state.sends, ["local", remote, control]);
    state.swap = true;
    await assert.rejects(read(control, rc.client), { message: nativeWindowIssue.replaced });
    assert.notEqual((await discover()).find((h) => h.hostId === control)?.client, rc.client);
});

test("Fedora stops use the strict host, current binding, latest row and original native receipt set", async () => {
    const { registry, state } = nativeRegistry(fedora);
    const view = registry.iDH4.l?.();
    assert.ok(view);
    const stops = new Set<string>();
    let owner: string | null = "local";
    const get = view.scope.get;
    Object.assign(view.scope, {
        get(atom: string, key?: string) {
            if (atom === "owner") return owner;
            if (atom === "stops") return stops;
            if (atom === "latest")
                return {
                    latestTurnId: "turn",
                    latestTurnStatus: stops.size ? "interrupted" : "inProgress",
                };
            return get(atom, key);
        },
    });
    const rpc = pageRpc(fedora, "linux", [{ src: "app://-" + fedora }], {
        ...registry,
        Biv6: { s: "owner", hO: "latest" },
        bFv1: { P: "stops" },
    });
    let read: (() => { turn: string; stopped: boolean } | undefined) | undefined;
    await rpc(undefined, "test", (_owner, _signal, observe) => {
        read = () => observe("sample");
    });
    assert.ok(read);
    assert.equal(read()?.stopped, false);
    stops.add("turn");
    assert.equal(read()?.stopped, true);
    owner = null;
    assert.equal(read(), undefined);
    owner = "local";
    state.current = false;
    assert.equal(read(), undefined);
});

test("the updated Fedora renderer selects the current archive contract with a live owner", async () => {
    const { discover, request, state } = fixture(fedora);
    const [client] = await discover();
    assert.ok(client);
    const threadId = crypto.randomUUID();
    assert.ok(isThreadId(threadId));
    let invoked = 0;
    const result = await request(
        {
            kind: "archive",
            action: "prepare",
            active: false,
            interactive: true,
            accountId: "a",
            userId: "u",
            threadId,
            hostId: localHostId,
            client: client.client,
        },
        undefined,
        undefined,
        async (_load, _scope, _command, current, signal, modern) => {
            invoked++;
            assert.equal(modern, true);
            assert.equal(signal.aborted, false);
            assert.equal(current(), true);
            state.current = false;
            assert.equal(current(), false);
            return { status: "rejected", message: "retired" };
        },
    );
    assert.equal(invoked, 1);
    assert.deepEqual(result, { status: "rejected", message: "retired" });
});

test("a new renderer requires an exact compiled path, live Fedora platform and an unambiguous top document", async () => {
    const asset = "/assets/other.a7efc3543b.js";
    const scripts = [{ src: `app://-${asset}` }];
    const { registry } = nativeRegistry(asset);
    const discover = (platform: string, approved: readonly string[]) =>
        pageRpc(asset, platform, scripts, registry)(
            undefined,
            undefined,
            undefined,
            undefined,
            approved,
        );
    await assert.rejects(discover("linux", []), { message: nativeWindowIssue.window });
    await assert.rejects(discover("win32", [asset]), { message: nativeWindowIssue.platform });
    await assert.rejects(discover("linux", [`${asset}.js`]), { message: nativeWindowIssue.window });
    assert.ok(Array.isArray(await discover("linux", [asset])));
    scripts.push({ src: `app://-${fedora}` });
    await assert.rejects(discover("linux", [asset]), { message: nativeWindowIssue.window });
    await assert.rejects(fixture("/assets/348410.unknown.js", "linux").discover(), {
        message: nativeWindowIssue.renderer,
    });
});

test("a serialized RPC keeps the same native failure wire value while the interface switches", async (t) => {
    const before = getLocale();
    t.after(() => setLocale(before));
    const { read, state } = fixture();
    setLocale("en-US");
    const failure = await read("").catch((error: unknown) => error);
    assert.ok(failure && typeof failure === "object" && "message" in failure);
    assert.equal(failure.message, nativeWindowIssue.unverified);
    const feedback = diagnosticText(failure.message);
    assert.equal(readText(feedback), "The native connection hasn’t been verified yet.");
    setLocale("zh-CN");
    assert.equal(readText(feedback), "原生连接尚未核对");
    assert.equal(failure.message, nativeWindowIssue.unverified);
    assert.equal(state.sends, 0);
});
