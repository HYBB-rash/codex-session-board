import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
    captureWindow,
    mark,
    modelSeen,
    scriptModelResponse,
    until,
} from "./native-composer-cdp.mjs";

import { reverseReviewSort, verifyTurnTraffic } from "./native-drawer.mjs";

const require = createRequire(import.meta.url);
const { windowRpc } = require("./dist/runtime/window-rpc.js");
const { connectBoard } = require("./dist/compat/client.js");

async function latestNativeTurn(client, threadId) {
    const { data } = await client.call(windowRpc, {
        hostId: "local",
        method: "thread/turns/list",
        params: { threadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded" },
        timeoutMs: 8000,
    });
    return data[0];
}

const board = `document.querySelector('[data-codex-enhancer-wide-board]')`;
const root = `${board}?.firstElementChild?.shadowRoot`;
const control = (id) => `${root}?.getElementById('${id}')`;
const expand = `document.querySelector('[data-codex-enhancer-tasks]')?.shadowRoot?.getElementById('board-expand')`;
const action = (name) => `document.querySelector('[data-codex-enhancer-conversation-${name}]')`;
const editor = `[...document.querySelectorAll('.ProseMirror[contenteditable=true]')].find(x=>x.checkVisibility())`;
const draft = "retain this unsent native message";

function resources() {
    const count = (attribute) =>
        document.querySelectorAll(`[data-codex-enhancer-${attribute}]`).length;
    return {
        boards: count("workspace-watch"),
        overlays: count("conversation-scrim"),
        actions: count("conversation-actions"),
        watches: count("conversation-watch"),
        loading: count("conversation-loading"),
    };
}

async function dismissOutside(client) {
    const point = await client.call(() => {
        const scrim = document.querySelector("[data-codex-enhancer-conversation-scrim]");
        const box = scrim.getBoundingClientRect();
        const x = box.left + 8;
        const y = box.top + box.height / 2;
        return scrim.contains(document.elementFromPoint(x, y)) && { x, y };
    });
    assert.ok(point, "outside point must hit the actual scrim");
    for (const type of ["mousePressed", "mouseReleased"])
        await client.send("Input.dispatchMouseEvent", {
            type,
            ...point,
            button: "left",
            clickCount: 1,
        });
}

async function verifyMenuPriority(client, pressEscape) {
    for (const type of ["rawKeyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "k",
            code: "KeyK",
            modifiers: 2,
            windowsVirtualKeyCode: 75,
        });
    const menu = `document.activeElement?.placeholder === 'Search ChatGPT'`;
    await until(() => client.evaluate(menu), "native menu in focus mode");
    await pressEscape();
    await until(() => client.evaluate(`!(${menu})`), "only the menu closed");
    assert.equal(await client.evaluate(`${board}.inert && !!${action("toggle")}`), true);
}

async function prepareBoard(client, id, click) {
    const title = `${root}?.querySelector('.card[data-id="${id}"] .card-title')`;
    await until(() => client.evaluate(`Boolean(${title})`), "active card");
    const query = await client.evaluate(`${title}.textContent.trim().slice(0, 8)`);
    assert.ok(query);
    await click(control("filter-toggle"));
    await until(() => client.evaluate(`${root}.activeElement?.id === 'search'`), "board search");
    await client.send("Input.insertText", { text: query });
    const direction = await reverseReviewSort(client, root, click);
    await until(() => client.evaluate(`!!${title}`), "filtered card");
    await client.evaluate(`void (window.interactionBoard = ${board})`);
    await client.evaluate(
        `${title}.scrollIntoView({block:"nearest",inline:"nearest"}); ${control("board-viewport")}.scrollBy(28, 0)`,
    );
    const offset = await client.evaluate(`${control("board-viewport")}.scrollLeft`);
    assert.ok(offset > 0, "board must scroll before opening the card");
    return { title, query, offset, direction };
}

async function clickCard(client, title, click) {
    await client.evaluate(`(() => {
        const target = ${title};
        const {x, y, width, height} = target.getBoundingClientRect();
        const hit = target.getRootNode().elementFromPoint(x + width / 2, y + height / 2);
        if (!target.contains(hit)) throw Error("Card center is covered by " + hit?.tagName);
        window.interactionTitleClicked = false;
        target.addEventListener('click', () => { window.interactionTitleClicked = true; },
            {capture:true, once:true});
    })()`);
    await click(title);
    assert.ok(
        await client.evaluate("window.interactionTitleClicked"),
        "card did not receive click",
    );
    try {
        await until(() => client.evaluate(`Boolean(${action("toggle")})`), "native card ready");
    } catch (error) {
        mark("card-open-failed", {
            resources: await client.call(resources),
            feedback: await client.evaluate(`${control("feedback")}?.textContent`),
        });
        throw error;
    }
}

async function repeatOverlay(client, id, { click, pressEscape, visibleThread }) {
    const { title, query, offset, direction } = await prepareBoard(client, id, click);
    const expected = { boards: 1, overlays: 0, actions: 0, watches: 0, loading: 0 };
    assert.deepEqual(await client.call(resources), expected);
    for (const close of ["escape", "outside", "button", "escape", "outside", "button"]) {
        await clickCard(client, title, click);
        assert.equal(await visibleThread(), id);
        assert.deepEqual(await client.call(resources), {
            ...expected,
            overlays: 1,
            actions: 1,
            watches: 1,
        });
        if (close === "outside") await captureWindow(client, "session");
        await click(action("toggle"));
        await until(() => client.evaluate(`${board}.inert`), "focused session");
        if (close === "outside") await captureWindow(client, "focus");
        if (close === "escape") await verifyMenuPriority(client, pressEscape);
        await pressEscape();
        await until(
            () => client.evaluate(`!${board}.inert && !!${action("scrim")}`),
            "Escape left focus mode only",
        );
        if (close === "escape") await pressEscape();
        if (close === "outside") await dismissOutside(client);
        if (close === "button") await click(action("close"));
        await until(() => client.evaluate(`!${action("scrim")}`), "session closed");
        assert.deepEqual(await client.call(resources), expected);
        assert.deepEqual(
            await client.evaluate(`({
                sameBoard: window.interactionBoard === ${board},
                focus: ${root}.activeElement === ${title},
                query: ${control("search")}.value,
                direction: ${root}.querySelector('#column-review .column-sort').value,
                offset: ${control("board-viewport")}.scrollLeft, draft: ${editor}.textContent
            })`),
            { sameBoard: true, focus: true, query, direction, offset, draft },
        );
        mark("session-return", { id, close, offset, ...expected });
    }
    await click(control("board-collapse"));
    await until(() => client.evaluate(`!${board}`), "return to the active native session");
    assert.deepEqual(await client.call(resources), { ...expected, boards: 0 });
}

async function openScrolledBoard(client, id, controls) {
    await client.send("Emulation.setDeviceMetricsOverride", {
        width: 960,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
    });
    try {
        await controls.click(expand);
        await repeatOverlay(client, id, controls);
    } finally {
        await client.send("Emulation.clearDeviceMetricsOverride");
    }
}

async function sessionReader(id) {
    const { request } = await connectBoard("state/session-board");
    return (state) =>
        until(async () => {
            const { sessions } = await request("/api/refresh", {});
            return sessions.find((card) => card.id === id && card.state === state);
        }, `native session ${state}`);
}

async function revealCardAction(client, button) {
    const hover = await client.evaluate(`(() => {
        const card = ${button}.closest(".card");
        card.scrollIntoView({block: "nearest", inline: "nearest"});
        const {x, y, width, height} = card.querySelector(".card-title").getBoundingClientRect();
        return {x: x + width / 2, y: y + height / 2};
    })()`);
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...hover });
    await until(
        () =>
            client.evaluate(
                `${button}?.checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
                 getComputedStyle(${button}).pointerEvents !== "none"`,
            ),
        "hover reveals card action",
    );
}

