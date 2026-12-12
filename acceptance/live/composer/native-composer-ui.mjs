import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { connect, targets, until } from "./native-composer-cdp.mjs";

const target = await until(async () => (await targets())[0], "CDP desktop page");
const first = connect(target);
const { send, evaluate, call, button } = first;
const board =
    "[...document.querySelectorAll('[data-codex-enhancer-page] *')].find(x=>x.shadowRoot?.getElementById(\"board\"))?.shadowRoot";
const editor =
    '[...document.querySelectorAll(".ProseMirror[contenteditable=true]")].findLast(x=>x.checkVisibility())';
const ui = (selector) => `${board}?.querySelector(${JSON.stringify(selector)})`;
const editorText = () => evaluate(`${editor}?.textContent`);
const editorHtml = () => evaluate(`${editor}?.innerHTML`);
const focus = () => evaluate(`${editor}.focus()`);
const type = (text) => send("Input.insertText", { text });
async function pressEnter(client = first) {
    await client.evaluate(`${editor}.focus()`);
    for (const type of ["rawKeyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "Enter",
            code: "Enter",
            windowsVirtualKeyCode: 13,
        });
}
const scrim = 'document.querySelector("[data-codex-enhancer-conversation-scrim]")';
const saveButton = 'document.querySelector("button[data-codex-enhancer-todo-submit]")';
async function ready() {
    await until(
        () =>
            evaluate(
                `Boolean(${scrim} && !document.querySelector('[data-codex-enhancer-conversation-loading]') && ${editor} && ${saveButton})`,
            ),
        "native TODO editor ready",
    );
}
async function newTodo() {
    await boardOpen();
    await until(() => evaluate(`${ui("#new-todo")}?.disabled === false`), "enabled new TODO");
    await evaluate(`${ui("#new-todo")}.click()`);
    await until(() => evaluate(`${ui("#new-target-open")}?.checkVisibility()`), "new TODO picker");
    await evaluate(`${ui("#new-target-open")}.click()`);
    await ready();
}
async function todoStore() {
    const home = "state/codex-home";
    const folders = (await readdir(home)).filter((x) => /^enhancer-todos-v1-[0-9a-f]{64}$/.test(x));
    assert.equal(folders.length, 1);
    return `${home}/${folders[0]}`;
}
async function record(card, version) {
    const path = `${await todoStore()}/${card}.${version}.json`;
    return until(async () => JSON.parse(await readFile(path)), `published TODO ${card}.${version}`);
}
async function editTodo(card) {
    const edit = ui(`[data-todo-id="${card}"] [data-action="todo-edit"]`);
    await until(() => evaluate(`${edit}?.disabled === false`), "editable saved TODO");
    await evaluate(`${edit}.click()`);
}
function visiblePlan() {
    return evaluate(
        `[...document.querySelectorAll('button[aria-label]')].filter(x=>x.checkVisibility()).map(x=>x.getAttribute('aria-label')).includes('Plan')`,
    );
}
async function boardOpen() {
    if (!(await evaluate(`Boolean(${ui("#board")})`)))
        await evaluate(
            "document.querySelector('[data-codex-enhancer-item=\"session-board\"]').click()",
        );
    await until(() => evaluate(`Boolean(${ui("#new-todo")})`), "visible production board");
}

export {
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
    target,
    todoStore,
    type,
    ui,
    visiblePlan,
};
