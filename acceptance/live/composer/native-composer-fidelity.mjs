import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chmod, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { mark, model, modelSeen, seedIdentity, until } from "./native-composer-cdp.mjs";
import {
    ordinarySend,
    pendingSave,
    replaceEditor,
    twoWindows,
} from "./native-composer-lifecycle.mjs";
import { runSavedTodo } from "./native-composer-run.mjs";
import { replaySettings } from "./native-composer-settings.mjs";
import {
    board,
    boardOpen,
    button,
    call,
    editor,
    editorHtml,
    editorText,
    editTodo,
    evaluate,
    first,
    focus,
    newTodo,
    pressEnter,
    ready,
    record,
    saveButton,
    scrim,
    send,
    todoStore,
    type,
    ui,
    visiblePlan,
} from "./native-composer-ui.mjs";
import { roundTripWorktree } from "./native-composer-worktree.mjs";

const web = "http://127.0.0.1:18767";
const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function checkTodo() {
    const scenario = process.env.COMPOSER_LIVE_SCENARIO;
    const identity = await seedIdentity(
        first,
        scenario === "worktree" || scenario === "run-worktree",
    );
    mark("identity-fixture", identity);
    await until(async () => (await fetch(`${web}/api/sessions`)).ok, "real desktop board broker");
    if (scenario === "return") return sendAfterTodo();
    if (scenario.startsWith("run")) return runSavedTodo(scenario, selectModelAndEffort);
    if (scenario === "late") return pendingSave();
    if (scenario === "replace") return replaceEditor();
    if (scenario === "settings") return replaySettings();
    if (scenario === "worktree") return roundTripWorktree();
    await newTodo();
    assert.equal(await editorText(), "");
    mark("opened-ready", true);
    if (scenario === "callbacks") return checkNativeCallbacks();
    await roundTrip();
    await saveFailure();
    await twoWindows(identity);
}

async function sendAfterTodo() {
    await newTodo();
    await focus();
    const draft = "draft never sent to the ordinary conversation";
    await type(draft);
    await pressEnter();
    await until(() => evaluate(`!${scrim}`), "exit TODO");
    await boardOpen();
    const id = await until(() => evaluate(`${ui("[data-todo-id]")}?.dataset.todoId`), "draft card");
    assert.equal((await record(id, 1)).input.text, draft);
    assert.equal(modelSeen.length, 0);
    await evaluate(`document.querySelector('[data-codex-enhancer-item="session-board"]').click()`);
    await until(() => evaluate(`!${ui("#board")} && !${saveButton}`), "ordinary composer released");
    await evaluate("window.restoreAcceptanceAccount()");
    await button("New chat");
    await until(async () => (await editorText()) === "", "empty ordinary input");
    await ordinarySend();
    assert.ok(!modelSeen.some((request) => JSON.stringify(request.input).includes(draft)));
    assert.equal((await record(id, 1)).input.text, draft);
    mark("ordinary-after-todo", { id, draftNotSent: true });
}

async function checkNativeCallbacks() {
    const results = await call(async () => {
        const byType = window.__composerLiveCallbacks;
        if (!byType) throw Error("native callbacks were not captured");
        const result = {};
        for (const [label, key] of [
            ["automatic", "ownMessageTiming"],
            ["annotation", "type"],
        ]) {
            const map = byType[label];
            const owned = [...map.keys()].filter(Boolean);
            if (owned.length !== 1)
                throw Error(`expected one TODO callback for ${label}, got ${owned.length}`);
            const entered = Symbol(label);
            const message = {
                get [key]() {
                    throw entered;
                },
            };
            async function reachedBody(callback) {
                try {
                    await callback(message);
                    return false;
                } catch (error) {
                    if (error === entered) return true;
                    throw error;
                }
            }
            result[label] = {
                todoEnteredBody: await reachedBody(map.get(owned[0])),
                ordinaryEnteredBody: map.has(null) ? await reachedBody(map.get(null)) : null,
            };
        }
        return result;
    });
    for (const callback of Object.values(results))
        assert.deepEqual(callback, {
            todoEnteredBody: false,
            ordinaryEnteredBody: true,
        });
    assert.equal(modelSeen.length, 0);
    mark("direct-and-automatic-host-callbacks", results);
}

