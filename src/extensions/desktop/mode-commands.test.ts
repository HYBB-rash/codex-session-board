import assert from "node:assert/strict";
import { test } from "node:test";
import { commandEvents, protectNativeModeCommands, stopCommands } from "./mode-commands.js";

test("only available native mode commands are intercepted while the owning overlay is open", () => {
    const context = { focus: "command-menu" };
    let called = 0;
    let open = false;
    const board = commandAnchor();
    board.addEventListener(commandEvents["switch-mode"], (event) => {
        if (open) event.preventDefault();
    });
    const original = {
        isActive: (value: unknown) => value === context,
        run: () => {
            called++;
            return true;
        },
    };
    const entries = new Map([["switchToMode3", [original]]]);
    const registry = {
        aP: (command: string, value: unknown) =>
            entries.get(command)?.some(({ isActive }) => isActive(value)) ?? false,
        zf(
            command: string,
            run: () => boolean,
            { isActive }: { isActive(value: unknown): boolean },
        ) {
            const handlers = entries.get(command) ?? [];
            const item = { isActive, run };
            handlers.push(item);
            entries.set(command, handlers);
            return () => handlers.splice(handlers.indexOf(item), 1);
        },
    };
    const execute = () =>
        entries
            .get("switchToMode3")
            ?.findLast(({ isActive }) => isActive(context))
            ?.run();
    const release = protectNativeModeCommands(board as unknown as Element, registry);
    assert.ok(release);
    assert.equal(protectNativeModeCommands(board as unknown as Element, registry), undefined);
    assert.equal(entries.get("switchToMode3")?.length, 2);
    assert.equal(execute(), true);
    assert.equal(called, 1);

    open = true;
    assert.equal(execute(), true);
    assert.equal(called, 1);
    assert.equal(registry.aP("switchToMode3", {}), false);
    assert.equal(registry.aP("switchToMode2", context), false);

    board.isConnected = false;
    assert.equal(execute(), true);
    assert.equal(called, 2);
    board.dispatchEvent(new Event(stopCommands));
    release();
    release();
    assert.equal(entries.get("switchToMode3")?.length, 1);
});

function commandAnchor() {
    const markers = new Set<string>();
    return Object.assign(new EventTarget(), {
        isConnected: true,
        hasAttribute: (name: string) => markers.has(name),
        setAttribute: (name: string) => markers.add(name),
        removeAttribute: (name: string) => markers.delete(name),
    });
}

test("default commands use current permission and partial registration rolls back", () => {
    const root = commandAnchor();
    const entries = new Map<string, () => boolean>();
    let fail = true;
    const bind = () =>
        protectNativeModeCommands(root as unknown as Element, {
            aP: () => false,
            Zu: (id) => id === "toggleSidebar",
            zf(id, _run, { isActive }) {
                if (fail && id === "switchToMode3") throw Error("registration failed");
                entries.set(id, () => isActive({}));
                return () => entries.delete(id);
            },
        });
    assert.throws(bind, /registration failed/);
    assert.equal(entries.size, 0);
    fail = false;
    const release = bind();
    assert.equal(entries.get("toggleSidebar")?.(), false);
    root.addEventListener(commandEvents["native-navigation"], (event) => event.preventDefault());
    assert.equal(entries.get("toggleSidebar")?.(), true);
    assert.equal(entries.get("navigateBack")?.(), false);
    release?.();
    assert.equal(entries.size, 0);
    bind();
    release?.();
    assert.equal(entries.get("toggleSidebar")?.(), true);
    root.dispatchEvent(new Event(stopCommands));
    assert.equal(entries.size, 0);
});

interface RegisteredCommand {
    isActive(context: unknown): boolean;
    run(source: string, key: undefined, context: unknown): boolean;
}

test("only execution of an available command reselects the underlying native sidebar and lets the original handler run", () => {
    const target = new EventTarget();
    const context = { focus: "main" };
    const root = Object.assign(commandAnchor(), {
        querySelectorAll: (selector: string) =>
            selector === 'button[data-codex-enhancer-mode="codex"]' ? [target] : [],
    });
    const commands = new Map<string, RegisteredCommand>();
    let selected = 0;
    let locked = false;
    let enabled = true;
    target.addEventListener("codex-enhancer:reselect-native-mode", () => selected++);
    root.addEventListener(commandEvents["switch-mode"], (event) => {
        if (locked) event.preventDefault();
    });
    const release = protectNativeModeCommands(root as unknown as Element, {
        aP(id, value) {
            return commands.get(id)?.isActive(value) || (enabled && context === value);
        },
        zf(id, run, { isActive }) {
            commands.set(id, { run, isActive });
            return () => commands.delete(id);
        },
    });
    const codex = commands.get("switchToMode3");
    assert(codex);
    assert(!commands.get("switchToMode1")?.isActive(context));
    assert(!commands.get("switchToMode2")?.isActive(context));
    assert(!codex.isActive({}));
    assert(codex.isActive(context));
    assert.equal(selected, 0);
    locked = true;
    assert.equal(codex.run("keyboard_shortcut", undefined, context), true);
    assert.equal(selected, 0);
    locked = false;
    enabled = false;
    assert(!codex.isActive(context));
    assert.equal(codex.run("keyboard_shortcut", undefined, context), false);
    assert.equal(selected, 0);
    enabled = true;
    assert.equal(codex.run("keyboard_shortcut", undefined, context), false);
    assert.equal(selected, 1);
    release?.();
    assert.equal(commands.size, 0);
});