async function editNote(client, id, click, text) {
    const card = `${root}?.querySelector('.card[data-id="${id}"]')`;
    const more = `${card}?.querySelector('[data-action="card-more"]:enabled')`;
    const editButton = `${card}?.querySelector('.dropdown-panel:popover-open [data-command="edit-note"]:enabled')`;
    await until(() => client.evaluate(`Boolean(${more})`), "card menu button");
    await revealCardAction(client, more);
    await click(more);
    await until(() => client.evaluate(`Boolean(${editButton})`), "edit note in card menu");
    await click(editButton);
    const note = control("note");
    await until(
        () => client.evaluate(`${control("editor")}.open && ${root}.activeElement === ${note}`),
        "board editor focused",
    );
    await client.send("Input.insertText", { text });
    const editing = () => client.evaluate(`[${control("editor")}?.open, ${note}?.value]`);
    assert.deepEqual(await editing(), [true, text]);
    await click(control("board-collapse"));
    assert.deepEqual(await editing(), [true, text], "outside click must keep the unsaved note");
    await client.evaluate(`${note}.focus()`);
    return editing;
}

async function pressModeShortcut(client, { modeShortcut }) {
    await modeShortcut(client);
    await client.evaluate(
        "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))",
    );
}

async function moveSidebar(client, id, from, to) {
    const sidebar = `document.querySelector('[data-codex-enhancer-tasks]')?.shadowRoot`;
    const row = (state) =>
        `${sidebar}?.querySelector('[data-task-state="${state}"] [data-task-id="${id}"]')`;
    await until(() => client.evaluate(`!!${row(from)}?.draggable`), `movable session in ${from}`);
    await client.call(
        ({ id, to }) => {
            const root = document.querySelector("[data-codex-enhancer-tasks]").shadowRoot;
            const card = root.querySelector(`[data-task-id="${id}"]`);
            const target = root.querySelector(`[data-task-state="${to}"]`);
            const dataTransfer = new DataTransfer();
            const send = (element, type) =>
                element.dispatchEvent(
                    new DragEvent(type, {
                        dataTransfer,
                        bubbles: true,
                        cancelable: true,
                        composed: true,
                    }),
                );
            send(card, "dragstart");
            send(target, "dragover");
            send(target, "drop");
            send(card, "dragend");
        },
        { id, to },
    );
    await until(
        () =>
            client.evaluate(
                `!!${row(to)}?.draggable || !!${sidebar}?.querySelector("dialog[open]")`,
            ),
        `sidebar move to ${to}`,
    );
    assert.equal(await client.evaluate(`!!${sidebar}.querySelector("dialog[open]")`), false);
    assert.equal(await client.evaluate(`!!${row(to)}?.draggable`), true);
    mark("sidebar-move", { id, from, to });
}