async function roundTrip() {
    const { text, expected, initialHtml, image, fileChip } = await prepareInput();
    const card = await savePrimary(text, expected);
    await reopen(card, text, { initialHtml, image, fileChip });
    await saveEnter(card);
}

async function selectModelAndEffort() {
    const slider = `[...document.querySelectorAll('[role=slider]')].find(x=>x.checkVisibility())`;
    await button(process.env.APP_BUILD === "26.1209.32027" ? "6.3 Astra" : "6.2 Sol");
    await until(() => evaluate(`Boolean(${slider})`), "native model menu");
    await button("6.1 Sol");
    await until(
        () => evaluate("document.body.innerText.includes('6.1 Sol Light')"),
        "alternate model selected",
    );
    await evaluate(`${slider}.focus()`);
    for (const type of ["rawKeyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
            type,
            key: "ArrowRight",
            code: "ArrowRight",
            windowsVirtualKeyCode: 39,
        });
    await until(
        () => evaluate(`${slider}?.getAttribute('aria-valuenow') === '1'`),
        "medium effort selected",
    );
    await focus();
}

async function prepareInput() {
    await selectModelAndEffort();
    await button("Add files and more");
    await sleep(350);
    await button("Plan mode");
    await until(visiblePlan, "native Plan mode enabled").catch(async (error) => {
        mark("plan-diagnostic", await evaluate(`document.body.innerText`));
        throw error;
    });
    await focus();
    const text = `composer-proof-${randomUUID().slice(0, 10)}
second line`;
    await type(text);
    await until(
        () => evaluate(`${editor}.textContent.includes(${JSON.stringify(text.split("\n")[0])})`),
        "native text insertion",
    );
    await call((base64) => {
        const editable = [
            ...document.querySelectorAll(".ProseMirror[contenteditable=true]"),
        ].findLast((x) => x.checkVisibility());
        const transfer = new DataTransfer();
        transfer.items.add(
            new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "fixture.png", {
                type: "image/png",
            }),
        );
        editable.dispatchEvent(
            new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                clipboardData: transfer,
            }),
        );
    }, png);
    const image = () =>
        evaluate(
            `[...document.querySelectorAll('img')].some(x=>x.checkVisibility() && /^(blob:|data:image)/.test(x.src))`,
        );
    await until(image, "visible native attached image");
    const fixture = "/home/tester/composer-fixture.txt";
    const fileBytes = "real file attachment in isolated profile";
    await writeFile(fixture, fileBytes);
    const point = await evaluate(
        `(() => {const rect=${editor}.getBoundingClientRect();return {x:rect.x + rect.width/2, y:rect.y + rect.height/2}})()`,
    );
    for (const type of ["dragEnter", "dragOver", "drop"])
        await send("Input.dispatchDragEvent", {
            type,
            ...point,
            data: { items: [], files: [fixture], dragOperationsMask: 1 },
        });
    const fileChip = () =>
        evaluate(
            `Boolean(document.querySelector('button[aria-label="Remove composer-fixture.txt"]'))`,
        );
    await until(fileChip, "visible native file chip");
    const initialHtml = await editorHtml();
    const expected = { image: digest(Buffer.from(png, "base64")), file: digest(fileBytes) };
    return { text, expected, initialHtml, image, fileChip };
}

