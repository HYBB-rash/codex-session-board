import assert from "node:assert/strict";
import { test } from "node:test";
import { committed, confirmDocument } from "./startup-document.mjs";

const url = "app://-/index.html";
const target = { type: "page", id: "target", url: url + "?restoreLastRoute=1" };
const main = { id: "top", loaderId: "load", securityOrigin: "app://-", url };
const surface = {
    top: true,
    origin: "app://-",
    path: url,
    document: url,
    bridge: true,
    ready: "interactive",
};

function fixture(frames, worlds = [surface]) {
    const replies = { ...target, targetId: target.id };
    const read = (list) => (list.length > 1 ? list.shift() : list[0]);
    return {
        replies,
        send: async (name) => {
            if (name === "Target.getTargetInfo") return { targetInfo: replies };
            assert.equal(name, "Page.getFrameTree");
            return { frameTree: { frame: read(frames) } };
        },
        call: async () => read(worlds),
    };
}
const ready = (client) => committed(client, target, performance.now() + 1000, async () => {});

test("discovery may advertise the final URL while the same frame is still blank or loading", async () => {
    const client = fixture(
        [{ id: main.id, url: "about:blank" }, main],
        [
            { top: true, path: "about:blank", document: "about:blank" },
            { ...surface, ready: "loading" },
            surface,
        ],
    );
    const proof = await ready(client);
    assert.deepEqual(proof.waits, ["initial-blank", "initial-world", "loading"]);
    await confirmDocument(client, target, proof);
    client.replies.targetId = "other";
    await assert.rejects(confirmDocument(client, target, proof), /target/);
});

test("no fixture on an arbitrary document, different main world or uncommitted renderer", async () => {
    for (const frame of [
        { parentId: "host" },
        { loaderId: "" },
        { url: "app://-other/index.html" },
        { securityOrigin: "file://" },
    ])
        await assert.rejects(ready(fixture([{ ...main, ...frame }])));
    for (const altered of [
        { top: false },
        { origin: "null" },
        { bridge: false },
        { document: "file:///index.html" },
    ])
        await assert.rejects(ready(fixture([main], [{ ...surface, ...altered }])));
    await assert.rejects(
        ready(fixture([main, { ...main, loaderId: "another" }])),
        /startup document/,
    );
    await assert.rejects(committed(fixture([main]), target, performance.now() - 1), /deadline/);
});
