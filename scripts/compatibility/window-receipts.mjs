import assert from "node:assert/strict";
import { verifyRpcCache } from "./rpc-contract.mjs";

function processIdentity(values) {
    const [listener] = values("verified-listener", 1);
    assert(Number.isInteger(listener.attempts) && listener.attempts >= 1 && listener.attempts <= 6);
    const [host] = values("official-host", 1);
    assert.equal(host.binary, "/usr/lib/chatgpt/ChatGPT");
    assert(Number.isInteger(host.pid) && host.pid > 1);
    assert(Number.isInteger(host.port) && host.port > 0 && host.port <= 65535);
    for (const field of ["created", "inode", "device"]) assert.match(host[field], /^[1-9]\d*$/);
    assert.match(host.portFile, /^[\da-f]{64}$/);
}

function drawerEvents(events) {
    const drawers = events.filter(
        ({ phase }) => phase === "before-drawer" || phase === "after-drawer",
    );
    assert.equal(drawers.length, 8);
    let last = 0;
    for (const [index, { phase, time, value }] of drawers.entries()) {
        const open = index % 2 === 1;
        assert.equal(phase, open ? "after-drawer" : "before-drawer");
        assert(Number.isSafeInteger(time) && time >= last);
        assert.equal(value.platform, "linux");
        assert.equal(value.visible, "visible");
        for (const name of ["bridge", "installed", "mounted", "commands"])
            assert.equal(value[name], true, name);
        assert.equal(value.drawer, open);
        assert.equal(value.expanded, String(open));
        if (open) {
            const clicks = value.events.filter(
                ({ id, type, at }) =>
                    id === "board-expand" && type === "click" && at >= last && at <= time,
            );
            assert.equal(clicks.length, 1, "missing or duplicate drawer click");
            assert.equal(clicks[0].trusted, true);
        }
        last = time;
    }
}

function nativeReceipts(values, { before, visits, searchShortcut, shortcutOwnership }) {
    assert.deepEqual(values("turn", 1), [before]);
    assert.deepEqual(values("intact", 12), visits);
    assert.deepEqual(
        values("shortcut", 3),
        searchShortcut.map((visible) => ({ visible, expected: visible })),
    );
    assert.deepEqual(
        values("shortcut-ownership", 3),
        shortcutOwnership.map(([before, after]) => ({ before, after })),
    );
    const [responses] = values("native-receipts", 1);
    assert.equal(responses.length, 1);
    const [line] = responses;
    assert(line.includes("response_routed") && line.includes(`conversationId=${before.threadId} `));
    assert(line.includes("method=turn/start ") && !line.includes("method=turn/interrupt"));
}

export function verifyWindowReceipts(stdout, result, rpm, rpc) {
    const events = stdout
        .split("\n")
        .filter((x) => x.startsWith('{"phase":"'))
        .map((x) => JSON.parse(x));
    const values = (key, count) => {
        const matches = events.filter((x) => x.phase === key);
        assert.equal(matches.length, count, `expected ${count} ${key} receipt(s)`);
        return matches.map((x) => x.value);
    };
    assert.equal(rpm.name, `chatgpt-${result.version}-1.x86_64`);
    assert.match(rpm.headerSha256, /^[0-9a-f]{64}$/);
    assert.match(rpm.payloadSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(values("runtime-rpm", 1), [rpm]);
    verifyRpcCache(rpc, values("rpc-cache", 1)[0]);
    processIdentity(values);
    const cleanup = ["releaseObject"];
    if (result.continuity) {
        nativeReceipts(values, result.continuity);
        drawerEvents(events);
        cleanup.push("release", "complete");
    } else {
        for (const phase of ["turn", "intact", "shortcut", "after-drawer", "native-receipts"])
            values(phase, 0);
    }
    cleanup.push(
        "releaseObject",
        "abort",
        "drained",
        "remove",
        "stop",
        "releaseObject",
        "document",
        "client",
        "close",
        "disconnect",
        "stopModel",
    );
    assert.deepEqual(
        values("cleanup", cleanup.length),
        cleanup.map((name) => ({ name, success: true })),
    );
    assert.deepEqual(values("lifecycle", 1), [result.lifecycle]);
    assert.equal(events.at(-1)?.phase, "result");
}
