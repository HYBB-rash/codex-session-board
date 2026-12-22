import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { mark, until } from "./native-composer-cdp.mjs";

const { connectBoard } = createRequire(import.meta.url)("./dist/compat/client.js");

async function probeWatch(client, accountScope) {
    const roots = (await readdir("state/codex-home")).filter((name) =>
        name.startsWith("enhancer-tasks-v2-"),
    );
    assert.deepEqual(roots, [`enhancer-tasks-v2-${accountScope}`]);
    const file = `mode-${randomUUID()}.txt`;
    await client.call((file) => {
        window.modeWatch?.abort();
        window.modeWatch = new AbortController();
        window.modeReceipts = [];
        window.addEventListener(
            "message",
            ({ data, source, origin }) => {
                if (
                    source !== window ||
                    origin !== location.origin ||
                    data?.type !== "mcp-notification"
                )
                    return;
                if (
                    data.method === "fs/changed" &&
                    data.params.changedPaths.some((path) => path.endsWith(`/${file}`))
                )
                    window.modeReceipts.push(data.params.watchId);
            },
            { signal: window.modeWatch.signal },
        );
    }, file);
    await writeFile(`state/codex-home/${roots[0]}/${file}`, "probe", { flag: "wx" });
    await until(() => client.evaluate("window.modeReceipts.length"), "active native watch");
    await wait(1000);
    const receipts = await client.evaluate("window.modeWatch.abort(); window.modeReceipts");
    mark("mode-watch", receipts);
    assert.equal(receipts.length, 1);
    assert.ok(receipts[0]);
    return receipts[0];
}

async function ownership(client, request, id) {
    const { instance, pid } = await request("/api/info");
    const { sessions } = await request("/api/sessions");
    const cards = sessions.filter((card) => card.id === id);
    const surface = await client.call(() => {
        const nodes = document.querySelectorAll("[data-codex-enhancer-tasks]");
        return {
            count: nodes.length,
            anchor: nodes[0]?.getAttribute("data-codex-enhancer-main-watch"),
            current: JSON.parse(
                nodes[0]?.getAttribute("data-codex-enhancer-main-conversation") || "null",
            ),
        };
    });
    return {
        instance,
        pid,
        ...surface,
        cards: cards.length,
        state: cards[0]?.state,
        turn: cards[0]?.archiveTurnId,
    };
}

export async function observeModes(client, id, turn) {
    const { request } = await connectBoard("state/session-board");
    const snapshot = () => ownership(client, request, id);
    const active = await until(async () => {
        const row = await snapshot();
        return (
            row.current?.threadId === id && row.state === "in_progress" && row.turn === turn && row
        );
    }, "active native session and hydrated sidebar identity");
    assert.equal(active.count, 1);
    assert.equal(active.cards, 1);
    assert.equal(active.current.hostId, "local");
    assert.match(active.current.accountScope, /^[a-f0-9]{64}$/);
    assert.ok(active.instance && active.pid && active.anchor);
    const watch = await probeWatch(client, active.current.accountScope);
    mark("mode-service", active);
    return {
        async check(target) {
            if (target === "Enhancer")
                assert.equal(await probeWatch(client, active.current.accountScope), watch);
            assert.deepEqual(await snapshot(), active);
        },
        async completed() {
            assert.equal(await probeWatch(client, active.current.accountScope), watch);
            await until(async () => {
                assert.deepEqual(await snapshot(), { ...active, state: "review" });
                return true;
            }, "automatic completion while the native sidebar is visible");
            const lines = (await readFile("logs/runtime.jsonl", "utf8")).trim().split("\n");
            for (const event of ["board-listening", "session-board-loaded"])
                assert.equal(
                    lines.filter((line) => JSON.parse(line).event === event).length,
                    1,
                    event,
                );
        },
    };
}
