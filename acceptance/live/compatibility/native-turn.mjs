import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { record } from "./trial.mjs";

async function sample({ threadId, renderer, kind, aliases }) {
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
    const cached = (key) => {
        const id = aliases?.[key] ?? key;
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

export function requireTurnBinding(observed, connection, turn) {
    assert.equal(
        observed.watching,
        true,
        "未核实当前连接的原生停止观察器；菜单维修不能授权变更停止策略",
    );
    const expected = { ...connection, ...turn, connected: "ready", watching: true, stopped: false };
    const mismatch = Object.keys(expected).filter((key) => expected[key] !== observed[key]);
    assert.deepEqual(observed, expected, `原生窗口与 RPC 轮次读回不一致：${mismatch.join("、")}`);
}

export async function verifyNativeTurn(ui, connection, turn) {
    const { roles, rpc } = JSON.parse(readFileSync("/case.json", "utf8"));
    const observed = await ui.call(sample, {
        threadId: turn.threadId,
        renderer: roles.renderer,
        kind: rpc.kind,
        aliases: rpc.aliases,
    });
    record("native-turn", observed);
    requireTurnBinding(observed, connection, turn);
}
