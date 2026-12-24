import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import {
    captureWindow,
    holdModelResponse,
    mark,
    scriptModelResponse,
    seedIdentity,
    until,
} from "./native-composer-cdp.mjs";
import { observeModes } from "./native-mode-service.mjs";
import { selectMode } from "./native-modes.mjs";
import { withPeerAppServer } from "./native-peer.mjs";

const { windowRpc } = createRequire(import.meta.url)("./dist/runtime/window-rpc.js");

async function turnReader(client, threadId) {
    const hosts = await client.call(windowRpc);
    const local = hosts.find(({ hostId }) => hostId === "local");
    assert.ok(local?.client);
    return async () => {
        const { data } = await client.call(windowRpc, {
            ...local,
            method: "thread/turns/list",
            params: { threadId, limit: 1, itemsView: "notLoaded", sortDirection: "desc" },
            timeoutMs: 8000,
        });
        return data[0];
    };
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

export async function verifyTurnTraffic(id, expectedStarts) {
    const routed = await turnResponses(id);
    const starts = routed.filter((line) => line.includes("method=turn/start "));
    assert.equal(starts.length, expectedStarts, "unexpected native turn submissions");
    assert.ok(starts.every((line) => line.includes("errorCode=null")));
    const interrupts = routed.filter((line) => line.includes("method=turn/interrupt "));
    assert.equal(interrupts.length, 0);
    return { starts: starts.length, interrupts: interrupts.length };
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
        const readTurn = await turnReader(client, id);
        const turn = await readTurn();
        assert.ok(turn.id);
        assert.equal(turn.status, "inProgress");
        const service = await observeModes(client, id, turn.id);
        await exercise(async () => {
            await service.check("Enhancer");
            const current = await readTurn();
            assert.equal(current.id, turn.id);
            assert.equal(current.status, "inProgress");
        }, readTurn);
        release();
        await until(
            () => client.evaluate(`document.body.innerText.includes(${JSON.stringify(reply)})`),
            "original reply",
        );
        await service.completed();
        const completed = await readTurn();
        assert.equal(completed.id, turn.id);
        assert.equal(completed.status, "completed");
        const traffic = await verifyTurnTraffic(id, 2);
        mark("native-drawer-continuity", {
            id,
            turnId: turn.id,
            status: completed.status,
            ...traffic,
        });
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
    await client.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
    );
}

function handlePosition(client, trigger) {
    return client.evaluate(`(() => {
        const button = ${trigger};
        const bar = window.drawerProbe.sidebar.closest('aside').getBoundingClientRect();
        const rect = button.getBoundingClientRect();
        const root = button.getRootNode();
        const y = rect.top + rect.height / 2;
        const hits = Array.from({ length: Math.floor(rect.width) }, (_, x) =>
            root.elementFromPoint(rect.left + x + .5, y) === button);
        return {
            hit: rect.width >= 14 && hits.every(Boolean),
            rightGap: rect.left - bar.right,
            y, offset: y - innerHeight * .36,
        };
    })()`);
}

function boardView(client, boardRoot) {
    return until(
        () =>
            client.evaluate(`(() => {
            const root = ${boardRoot};
            const column = root.querySelector('#column-review .cards');
            if (column.querySelectorAll('.card').length < 6) return null;
            return {
                mounted: root === window.drawerProbe.board,
                query: root.getElementById('search').value,
                direction: root.querySelector("#column-review .column-sort").value,
                help: root.querySelector('.board-help').open,
                scroll: root.getElementById('board-viewport').scrollLeft,
                vertical: column.scrollTop,
                focus: root.activeElement?.id ?? null,
            };
        })()`),
        "six review cards present when measuring the drawer",
    );
}

export async function reverseReviewSort(client, root, click) {
    const trigger = `${root}.querySelector('#column-review .column-sort')`;
    const previous = await client.evaluate(`${trigger}.value`);
    const direction = previous === "desc" ? "asc" : "desc";
    await click(trigger);
    const option = `${root}.querySelector('#sort-review:popover-open [data-direction="${direction}"]')`;
    await until(() => client.evaluate(`!!${option}`), "review sort options");
    await click(option);
    await until(
        () => client.evaluate(`!${trigger}.disabled && ${trigger}.value === "${direction}"`),
        "changed review time order",
    );
    return direction;
}

