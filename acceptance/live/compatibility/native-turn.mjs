import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { record } from "./trial.mjs";

async function sample({ threadId, renderer, kind }) {
    if (
        window !== window.top ||
        location.origin !== "app://-" ||
        window.__officialPlatform !== "linux"
    )
        throw Error("unverified native turn owner");
    const entries = [...document.querySelectorAll("script[type=module][src]")].filter((script) => {
        const url = new URL(script.src);
        return url.origin === location.origin && `webview${url.pathname}` === renderer;
    });
    if (entries.length !== 1) throw Error("ambiguous native turn renderer");
    const { c } = (await import(entries[0].src)).__webpack_require__;
    const cached = (id) => {
        if (!Object.hasOwn(c, id) || c[id].id !== id) throw Error(`lost native module: ${id}`);
        return c[id].exports;
    };
    const scoped = kind === "scoped-client";
    const binding = cached("iDH4")[scoped ? "l" : "lv"]();
    const { scope } = binding;
    const client = scope.get(cached("l00C")[scoped ? "M" : "VN"], "local");
    const threads = cached("Biv6");
    const hostId = scope.get(scoped ? threads.s : threads.qX, threadId);
    const row = scope.get(scoped ? threads.hO : threads.ok, { hostId, threadId });
    const stops = scope.get(cached("bFv1").P, threadId);
    if (!(stops instanceof Set)) throw Error("missing stop registry");
    const signal = binding.abortController.signal;
    const watch = window.__codexEnhancerLocalStop;
    return {
        threadId,
        hostId,
        turnId: row?.latestTurnId,
        status: row?.latestTurnStatus,
        connected: client?.status,
        watching:
            !signal.aborted &&
            watch?.source === signal &&
            watch.owner === window.__codexEnhancerStopOwner,
        stopped: stops.has(row?.latestTurnId),
        client: window.__codexEnhancerClients?.get(client?.client),
    };
}

export async function verifyNativeTurn(ui, connection, turn) {
    const { roles, rpc } = JSON.parse(readFileSync("/case.json", "utf8"));
    const observed = await ui.call(sample, {
        threadId: turn.threadId,
        renderer: roles.renderer,
        kind: rpc.kind,
    });
    record("native-turn", observed);
    assert.deepEqual(observed, {
        ...connection,
        ...turn,
        connected: "ready",
        watching: true,
        stopped: false,
    });
}
