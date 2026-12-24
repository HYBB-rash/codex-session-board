import assert from "node:assert/strict";
import test from "node:test";
import { createModeMenu } from "./mode-menu.js";

function surface(mode: string) {
    return { isConnected: true, getAttribute: () => mode } as unknown as HTMLElement;
}

function trigger(title: string, text = title) {
    const attributes = new Map<string, string>();
    return Object.assign(new EventTarget(), {
        id: "menu",
        ariaExpanded: "false",
        textContent: text,
        ariaLabel: `Current: ${title}`,
        getAttribute: (name: string) => attributes.get(name) ?? null,
        setAttribute: (name: string, value: string) => attributes.set(name, value),
        removeAttribute: (name: string) => attributes.delete(name),
    }) as unknown as HTMLButtonElement;
}

for (const [native, title, text] of [
    ["work", "ChatGPT", "ChatGPTChatGPT"],
    ["codex", "Codex", "Codex"],
] as const) {
    test(`the enhanced entry starts over ${native} once and keeps a later native choice`, () => {
        const selected = {};
        const changes: boolean[] = [];
        const menu = () =>
            createModeMenu(
                () => true,
                (active) => changes.push(active),
                selected,
            );
        const current = menu();
        const owner = surface(native);
        const button = trigger(title, text);
        const other = native === "work" ? surface("codex") : surface("work");
        const next = trigger(native === "work" ? "Codex" : "ChatGPT");
        assert(!current.reconcile(undefined, button));
        assert(!current.reconcile(surface("unknown"), button));
        assert(!current.reconcile(owner, undefined));
        assert(!current.reconcile(owner, next));
        assert.deepEqual(changes, []);
        assert(current.reconcile(owner, button));
        assert.equal(button.ariaLabel, "Current: Enhancer");
        current.reconcile(undefined, undefined);
        assert(current.reconcile(owner, button));
        assert.deepEqual(changes, [true]);
        assert(current.reconcile(other, next));
        assert.equal(button.ariaLabel, `Current: ${title}`);
        current.reconcile(undefined, undefined);
        current.stop();
        const restored = menu();
        assert(restored.reconcile(other, next));
        assert.deepEqual(changes, [true, false]);
        restored.stop();
    });
}

test("a mode control without the enhanced entry never changes the initial selection", () => {
    const menu = createModeMenu(
        () => true,
        () => assert.fail("unexpected selection"),
    );
    const button = trigger("Codex");
    assert(menu.reconcile(surface("codex"), button));
    assert.equal(button.ariaLabel, "Current: Codex");
    menu.stop();
});

test("an unavailable surface or blocked switch defers the enhanced default", () => {
    const changes: boolean[] = [];
    let allowed = false;
    const menu = createModeMenu(
        () => allowed,
        (active) => changes.push(active),
        {},
    );
    const button = trigger("Codex");
    const owner = surface("codex");
    assert(!menu.reconcile(owner, button));
    allowed = true;
    assert(!menu.reconcile(Object.assign(surface("codex"), { isConnected: false }), button));
    assert.equal(button.ariaLabel, "Current: Codex");
    assert.deepEqual(changes, []);
    assert(menu.reconcile(owner, button));
    assert.deepEqual(changes, [true]);
    menu.stop();
    assert.deepEqual(changes, [true, false]);
    assert.equal(button.ariaLabel, "Current: Codex");
});

for (const [initial, current, prefix] of [
    ["ChatGPT Work", "ChatGPT 工作", "切换模式，当前模式："],
    ["ChatGPT 工作", "ChatGPT Work", "Switch mode, current mode: "],
] as const) {
    test(`an updated ${current} caption can coexist with the retained ${initial} wordmark`, () => {
        const changes: boolean[] = [];
        const menu = createModeMenu(
            () => true,
            (active) => changes.push(active),
            {},
        );
        const owner = surface("work");
        const button = trigger(initial);
        assert(menu.reconcile(owner, button));
        button.ariaLabel = prefix + current;
        assert(menu.reconcile(owner, button));
        assert.equal(button.textContent, initial);
        assert.equal(button.ariaLabel, `${prefix}Enhancer`);
        assert.deepEqual(changes, [true]);
        menu.stop();
        assert.equal(button.ariaLabel, prefix + current);
        assert.equal(button.getAttribute("data-codex-enhancer-mode"), null);
    });
}