async function changeView(client, { clickControl, boardRoot }) {
    const button = (id) => `${boardRoot}.getElementById('${id}')`;
    const direction = await reverseReviewSort(client, boardRoot, (item) =>
        clickControl(client, item),
    );
    await clickControl(client, button("filter-toggle"));
    await until(
        () => client.evaluate(`${boardRoot}.activeElement?.id === 'search'`),
        "board search",
    );
    await client.send("Input.insertText", { text: "Prepare" });
    await until(
        () => client.evaluate(`${boardRoot}.querySelectorAll('#column-review .card').length >= 6`),
        "scrollable review column",
    );
    await client.evaluate(`{
        const root = ${boardRoot};
        window.drawerProbe.board = root;
        root.querySelector('.board-help').open = true;
        root.getElementById('board-viewport').scrollLeft = 48;
        root.querySelector('#column-review .cards').scrollTop = 135;
    }`);
    const view = await boardView(client, boardRoot);
    assert.equal(view.mounted, true);
    assert.equal(view.focus, "search");
    assert.equal(view.direction, direction);
    assert.equal(view.query, "Prepare");
    assert.ok(view.help && view.scroll > 0 && view.vertical > 0);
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

async function heldEscape(client) {
    for (const [type, autoRepeat] of [
        ["rawKeyDown", false],
        ["rawKeyDown", true],
        ["rawKeyDown", true],
        ["keyUp", false],
    ]) {
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "Escape",
            code: "Escape",
            windowsVirtualKeyCode: 27,
            autoRepeat,
        });
    }
}

async function verifyBoardInput(client, { key, boardRoot, clickControl }) {
    const search = `${boardRoot}.getElementById('search')`;
    await clickControl(client, `${boardRoot}.getElementById('filter-toggle')`);
    await until(() => client.evaluate(`${boardRoot}.activeElement === ${search}`), "board input");
    await client.send("Input.insertText", { text: "Prepare" });
    await client.evaluate(`${search}.select()`);
    const chord = async (key, code, windowsVirtualKeyCode) => {
        for (const type of ["rawKeyDown", "keyUp"])
            await client.send("Input.dispatchKeyEvent", {
                type,
                key,
                code,
                modifiers: 2,
                windowsVirtualKeyCode,
            });
    };
    await chord("c", "KeyC", 67);
    await key(client, "End", 35);
    await chord("v", "KeyV", 86);
    await until(
        () => client.evaluate(`${search}.value === 'PreparePrepare'`),
        "copy and paste stayed inside the drawer",
    );
    await chord("Enter", "Enter", 13);
    await chord("n", "KeyN", 78);
    await chord("b", "KeyB", 66);
    assert.equal(await client.evaluate(`${boardRoot}.activeElement === ${search}`), true);
}

async function closeSidebarPicker(client, actions) {
    const { taskRoot, clickControl, key } = actions;
    const trigger = `${taskRoot}.getElementById('sidebar-project-scope')`;
    await until(
        () => client.evaluate(`${trigger}?.checkVisibility({visibilityProperty:true})`),
        "visible sidebar picker",
    );
    await clickControl(client, trigger);
    await until(
        () => client.evaluate(`!!${taskRoot}.querySelector(':popover-open')`),
        "expanded project menu",
    );
    await heldEscape(client);
    await until(
        () =>
            client.evaluate(
                `!${taskRoot}.querySelector(':popover-open') && ${taskRoot}.activeElement === ${trigger}`,
            ),
        "one Escape closed only the sidebar picker",
    );
    await key(client, "Escape", 27);
    await wait(350);
}