async function verifyStickyDraft(client, controls, id, mode) {
    const sticky = `${root}?.querySelector('.card[data-id="${id}"] [data-action="edit-defer-reason"]:enabled')`;
    await until(
        () => client.evaluate(`Boolean(${sticky}) && !${board}.getAnimations().length`),
        "empty sticky on the board",
    );
    await revealCardAction(client, sticky);
    const dialog = control("editor");
    const input = control("defer-reason");
    assert.equal(await client.evaluate(`${dialog}.open`), false);
    await controls.click(sticky);
    await until(
        () => client.evaluate(`${dialog}.open && ${root}.activeElement === ${input}`),
        "sticky editor",
    );
    assert.equal(await client.evaluate(`${input}.value`), "");
    assert.ok(await client.evaluate(`${input}.placeholder`));
    const text = "等待输入";
    await client.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
    });
    await client.send("Input.insertText", { text });
    assert.equal(await client.evaluate(`${input}.value`), text);
    await pressModeShortcut(client, controls);
    await controls.click(control("board-collapse"));
    assert.deepEqual(
        await client.evaluate(
            `[${dialog}.open,${input}.value,${controls.modeControl}.ariaLabel,!!${board}]`,
        ),
        [true, text, mode, true],
    );
    await client.evaluate(`${input}.focus()`);
    await controls.pressEscape();
    await until(() => client.evaluate(`!!${control("sticky-feedback")}`), "unsaved reason warning");
    assert.equal(await client.evaluate(`${input}.value`), text);
    await until(() => client.evaluate(`!${dialog}.getAnimations().length`), "sticky animation");
    await controls.click(control("cancel"));
    await until(() => client.evaluate(`${dialog}.open === false`), "closed sticky only");
    mark("sticky-draft", { id, mode, composition: text, cancelled: true });
}

