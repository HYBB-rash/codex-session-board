import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { connect, mark, model, seedIdentity, targets, until } from "./native-composer-cdp.mjs";

const require = createRequire(import.meta.url);
const { connectBoard } = require("./dist/compat/client.js");
const { windowRpc } = require("./dist/runtime/window-rpc.js");
assert.equal(process.cwd(), "/tmp/test-home/runtime");
const client = connect(await until(async () => (await targets())[0], "Desktop window"));

async function observeFile(generation) {
    await seedIdentity(client);
    const { request } = await connectBoard("state/session-board");
    const { accountScope } = await until(async () => {
        const current = await request("/api/sessions");
        return current.health.connected && current.health.scanComplete && current;
    }, "background scan with the board closed");
    assert.match(accountScope, /^[a-f0-9]{64}$/);
    const stores = (await readdir("state/codex-home")).filter((name) =>
        name.startsWith("enhancer-tasks-v2-"),
    );
    assert.deepEqual(stores, [`enhancer-tasks-v2-${accountScope}`]);
    const file = `${randomUUID()}.txt`;
    await client.call((name) => {
        window.watchReceipts = [];
        window.addEventListener("message", ({ source, origin, data }) => {
            if (source !== window || origin !== location.origin) return;
            if (data?.type !== "mcp-notification" || data.method !== "fs/changed") return;
            if (data.params.changedPaths.some((path) => path.endsWith(`/${name}`)))
                window.watchReceipts.push(data.params.watchId);
        });
    }, file);
    await writeFile(`state/codex-home/${stores[0]}/${file}`, "probe", { flag: "wx" });
    await until(() => client.evaluate("window.watchReceipts.length"), "native file delivery");
    await wait(1000);
    const ids = await client.evaluate("window.watchReceipts");
    mark("native-watch", { generation, ids });
    assert.equal(ids.length, 1, "each marker must reach exactly one live subscription");
    assert.ok(ids[0]);
    return ids[0];
}

try {
    await client.send("Page.enable");
    const observed = new Set();
    let previous;
    for (let generation = 0; generation <= 4; generation++) {
        if (generation) {
            await client.send("Page.reload", { ignoreCache: true });
            await until(() => client.evaluate("!window.watchReceipts"), "new document");
        }
        const id = await observeFile(generation);
        assert.ok(!observed.has(id), "the new document must own its own watch");
        observed.add(id);
        const hosts = await client.call(windowRpc);
        const current = hosts.find((host) => host.hostId === "local");
        assert.ok(current?.client);
        if (previous) {
            const read = { method: "thread/loaded/list", params: { limit: 1 }, timeoutMs: 2500 };
            await assert.rejects(
                client.call(windowRpc, { ...read, ...previous }),
                /原生连接已更换/,
            );
            assert.ok(Array.isArray((await client.call(windowRpc, { ...read, ...current })).data));
        }
        previous = current;
    }
} finally {
    client.close();
    model.close();
    model.closeAllConnections();
}
