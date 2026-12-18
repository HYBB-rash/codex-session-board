import assert from "node:assert/strict";
import { record } from "./trial.mjs";

function capture(button) {
    const actions = [];
    const session = new AbortController();
    const options = { capture: true, signal: session.signal };
    function target(item) {
        if (!item) return "menu";
        const text = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
        for (let node = text.nextNode(); node; node = text.nextNode()) {
            if (node.textContent.trim()) return node.textContent.trim();
        }
    }
    function observe(event) {
        if (!event.isTrusted) return;
        const trigger = button.contains(event.target);
        const menu = event.target.closest('[role="menu"]');
        const item = event.target.closest('[role="menuitem"]');
        if (!trigger && !menu) return;
        if (event.type === (trigger ? "click" : "pointerdown")) return;
        actions.push({
            action: event.key ?? event.type,
            target: trigger ? "trigger" : target(item),
            trusted: event.isTrusted,
            owned:
                trigger ||
                (button.getAttribute("aria-controls") === menu.id &&
                    menu.getAttribute("aria-labelledby") === button.id),
        });
    }
    for (const name of ["pointerdown", "click", "keydown"])
        window.addEventListener(name, observe, options);
    window.__finishMenuInput = () => {
        session.abort();
        delete window.__finishMenuInput;
        return actions;
    };
}

export async function openMenu(ui, button, keyboard) {
    await ui.ev(`(${capture})(${button})`);
    if (!keyboard) return ui.click(button);
    await ui.ev(`${button}.focus()`);
    assert(await ui.ev(`document.activeElement===${button}`));
    await ui.key("Enter");
}

export async function selectRow(ui, items, labels, choice, keyboard) {
    const index = labels.indexOf(choice);
    assert(index >= 0 && labels.lastIndexOf(choice) === index);
    if (!keyboard) return ui.click(`${items}[${index}]`);
    async function move(key, destination) {
        await ui.key(key);
        await ui.wait(
            `document.activeElement===${items}[${destination}]`,
            `${key} focus on ${labels[destination]}`,
        );
    }
    await move("Home", 0);
    await move("ArrowDown", 1);
    await move("ArrowUp", 0);
    if (index === labels.length - 1) {
        await move("End", index);
        await move("ArrowDown", 0);
        await move("ArrowUp", index);
    } else for (let i = 1; i <= index; i++) await move("ArrowDown", i);
    await ui.key("Enter");
}

export async function finishInput(ui, phase, button, native, labels) {
    const proof = await ui.ev(`({
        actions:window.__finishMenuInput(),
        label:${button}.ariaLabel,
        focused:document.activeElement===${button},
        native:${native}??null
    })`);
    record(phase, { ...proof, labels });
    return proof;
}
