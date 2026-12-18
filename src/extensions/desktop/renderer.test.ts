import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

test("the same packaged profile selects one loader, sidebar and RPC; ambiguity and the wrong platform never enable them", (t) => {
    const load = createRequire(__filename);
    for (const name of ["./fedora-profiles.js", "./renderer.js", "../../runtime/window-rpc.js"]) {
        const key = load.resolve(name);
        const cached = load.cache[key];
        delete load.cache[key];
        t.after(() => {
            if (cached) load.cache[key] = cached;
            else delete load.cache[key];
        });
    }
    const profile = {
        renderer: "/assets/new-loader.41fc6398ac.js",
        version: "26.3.5",
        rendererSha256: "a".repeat(64),
    };
    const sdk = load("./fedora-profiles.js");
    const shared = { ...profile, version: "26.3.6" };
    sdk.fedoraProfiles = [profile, shared];
    const { sidebarBuild, usesWindowRpc, recognizedEntry } = load(
        "./renderer.js",
    ) as typeof import("./renderer.js");
    const { windowRpcSource } = load(
        "../../runtime/window-rpc.js",
    ) as typeof import("../../runtime/window-rpc.js");
    const location = { origin: "app://-" };
    const window = { __officialPlatform: "linux", top: null as unknown };
    window.top = window;
    const entry = { src: location.origin + profile.renderer };
    const scripts = [entry];
    const document = { querySelectorAll: () => scripts };
    function url(src: string) {
        return { origin: location.origin, pathname: src.slice(location.origin.length) };
    }
    for (const [key, value] of Object.entries({ window, document, location, URL: url })) {
        const prior = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { value, configurable: true });
        t.after(() => {
            if (prior) Object.defineProperty(globalThis, key, prior);
            else Reflect.deleteProperty(globalThis, key);
        });
    }
    assert.equal(recognizedEntry(), entry);
    assert.equal(sidebarBuild(), "renderer:" + profile.rendererSha256);
    assert.equal(usesWindowRpc(), true);
    for (const conflict of [
        profile,
        { ...shared, rendererSha256: "b".repeat(64) },
        { ...shared, renderer: "/assets/different.js" },
    ]) {
        sdk.fedoraProfiles = [profile, conflict];
        assert.equal(sidebarBuild(), "ambiguous-renderer");
        assert.equal(usesWindowRpc(), false);
        assert.throws(recognizedEntry);
    }
    sdk.fedoraProfiles = [profile];
    assert.equal(sidebarBuild(), profile.version);
    assert.equal(usesWindowRpc(), true);
    assert(windowRpcSource().includes(JSON.stringify([profile.renderer])));
    scripts.push({ ...entry });
    assert.throws(recognizedEntry);
    assert.equal(usesWindowRpc(), false);
    scripts.pop();
    window.top = null;
    assert.throws(recognizedEntry);
    window.top = window;
    window.__officialPlatform = "win32";
    assert.equal(sidebarBuild(), "ambiguous-renderer");
    assert.equal(usesWindowRpc(), false);
});