async function verifyHistoryEdit(client, controls, mode) {
    const edit = `document.querySelector('[data-history-message-id] button[aria-label="Edit message"]')`;
    const field = `document.querySelector('[data-history-message-id] [data-codex-escape-boundary] [contenteditable=true]')`;
    await until(() => client.evaluate(`!!${edit}`), "native history edit button");
    await controls.click(edit);
    await until(
        () => client.evaluate(`!!${field} && document.activeElement === ${field}`),
        "history editor focused",
    );
    const draft = "未发送的历史编辑";
    await client.send("Input.insertText", { text: draft });
    await pressModeShortcut(client, controls);
    assert.equal(await client.evaluate(`${controls.modeControl}.ariaLabel`), mode);
    assert.ok(await client.evaluate(`${field}.textContent.includes('${draft}')`));
    await controls.pressEscape();
    await until(() => client.evaluate(`!${field}`), "history edit cancelled before focus mode");
    assert.equal(await client.evaluate(`${board}.inert && !!${action("scrim")}`), true);
    assert.equal(await client.evaluate(`document.body.innerText.includes('${draft}')`), false);
    mark("history-escape", { mode, editing: false, focused: true, overlay: true });
}

async function verifyModeLock(client, controls, id, mode) {
    const title = `${root}?.querySelector('.card[data-id="${id}"] .card-title')`;
    await until(() => client.evaluate(`Boolean(${title})`), "session title");
    await clickCard(client, title, controls.click);
    for (const focused of [false, true]) {
        if (focused) await controls.click(action("toggle"));
        await pressModeShortcut(client, controls);
        assert.deepEqual(
            await client.evaluate(
                `[${controls.modeControl}?.ariaLabel, ${board}?.inert, !!${action("scrim")}]`,
            ),
            [mode, focused, true],
        );
        mark("mode-locked", { id, mode, focused });
    }
    await verifyHistoryEdit(client, controls, mode);
    await controls.pressEscape();
    assert.ok(await client.evaluate(`!${board}.inert && !!${action("scrim")}`));
    await controls.pressEscape();
    await until(() => client.evaluate(`!${action("scrim")}`), "back at the board");
}

async function holdNotePublication({ id, version }) {
    const entry = document.querySelector('script[type=module][src*="/assets/348410."]');
    const modules = (await import(entry.src)).__webpack_require__;
    const scope = modules("iDH4").lv().scope;
    const original = modules("Dgwo");
    const client = original.V(scope, "local");
    const gate = Promise.withResolvers();
    const state = {
        attempts: 0,
        fail: gate.resolve,
        restore() {
            gate.resolve();
            modules.c.Dgwo.exports = original;
            delete window.noteGate;
        },
    };
    async function intercept(method, params, options) {
        if (
            method === "command/exec" &&
            params.command?.[3] === "enhancer-ledger-publication" &&
            params.command[6] === `${id}.${version + 1}.json` &&
            /\/enhancer-tasks-v2-[a-f0-9]{64}$/.test(params.cwd)
        ) {
            state.attempts++;
            await gate.promise;
            throw Error("fixture rejected note publication");
        }
        return client.sendRequest(method, params, options);
    }
    const observed = new Proxy(
        {},
        { get: (_, name) => (name === "sendRequest" ? intercept : client[name]) },
    );
    modules.c.Dgwo.exports = {
        ...original,
        V: (owner, host) =>
            owner === scope && host === "local" ? observed : original.V(owner, host),
    };
    window.noteGate = state;
}

async function verifyPendingNote(client, controls, original, mode, text) {
    const { click, pressEscape, modeControl } = controls;
    const editor = control("editor");
    await client.call(holdNotePublication, { id: original.id, version: original.version });
    try {
        await click(control("save"));
        await until(
            () => client.evaluate(`window.noteGate.attempts && ${editor}.ariaBusy === 'true'`),
            "pending note publication",
        );
        await pressModeShortcut(client, controls);
        await pressEscape();
        await click(control("cancel"));
        await client.evaluate(
            `${control("edit-form")}.requestSubmit(); ${control("board-collapse")}.click()`,
        );
        const state = () =>
            client.evaluate(
                `[${modeControl}.ariaLabel,${editor}?.open,${control("note")}?.value,window.noteGate.attempts]`,
            );
        assert.deepEqual(await state(), [mode, true, text, 1]);
        await client.evaluate("window.noteGate.fail()");
        await until(
            () =>
                client.evaluate(
                    `${editor}.ariaBusy === 'false' && ${control("notice")}.textContent.includes('修改未保存')`,
                ),
            "failed note remained editable",
        );
        await pressModeShortcut(client, controls);
        assert.deepEqual(await state(), [mode, true, text, 1]);
        mark("rejected-note", { id: original.id, mode, attempts: 1, retained: true });
    } finally {
        await client.evaluate("window.noteGate.restore()");
    }
}

