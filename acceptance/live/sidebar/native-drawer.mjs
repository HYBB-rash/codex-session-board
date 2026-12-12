import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { mark, scriptModelResponse, seedIdentity, until } from "./native-composer-cdp.mjs";

const require = createRequire(import.meta.url);
const { windowRpc } = require("./dist/runtime/window-rpc.js");
const { connectBoard } = require("./dist/compat/client.js");

async function latestNativeTurn(client, threadId) {
    const { data } = await client.call(windowRpc, {
        hostId: "local",
        method: "thread/turns/list",
        params: { threadId, limit: 1, itemsView: "notLoaded", sortDirection: "desc" },
        timeoutMs: 8000,
    });
    return data[0];
}

async function verifyDrawerLogs(id) {
    const events = (await readFile("logs/runtime.jsonl", "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).event);
    for (const event of ["board-listening", "session-board-loaded"])
        assert.equal(events.filter((name) => name === event).length, 1, event);
    const routed = (await readFile("logs/desktop.log", "utf8"))
        .split("\n")
        .filter(
            (line) =>
                line.startsWith("[AppServerConnection] response_routed") &&
                line.includes(`conversationId=${id} `),
        );
    const starts = routed.filter((line) => line.includes("method=turn/start "));
    assert.equal(starts.length, 2, "one setup turn and one drawer turn");
    assert.ok(starts.every((line) => line.includes("errorCode=null")));
    assert.equal(routed.filter((line) => line.includes("method=turn/interrupt ")).length, 0);
}

function holdReply(prompt, reply) {
    const gate = Promise.withResolvers();
    scriptModelResponse(prompt, [
        async () => {
            await gate.promise;
            return {
                id: "drawer-completed",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: reply }],
            };
        },
    ]);
    return gate.resolve;
}

async function verifyDrawerTurn(client, id, start, exercise) {
    const prompt = "Keep this native turn running while testing the drawer";
    const reply = "Drawer test finished";
    const release = holdReply(prompt, reply);
    try {
        assert.equal(await start(prompt), id);
        await seedIdentity(client);
        const { request } = await connectBoard("state/session-board");
        const { instance, pid } = await request("/api/info");
        const card = async () =>
            (await request("/api/refresh", {})).sessions.find((row) => row.id === id);
        await until(async () => (await card())?.state === "in_progress", "running board session");
        const turn = await latestNativeTurn(client, id);
        assert.ok(turn.id && instance && pid);
        assert.equal(turn.status, "inProgress");
        await exercise(async () => {
            const info = await request("/api/info");
            assert.equal(info.instance, instance);
            assert.equal(info.pid, pid);
            const current = await latestNativeTurn(client, id);
            assert.equal(current.id, turn.id);
            assert.equal(current.status, "inProgress");
            assert.equal((await card())?.state, "in_progress");
        });
        release();
        await until(
            () => client.evaluate(`document.body.innerText.includes(${JSON.stringify(reply)})`),
            "original reply",
        );
        await until(async () => (await card())?.state === "review", "board returned to review");
        const completed = await latestNativeTurn(client, id);
        assert.equal(completed.id, turn.id);
        assert.equal(completed.status, "completed");
        await verifyDrawerLogs(id);
        mark("native-drawer-continuity", { id, turnId: turn.id, instance, pid });
    } finally {
        release();
    }
}

async function drawerSize(client, width, height) {
    await client.send("Page.bringToFront");
    await promisify(execFile)(
        "xdotool",
        ["getactivewindow", "windowsize", "--sync", String(width), String(height)],
        { timeout: 5000 },
    );
    await until(
        () => client.evaluate(`innerWidth === ${width} && innerHeight === ${height}`),
        "native drawer window resized",
    );
}

async function drawerCycle(client, actions, checkTurn, width, height) {
    const { clickControl, editor, taskRoot, boardRoot, pageRoot } = actions;
    const trigger = `${taskRoot}.getElementById('board-expand')`;
    const visible = `document.querySelector("${pageRoot}")?.checkVisibility({visibilityProperty:true})`;
    await drawerSize(client, width, height);
    assert.equal(await client.evaluate(`!${visible}`), true);
    await clickControl(client, trigger);
    await until(
        () => client.evaluate(`Boolean(${visible} && ${boardRoot}?.getElementById('board'))`),
        "board opened from the task sidebar",
    );
    const geometry = await client.evaluate(`(() => {
        const panel = document.querySelector("${pageRoot}");
        const rect = panel.getBoundingClientRect();
        window.drawerProbe.input.focus();
        return {
            top: rect.top, width: rect.width, height: rect.height,
            withinWindow: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
            frozen: document.activeElement !== window.drawerProbe.input,
        };
    })()`);
    assert.ok(geometry.withinWindow && geometry.width > 0 && geometry.height > 0);
    assert.ok(geometry.frozen);
    assert.ok(geometry.top > 0);
    for (const type of ["mousePressed", "mouseReleased"])
        await client.send("Input.dispatchMouseEvent", {
            type,
            x: width / 2,
            y: geometry.top / 2,
            button: "left",
            clickCount: 1,
        });
    await checkTurn();
    assert.ok(await client.evaluate(`Boolean(${visible})`), "outside click left the drawer open");
    await clickControl(client, `${boardRoot}.getElementById('board-collapse')`);
    await until(() => client.evaluate(`!${visible}`), "drawer returned to the native session");
    assert.ok(await client.evaluate(`${taskRoot}.activeElement === ${trigger}`));
    assert.ok(await client.evaluate(`window.drawerProbe.sidebar === ${taskRoot}.host`));
    assert.ok(await client.evaluate(`window.drawerProbe.input === ${editor}`));
    assert.equal(await client.evaluate(`${editor}.textContent`), "unsent drawer draft");
    await checkTurn();
    mark("native-drawer-cycle", { width, height, geometry });
}

export async function verifyDrawer(client, actions) {
    const { startOrdinary, sendOrdinary, visibleThread, editor, taskRoot } = actions;
    const id = await sendOrdinary(client, "Prepare a native drawer session");
    await verifyDrawerTurn(
        client,
        id,
        (prompt) => startOrdinary(client, prompt),
        async (checkTurn) => {
            await until(
                () =>
                    client.evaluate(
                        `Boolean(${taskRoot}?.getElementById('board-expand')?.checkVisibility())`,
                    ),
                "visible task sidebar launcher",
            );
            await client.evaluate(
                `window.drawerProbe = { input: ${editor}, sidebar: ${taskRoot}.host }; window.drawerProbe.input.focus()`,
            );
            await client.send("Input.insertText", { text: "unsent drawer draft" });
            for (const [width, height] of [
                [1024, 700],
                [1440, 920],
                [1180, 800],
            ]) {
                await drawerCycle(client, actions, checkTurn, width, height);
                assert.equal(await visibleThread(client), id);
            }
        },
    );
}