async function savePrimary(text, expected) {
    assert.equal(await evaluate(`${saveButton}.disabled`), false);
    await evaluate(`${saveButton}.click()`);
    await until(() => evaluate(`!${scrim}`), "save closes native editor", 22000).catch(
        async (error) => {
            mark("save-error", await evaluate("document.body.innerText"));
            throw error;
        },
    );
    assert.equal(modelSeen.length, 0);
    await boardOpen();
    const card = await until(
        () => evaluate(`${board}?.querySelector('[data-todo-id]')?.getAttribute('data-todo-id')`),
        "TODO card listed",
    );
    const saved = await record(card, 1);
    assert.equal(saved.input.text, text);
    assert.ok(saved.input.document);
    assert.equal(saved.input.settings.mode, "plan");
    assert.equal(saved.input.settings.model, "gpt-6.1-sol");
    assert.equal(saved.input.settings.effort, "medium");
    assert.equal(saved.input.settings.explicitEffort, true);
    assert.equal(saved.input.attachments.length, 2);
    for (const item of saved.input.attachments) assert.equal(item.digest, expected[item.kind]);
    mark("primary-saved", {
        card,
        settings: saved.input.settings,
        attachments: saved.input.attachments.map(({ name, digest }) => ({
            name,
            digest,
        })),
        modelRequests: modelSeen.length,
    });
    return card;
}

async function reopen(card, text, { initialHtml, image, fileChip }) {
    await editTodo(card);
    await ready();
    assert.ok((await editorText()).includes(text.split("\n")[0]));
    assert.ok((await editorText()).includes(text.split("\n")[1]));
    assert.ok(await image());
    assert.ok(await fileChip());
    assert.ok(await visiblePlan());
    await until(
        () => call(() => /6\.1 Sol\s+Medium/.test(document.body.innerText)),
        "visible model and effort after restore",
    );
    assert.equal(await editorHtml(), initialHtml);
    mark("reopened", {
        documentMatches: true,
        image: await image(),
        file: await fileChip(),
        plan: await visiblePlan(),
        modelAndEffortVisible: true,
    });
}

async function saveEnter(card) {
    const saved = await record(card, 1);
    await focus();
    await type(" plus enter");
    await pressEnter();
    await until(() => evaluate(`!${scrim}`), "Enter closes after saving");
    assert.equal(modelSeen.length, 0);
    await boardOpen();
    const second = await record(card, 2);
    assert.ok(second.input.text.includes("plus enter"));
    assert.deepEqual(
        second.input.attachments.map((x) => x.digest),
        saved.input.attachments.map((x) => x.digest),
    );
    assert.deepEqual(second.input.settings, saved.input.settings);
    mark("enter-saved", {
        card,
        text: second.input.text,
        modelRequests: modelSeen.length,
    });
}

async function saveFailure() {
    await newTodo();
    const failedText = "save fails with input retained";
    await focus();
    await type(failedText);
    const directory = await todoStore();
    await chmod(directory, 0o500);
    try {
        await evaluate(`${saveButton}.click()`);
        const recovery = `[...${board}.querySelectorAll("button.todo-create")].find(button=>button.textContent.includes("恢复草稿")&&button.textContent.includes(${JSON.stringify(failedText)}))`;
        await until(
            () => evaluate(`!${scrim} && Boolean(${recovery})`),
            "failed save retains recoverable draft",
        );
        await evaluate(`${recovery}.click()`);
        await ready();
        assert.equal(await editorText(), failedText);
        assert.equal(modelSeen.length, 0);
        mark("save-failure-recovered", { text: failedText });
    } finally {
        await chmod(directory, 0o700);
    }
    await evaluate(`${saveButton}.click()`);
    await until(() => evaluate(`!${scrim}`), "successful save after retry");
    const card = await until(
        () =>
            evaluate(
                `[...${board}.querySelectorAll('[data-todo-id]')].find(x=>x.textContent.includes(${JSON.stringify(failedText)}))?.dataset.todoId`,
            ),
        "retried card",
    );
    assert.equal((await record(card, 1)).input.text, failedText);
    assert.equal(modelSeen.length, 0);
    mark("retry-saved", { card, modelRequests: 0 });
}
try {
    if (process.env.COMPOSER_LIVE_SCENARIO === "ordinary") await ordinarySend();
    else await checkTodo();
} finally {
    first.close();
    model.close();
}