async function verifyKeyboard(client, actions, id, checkTurn, readTurn) {
    const { taskRoot, boardRoot, pageRoot, key, clickControl, visibleThread } = actions;
    const trigger = `${taskRoot}.getElementById('board-expand')`;
    const visible = `document.querySelector("${pageRoot}")?.checkVisibility({visibilityProperty:true})`;
    await closeSidebarPicker(client, actions);
    const afterPicker = await readTurn();
    mark("sidebar-picker-escape", { id, turn: afterPicker.id, status: afterPicker.status });
    assert.equal(afterPicker.status, "inProgress", "holding Escape in the sidebar armed a stop");
    await checkTurn();
    assert.equal(
        await nativeSearch(client, key),
        true,
        "native search before covering the session",
    );
    await clickControl(client, trigger);
    await until(
        () => client.evaluate(`${visible} && !!${boardRoot}?.getElementById('board')`),
        "drawer owns the window",
    );
    assert.equal(await nativeSearch(client, key), false, "search leaked through the board");
    await verifyBoardInput(client, actions);
    await checkTurn();
    assert.equal(await client.evaluate(`Boolean(${visible})`), true);
    const running = await readTurn();
    await heldEscape(client);
    await until(
        () => client.evaluate(`!${visible} && ${taskRoot}.activeElement === ${trigger}`),
        "one Escape closed the drawer and returned focus",
    );
    await key(client, "Escape", 27);
    await wait(350);
    assert.equal((await readTurn()).id, running.id);
    assert.equal((await readTurn()).status, "inProgress", "the covered Escape armed an interrupt");
    await checkTurn();
    assert.equal(await visibleThread(client), id);
    assert.equal(
        await client.evaluate("window.drawerProbe.input.textContent"),
        "unsent drawer draft",
    );
    const traffic = await verifyTurnTraffic(id, 2);
    assert.equal(await nativeSearch(client, key), true, "native search restored after closing");
    mark("keyboard-boundary", {
        id,
        turn: running.id,
        search: [true, false, true],
        repeats: 2,
        ...traffic,
        status: running.status,
    });
}

async function verifyRestoredStop(client, { visibleThread, startOrdinary, key }) {
    await client.button("New chat");
    await until(async () => (await visibleThread(client)) === null, "fresh native stop control");
    const prompt = "stop this separate test turn using the official Escape shortcut";
    holdModelResponse(prompt);
    const id = await startOrdinary(client, prompt);
    const readTurn = await turnReader(client, id);
    const running = await readTurn();
    assert.equal(running.status, "inProgress");
    await key(client, "Escape", 27);
    await wait(300);
    assert.equal((await readTurn()).status, "inProgress");
    await key(client, "Escape", 27);
    const stopped = await until(async () => {
        const turn = await readTurn();
        return turn.status === "interrupted" && turn;
    }, "intentional stop on the official surface");
    assert.equal(stopped.id, running.id);
    const responses = await turnResponses(id);
    assert.equal(responses.filter((line) => line.includes("method=turn/start ")).length, 1);
    const interrupts = responses.filter((line) => line.includes("method=turn/interrupt "));
    assert.equal(interrupts.length, 1);
    assert.match(interrupts[0], /errorCode=null/);
    mark("native-stop-control", {
        id,
        turn: stopped.id,
        status: stopped.status,
        interrupts: interrupts.length,
    });
}

