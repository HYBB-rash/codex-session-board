import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { isThreadId, localHostId } from "../extensions/desktop/identity.js";
import type { WindowStopRead } from "./board/window-stop.js";
import { bindWindowStop } from "./window-stop-marker.js";

const id = "00000000-0000-4000-8000-000000000001";
const probe: WindowStopRead = {
    kind: "read-user-stop",
    client: "owner",
    clickedAt: 42,
    threadId: isThreadId(id) ? id : assert.fail(),
    turnId: "turn",
    hostId: localHostId,
};

function fixture() {
    const state = {
        client: probe.client,
        turn: probe.turnId,
        status: "inProgress",
        stopped: false,
    };
    const markers = [{ getAttribute: () => id }];
    const button = { closest: () => button, querySelectorAll: () => markers };
    type Listener = (event: unknown) => void;
    const events = new Map<string, Listener>();
    const window: {
        __codexEnhancerLocalStop?: Window["__codexEnhancerLocalStop"];
        addEventListener(
            name: string,
            listener: Listener,
            options: { capture?: boolean; passive?: boolean },
        ): void;
        removeEventListener(name: string, listener: Listener): void;
    } = {
        addEventListener(name, listener, options) {
            assert.equal(events.has(name), false);
            if (name === "click")
                assert.deepEqual({ ...options }, { capture: true, passive: true });
            events.set(name, listener);
        },
        removeEventListener(name, listener) {
            if (events.get(name) === listener) events.delete(name);
        },
    };
    const install = runInNewContext(`(${bindWindowStop.toString()})`, {
        window,
        HTMLButtonElement: { [Symbol.hasInstance]: (node: unknown) => node === button },
    }) as typeof bindWindowStop;
    const controller = new AbortController();
    const bind = (owner: string) =>
        install(owner, controller.signal, (thread) => (thread === id ? state : undefined));
    bind("first");
    const read = () => window.__codexEnhancerLocalStop?.read(probe);
    const click = (isTrusted = true, timeStamp = 42) =>
        events.get("click")?.({ isTrusted, timeStamp, composedPath: () => [button] });
    return { click, read, bind, state, events, markers, controller };
}

test("a native click captures the active turn synchronously before passive interruption readback", () => {
    const { click, read, state } = fixture();
    click();
    assert.equal(read(), "running");
    state.status = "interrupted";
    assert.equal(read(), "interrupted");
    state.stopped = true;
    assert.equal(read(), "user-stop");
});

for (const problem of [
    "scripted",
    "ambiguous",
    "stale marker",
    "late click",
    "timestamp",
    "turn",
    "client",
    "failure",
]) {
    test(`native interruption stays unattributed with ${problem}`, () => {
        const { click, read, state, markers } = fixture();
        if (problem === "ambiguous") markers.push({ getAttribute: () => id });
        if (problem === "stale marker") state.stopped = true;
        if (problem === "late click") state.status = "interrupted";
        click(problem !== "scripted", problem === "timestamp" ? 41 : 42);
        if (problem === "turn") state.turn = "another";
        if (problem === "client") state.client = "another";
        state.stopped = true;
        state.status = problem === "failure" ? "failed" : "interrupted";
        assert.equal(read(), undefined);
    });
}

test("window reentry, pagehide and teardown retire the old observer", () => {
    const { click, read, bind, events, controller } = fixture();
    click();
    bind("first");
    assert.equal(read(), "running");
    bind("next");
    assert.equal(read(), undefined);
    click();
    assert.equal(read(), "running");
    events.get("pagehide")?.({});
    assert.equal(events.size, 0);
    assert.equal(read(), undefined);
    bind("last");
    assert.equal(events.size, 2);
    controller.abort();
    bind("expired");
    assert.equal(events.size, 0);
});
