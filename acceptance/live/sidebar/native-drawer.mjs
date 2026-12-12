import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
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

async function turnResponses(id) {
    return (await readFile("logs/desktop.log", "utf8"))
        .split("\n")
        .filter(
            (line) =>
                line.startsWith("[AppServerConnection] response_routed") &&
                line.includes(`conversationId=${id} `),
        );
}

async function verifyDrawerLogs(id) {
    const events = (await readFile("logs/runtime.jsonl", "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).event);
    for (const event of ["board-listening", "session-board-loaded"])
        assert.equal(events.filter((name) => name === event).length, 1, event);
    const routed = await turnResponses(id);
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

function handlePosition(client, trigger) {
    return client.evaluate(`(() => {
        const button = ${trigger};
        const bar = window.drawerProbe.sidebar.closest('aside').getBoundingClientRect();
        const rect = button.getBoundingClientRect();
        return {
            rightGap: bar.right - rect.right,
            offset: rect.top + rect.height / 2 - bar.top - bar.height / 2,
        };
    })()`);
}

function boardView(client, boardRoot) {
    return client.evaluate(`(() => {
        const root = ${boardRoot};
        return {
            mounted: root === window.drawerProbe.board,
            query: root.getElementById('search').value,
            priority: root.getElementById('priority-sort').ariaPressed,
            help: root.querySelector('.board-help').open,
            scroll: root.getElementById('board-viewport').scrollLeft,
            focus: root.activeElement?.id ?? null,
        };
    })()`);
}

async function changeView(client, { clickControl, boardRoot }) {
    const button = (id) => `${boardRoot}.getElementById('${id}')`;
    await clickControl(client, button("priority-sort"));
    await clickControl(client, button("filter-toggle"));
    await until(
        () => client.evaluate(`${boardRoot}.activeElement?.id === 'search'`),
        "board search",
    );
    await client.send("Input.insertText", { text: "Prepare" });
    await client.evaluate(`{
        const root = ${boardRoot};
        window.drawerProbe.board = root;
        root.querySelector('.board-help').open = true;
        root.getElementById('board-viewport').scrollLeft = 48;
    }`);
    const view = await boardView(client, boardRoot);
    assert.equal(view.mounted, true);
    assert.equal(view.focus, "search");
    assert.equal(view.priority, "true");
    assert.equal(view.query, "Prepare");
    assert.ok(view.help && view.scroll > 0);
    return view;
}

async function nativeSearch(client, key) {
    for (const type of ["rawKeyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "k",
            code: "KeyK",
            modifiers: 2,
            windowsVirtualKeyCode: 75,
        });
    const search = `document.activeElement?.placeholder === "Search ChatGPT"`;
    await wait(500);
    if (!(await client.evaluate(search))) return false;
    await key(client, "Escape", 27);
    await until(() => client.evaluate(`!(${search})`), "native search dismissed");
    return true;
}

async function escapeDrawer(client, actions, id, visible) {
    const presses = [];
    for (let index = 0; index < 2; index++) {
        await actions.key(client, "Escape", 27);
        await wait(500);
        const open = await client.evaluate(`Boolean(${visible})`);
        const turn = await latestNativeTurn(client, id);
        presses.push({ open, turnId: turn.id, status: turn.status });
        if (!open || turn.status !== "inProgress") break;
    }
    const interrupts = (await turnResponses(id)).filter((line) =>
        line.includes("method=turn/interrupt "),
    ).length;
    mark("drawer-escape", { id, presses, interrupts });
    return { interrupts, closed: !presses[0].open };
}

async function reopenDrawer(client, actions, id) {
    const { taskRoot, boardRoot, pageRoot, clickControl } = actions;
    const trigger = `${taskRoot}.getElementById('board-expand')`;
    const visible = `document.querySelector("${pageRoot}")?.checkVisibility({visibilityProperty:true})`;
    async function open() {
        await clickControl(client, trigger);
        await until(
            () =>
                client.evaluate(
                    `Boolean(${visible} && ${boardRoot}?.querySelector('.card[data-id="${id}"]'))`,
                ),
            "running card in drawer",
        );
    }
    await drawerSize(client, 1024, 700);
    assert.ok(await nativeSearch(client, actions.key), "native search control without the drawer");
    await open();
    const expected = await changeView(client, actions);
    await clickControl(client, `${boardRoot}.getElementById('board-collapse')`);
    await until(() => client.evaluate(`!${visible}`), "collapsed drawer");
    const retained = await client.evaluate(`window.drawerProbe.board.host.isConnected`);
    await open();
    const actual = await boardView(client, boardRoot);
    mark("drawer-return", { retained, expected, actual });
    return { retained, expected, actual, visible, trigger };
}

async function verifyContract(client, actions, id, checkTurn, positions) {
    const { retained, expected, actual, visible, trigger } = await reopenDrawer(
        client,
        actions,
        id,
    );
    await checkTurn();
    const search = await nativeSearch(client, actions.key);
    mark("drawer-shortcut", { search });
    assert.ok(await client.evaluate(`Boolean(${visible})`), "drawer lost to native search");
    await checkTurn();
    const dismissal = await escapeDrawer(client, actions, id, visible);
    const aligned = positions.every(
        ({ rightGap, offset }) => Math.abs(rightGap) <= 2 && Math.abs(offset) <= 2,
    );
    const returned = await client.evaluate(`${actions.taskRoot}.activeElement === ${trigger}`);
    assert.deepEqual(
        { aligned, retained, view: actual, search, ...dismissal, returned },
        {
            aligned: true,
            retained: true,
            view: expected,
            search: false,
            closed: true,
            interrupts: 0,
            returned: true,
        },
    );
    await checkTurn();
}

async function drawerCycle(client, actions, checkTurn, width, height) {
    const { clickControl, editor, taskRoot, boardRoot, pageRoot } = actions;
    const trigger = `${taskRoot}.getElementById('board-expand')`;
    const visible = `document.querySelector("${pageRoot}")?.checkVisibility({visibilityProperty:true})`;
    await drawerSize(client, width, height);
    assert.equal(await client.evaluate(`!${visible}`), true);
    const position = await handlePosition(client, trigger);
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
    mark("native-drawer-cycle", { width, height, geometry, position });
    return position;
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
            const positions = [];
            for (const [width, height] of [
                [1024, 700],
                [1440, 920],
                [1180, 800],
            ]) {
                positions.push(await drawerCycle(client, actions, checkTurn, width, height));
                assert.equal(await visibleThread(client), id);
            }
            if (process.env.DRAWER_LIVE === "contract")
                await verifyContract(client, actions, id, checkTurn, positions);
        },
    );
}