async function escapeDrawer(client, actions, id, visible, readTurn) {
    const presses = [];
    for (let index = 0; index < 2; index++) {
        await actions.key(client, "Escape", 27);
        await wait(500);
        const open = await client.evaluate(`Boolean(${visible})`);
        const turn = await readTurn();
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

async function checkReentry(client, actions, expected, trigger, visible) {
    const controls = { ...actions, enhanced: true };
    await actions.nativeSidebarReplacement(client);
    for (const target of ["Codex", "ChatGPT Work"]) {
        await selectMode(client, target, controls, false);
        assert.equal(
            await client.evaluate(`Boolean(${visible} || ${trigger}.checkVisibility())`),
            false,
        );
        await selectMode(client, "Enhancer", controls, true);
        await selectMode(client, "Enhancer", controls, false);
        assert.equal(await client.evaluate(`Boolean(${visible})`), false);
        await until(async () => {
            const { rightGap, offset, hit } = await handlePosition(client, trigger);
            return hit && Math.abs(rightGap) <= 2 && Math.abs(offset) <= 2;
        }, "fixed launcher after re-entry");
        await actions.clickControl(client, trigger);
        await until(() => client.evaluate(`!!${visible}`), "reopen after mode change");
        const view = await boardView(client, actions.boardRoot);
        mark("drawer-mode-reentry", { target, view });
        assert.deepEqual(view, expected);
        assert.equal(
            await client.evaluate(
                `window.drawerProbe.input === ${actions.editor} && ${actions.editor}.textContent`,
            ),
            "unsent drawer draft",
        );
        await actions.key(client, "Escape", 27);
        await until(() => client.evaluate(`!${visible}`), "drawer closed after re-entry");
    }
}

async function prepareColumn() {
    await withPeerAppServer(async ({ request, completeTurn }) => {
        for (const title of [
            "Prepare project notes",
            "Prepare a release",
            "Prepare a review",
            "Prepare a new workspace",
            "Prepare a test run",
            "Prepare a deployment",
        ]) {
            const { thread } = await request("thread/start", { cwd: process.cwd() });
            await completeTurn(thread.id, title);
            await request("thread/name/set", { threadId: thread.id, name: title });
        }
    });
}

async function verifyContract(client, actions, id, checkTurn, positions, readTurn) {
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
    assert.deepEqual(await boardView(client, actions.boardRoot), expected);
    const dismissal = await escapeDrawer(client, actions, id, visible, readTurn);
    const aligned = positions.every(
        ({ rightGap, offset, hit }) => hit && Math.abs(rightGap) <= 2 && Math.abs(offset) <= 2,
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
    await checkReentry(client, actions, expected, trigger, visible);
    await checkTurn();
}

async function drawerCycle(client, actions, checkTurn, width, height) {
    const { clickControl, editor, taskRoot, boardRoot, pageRoot } = actions;
    const trigger = `${taskRoot}.getElementById('board-expand')`;
    const visible = `document.querySelector("${pageRoot}")?.checkVisibility({visibilityProperty:true})`;
    await drawerSize(client, width, height);
    assert.equal(await client.evaluate(`!${visible}`), true);
    const position = await handlePosition(client, trigger);
    assert.ok(position.hit && Math.abs(position.rightGap) <= 2 && Math.abs(position.offset) <= 2);
    await captureWindow(client, `sidebar-${width}`);
    await clickControl(client, trigger);
    await until(
        () => client.evaluate(`Boolean(${visible} && ${boardRoot}?.getElementById('board'))`),
        "board opened from the task sidebar",
    );
    const geometry = await client.evaluate(`(async () => {
        const panel = document.querySelector("${pageRoot}");
        await Promise.all(panel.getAnimations().map(animation => animation.finished));
        const rect = panel.getBoundingClientRect();
        const close = ${boardRoot}.getElementById('board-collapse');
        const handle = close.getBoundingClientRect();
        const y = handle.top + handle.height / 2;
        const accessible = [.15, .5, .85].every(ratio =>
            close.getRootNode().elementFromPoint(handle.left + handle.width * ratio, y) === close);
        window.drawerProbe.input.focus();
        return {
            accessible, closeGap: rect.left + panel.clientWidth - handle.right, closeOffset: y - ${position.y},
            top: rect.top, width: rect.width, height: rect.height,
            withinWindow: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
            frozen: document.activeElement !== window.drawerProbe.input,
        };
    })()`);
    assert.ok(geometry.withinWindow && geometry.width > 0 && geometry.height > 0);
    await captureWindow(client, `drawer-${width}`);
    assert.ok(geometry.frozen);
    assert.ok(
        geometry.accessible &&
            Math.abs(geometry.closeGap) <= 2 &&
            Math.abs(geometry.closeOffset) <= 2,
    );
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
    await seedIdentity(client);
    if (process.env.DRAWER_LIVE === "contract") await prepareColumn();
    const id = await sendOrdinary(client, "Prepare a native drawer session");
    await verifyDrawerTurn(
        client,
        id,
        (prompt) => startOrdinary(client, prompt),
        async (checkTurn, readTurn) => {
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
            if (process.env.DRAWER_LIVE === "keyboard")
                return verifyKeyboard(client, actions, id, checkTurn, readTurn);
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
                await verifyContract(client, actions, id, checkTurn, positions, readTurn);
        },
    );
    if (process.env.DRAWER_LIVE === "keyboard") await verifyRestoredStop(client, actions);
}