async function verifyNotes(client, controls, original, mode, read) {
    const { click, pressEscape, modeControl } = controls;
    const { id } = original;
    let current = original;
    for (const finish of ["cancel", "escape", "save"]) {
        const text = `unsaved before ${finish}`;
        const editing = await editNote(client, id, click, text);
        if (finish === "save") {
            await pressModeShortcut(client, controls);
            assert.deepEqual(await editing(), [true, text]);
            const editingMode = await client.evaluate(`${modeControl}.ariaLabel`);
            assert.equal(editingMode, mode, "unsaved edit allowed a mode switch");
            mark("shortcut-with-unsaved-note", { id, mode, editingMode });
            await verifyPendingNote(client, controls, original, mode, text);
        }
        if (finish === "escape") await pressEscape();
        else await click(control(finish));
        await until(
            () => client.evaluate(`${control("editor")}?.open === false`),
            "closed only the editor",
        );
        const saved = finish === "save";
        current = saved
            ? await until(async () => {
                  const row = await read("deferred");
                  return row.note === text && row;
              }, "saved note read back")
            : await read("deferred");
        assert.equal(current.note, saved ? text : original.note);
        assert.equal(current.deferReason, null);
        assert.equal(current.version, original.version + Number(saved));
        mark("board-edit", { id, finish, version: current.version });
    }
    return current;
}

export async function verifyEdits(client, id, controls) {
    const { click, modeControl, modeShortcut } = controls;
    await controls.enter();
    const read = await sessionReader(id);
    const before = await read("review");
    const mode = await controls.assignModeShortcut(client);
    await moveSidebar(client, id, "review", "deferred");
    const original = await read("deferred");
    assert.equal(original.version, before.version + 1);
    assert.equal(original.note, before.note);
    assert.equal(original.deferReason, null);
    await click(expand);
    await verifyStickyDraft(client, controls, id, mode);
    await verifyModeLock(client, controls, id, mode);
    const saved = await verifyNotes(client, controls, original, mode, read);
    mark("editor-traffic", { id, ...(await verifyTurnTraffic(id, 1)) });
    await click(control("board-collapse"));
    await until(() => client.evaluate(`!${board}`), "closed board after saving");
    await moveSidebar(client, id, "deferred", "review");
    const resumed = await read("review");
    assert.equal(resumed.version, saved.version + 1);
    assert.equal(resumed.note, saved.note);
    await modeShortcut(client);
    await until(
        () => client.evaluate(`${modeControl}.ariaLabel !== ${JSON.stringify(mode)}`),
        "shortcut restored",
    );
}

export async function verifyInteractions(client, id, controls) {
    const prompt = "continue the same turn across session overlays";
    const reply = "the original turn finished after closing the overlays";
    const gate = Promise.withResolvers();
    scriptModelResponse(prompt, [
        async () => {
            await gate.promise;
            return {
                id: "interaction-reply",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: reply }],
            };
        },
    ]);
    try {
        assert.equal(await controls.start(prompt), id);
        await controls.enter();
        const read = await sessionReader(id);
        await read("in_progress");
        const turn = await latestNativeTurn(client, id);
        assert.ok(turn.id);
        assert.equal(turn.status, "inProgress");
        await client.evaluate(`${editor}.focus()`);
        await client.send("Input.insertText", { text: draft });
        await until(() => client.evaluate(`${editor}.textContent === '${draft}'`), "unsent input");
        await openScrolledBoard(client, id, controls);
        assert.equal(await controls.visibleThread(), id);
        const running = await latestNativeTurn(client, id);
        assert.equal(running.id, turn.id);
        assert.equal(running.status, "inProgress");
        gate.resolve();
        await read("review");
        await until(() => client.evaluate(`document.body.innerText.includes('${reply}')`), "reply");
        const completed = await latestNativeTurn(client, id);
        assert.equal(completed.id, turn.id);
        assert.equal(completed.status, "completed");
        assert.equal(await client.evaluate(`${editor}.textContent`), draft);
        assert.ok(!modelSeen.some(({ input }) => JSON.stringify(input).includes(draft)));
        mark("session-execution", {
            id,
            turn: turn.id,
            completed: true,
            unsent: true,
            ...(await verifyTurnTraffic(id, 2)),
        });
    } finally {
        gate.resolve();
    }
}
