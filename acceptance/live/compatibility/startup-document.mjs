import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";

const official = "app://-/index.html";
const page = (url) => url.split(/[?#]/, 1)[0];

function surface() {
    return {
        top: window.top === window,
        origin: location.origin,
        path: location.href.split(/[?#]/, 1)[0],
        document: document.URL.split(/[?#]/, 1)[0],
        ready: document.readyState,
        bridge: typeof window.electronBridge?.sendMessageFromView === "function",
    };
}

async function inspect(client, target) {
    const { targetInfo } = await client.send("Target.getTargetInfo");
    assert.equal(targetInfo.targetId, target.id, "different startup target");
    assert.equal(targetInfo.type, "page");
    const targetUrl = page(targetInfo.url);
    assert([official, "about:blank"].includes(targetUrl), "unexpected startup target");
    const {
        frameTree: { frame },
    } = await client.send("Page.getFrameTree");
    assert(!frame.parentId && frame.id, "expected a top-level renderer");
    const url = page(frame.url);
    assert([official, "about:blank"].includes(url), "unexpected startup frame");
    if (url === "about:blank" || targetUrl === "about:blank")
        return { frame: frame.id, wait: "initial-blank" };
    assert(frame.loaderId && frame.securityOrigin === "app://-", "invalid official frame origin");
    return { frame: frame.id, loader: frame.loaderId };
}

async function read(client) {
    const state = await client.call(surface);
    assert.equal(state.top, true, "unexpected child world");
    if (state.path === "about:blank" && state.document === state.path)
        return { wait: "initial-world" };
    assert.deepEqual(
        [state.origin, state.path, state.document],
        ["app://-", official, official],
        "unexpected main world",
    );
    if (state.ready === "loading") return { wait: "loading" };
    assert(
        ["interactive", "complete"].includes(state.ready) && state.bridge,
        "unready official preload",
    );
    return state;
}

export async function committed(client, target, deadline, delay = pause) {
    assert.equal(target.type, "page");
    assert.equal(page(target.url), official, "unverified official target");
    const waits = [];
    let id, loader;
    while (performance.now() < deadline) {
        const snapshot = await inspect(client, target);
        id ??= snapshot.frame;
        assert.equal(snapshot.frame, id, "startup frame replaced");
        loader ??= snapshot.loader;
        if (loader) assert.equal(snapshot.loader, loader, "startup loader replaced");
        const state = snapshot.wait ? snapshot : await read(client);
        if (!state.wait) {
            assert.deepEqual(await inspect(client, target), snapshot, "different startup document");
            return { target: target.id, ...snapshot, ...state, waits };
        }
        waits.push(state.wait);
        assert(waits.length < 450, "startup document never committed");
        await delay(40);
    }
    throw Error(`official target did not commit within its discovery deadline: ${waits.at(-1)}`);
}

export async function confirmDocument(client, target, proof) {
    const { frame, loader } = proof;
    assert.deepEqual(
        await inspect(client, target),
        { frame, loader },
        "official document changed during setup",
    );
}

export async function pinMainWorld(client, target, proof) {
    const contexts = new Map();
    const stop = client.onEvent((name, parameters) => {
        if (name === "Runtime.executionContextsCleared") contexts.clear();
        if (name === "Runtime.executionContextDestroyed")
            contexts.delete(parameters.executionContextId);
        if (name === "Runtime.executionContextCreated") {
            const { context } = parameters;
            if (context.auxData?.isDefault === true && context.auxData.frameId === proof.frame)
                contexts.set(context.id, context);
        }
    });
    try {
        await client.send("Runtime.enable");
        await confirmDocument(client, target, proof);
        assert.equal(contexts.size, 1, "ambiguous main execution context");
        const [main] = contexts.values();
        assert.equal(main.origin, proof.origin);
        assert(typeof main.uniqueId === "string" && main.uniqueId);
        client.pinWorld(main.uniqueId);
        const checked = await read(client);
        assert(!checked.wait, "uncommitted main world");
        await confirmDocument(client, target, proof);
        assert.equal(contexts.get(main.id), main, "main world replaced");
        assert.equal(contexts.size, 1);
        return main.uniqueId;
    } finally {
        stop();
    }
}
