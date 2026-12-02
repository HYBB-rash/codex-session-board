import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createContext, Script } from "node:vm";

test("replacing the official bridge retires pending calls and the old renderer", async () => {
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
    });
    const hostListener = () => {};
    page.addEventListener("pagehide", hostListener);
    const context = createContext({ window: page, setTimeout, clearTimeout });
    const shim = new Script(readFileSync(join(__dirname, "../../official/inject.js"), "utf8"));
    const install = () => {
        shim.runInContext(context);
        const ipc = page.__officialRequire?.("electron").ipcRenderer;
        assert.ok(ipc);
        return ipc;
    };
    const first = install();
    try {
        const old = first.invoke("fixture:write");
        const rejected = assert.rejects(old);
        const second = install();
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
