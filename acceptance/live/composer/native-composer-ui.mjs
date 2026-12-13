import assert from "node:assert/strict";
import { connect, targets, until } from "./native-composer-cdp.mjs";

const target = await until(async () => (await targets())[0], "CDP desktop page");
const first = connect(target);
const { send, evaluate, call, button } = first;
const editor =
    '[...document.querySelectorAll(".ProseMirror[contenteditable=true]")].findLast(x=>x.checkVisibility())';
const editorText = () => evaluate(`${editor}?.textContent`);
const focus = () => evaluate(`${editor}.focus()`);
const type = (text) => send("Input.insertText", { text });
const sendButton = `[...document.querySelectorAll('button[aria-label="Send"]')].find(x=>x.checkVisibility())`;
async function ready(client = first) {
    await until(
        async () => {
            await client.button("Skip");
            return client.evaluate(
                `!!document.querySelector('[data-app-shell-workspace]') && !!${editor} && !!${sendButton}`,
            );
        },
        "ordinary native composer",
        30000,
    );
    assert.equal(await client.evaluate(`${editor}.textContent`), "");
    assert.equal(
        await client.evaluate(
            `Boolean(window.__codexEnhancerTodoNative || document.querySelector('[data-codex-enhancer-todo-submit]'))`,
        ),
        false,
    );
}
async function press(key, windowsVirtualKeyCode) {
    for (const type of ["rawKeyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
}
const pressEnter = () => press("Enter", 13);

export {
    button,
    call,
    editor,
    editorText,
    evaluate,
    first,
    focus,
    press,
    pressEnter,
    ready,
    send,
    sendButton,
    target,
    type,
};
