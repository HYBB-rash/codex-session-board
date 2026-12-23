import assert from "node:assert/strict";
import { test } from "node:test";
import { commandEvents, protectNativeModeCommands, stopCommands } from "./mode-commands.js";
import * as renderer from "./renderer.js";

const originalBuild = test.mock.method(renderer, "sidebarBuild", () => "26.1212.42035");
test.after(() => originalBuild.mock.restore());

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
    assert(!entries.has("switchToChatGpt"));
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

test("unknown or ambiguous renderers keep the existing commands without a ChatGPT switch", (t) => {
    let build = "legacy";
    t.mock.method(renderer, "sidebarBuild", () => build);
    for (build of ["legacy", "ambiguous-renderer", "26.1215.40051"]) {
        const anchor = commandAnchor();
        const commands = new Set<string>();
        const release = protectNativeModeCommands(anchor as unknown as Element, {
            aP: () => true,
            zf(id) {
                commands.add(id);
                return () => commands.delete(id);
            },
        });
        assert(commands.has("switchToMode3"));
        assert(!commands.has("switchToChatGpt"));
        release?.();
        assert.equal(commands.size, 0);
    }
});

for (const build of ["26.1215.41732", "26.1218.51550"]) {
    test(`switchToChatGpt honors availability and mode locks and reselects Work on ${build}`, (t) => {
        t.mock.method(renderer, "sidebarBuild", () => build);
        const work = new EventTarget();
        const anchor = Object.assign(commandAnchor(), {
            querySelectorAll: (selector: string) =>
                selector === 'button[data-codex-enhancer-mode="work"]' ? [work] : [],
        });
        let selections = 0;
        work.addEventListener("codex-enhancer:reselect-native-mode", () => selections++);
        const entries = new Map<string, RegisteredCommand>();
        const context = {};
        let enabled = false;
        const release = protectNativeModeCommands(anchor as unknown as Element, {
            aP: (id, value) => id === "switchToChatGpt" && value === context && enabled,
            zf(id, run, { isActive }) {
                entries.set(id, { run, isActive });
                return () => entries.delete(id);
            },
        });
        const command = entries.get("switchToChatGpt");
        assert(command && release);
        assert(!command.isActive(context));
        enabled = true;
        assert(!command.isActive({}));
        assert(command.isActive(context));
        assert.equal(selections, 0);
        assert.equal(command.run("command_menu", undefined, context), false);
        assert.equal(selections, 1);
        anchor.addEventListener(commandEvents["switch-mode"], (event) => event.preventDefault());
        assert(command.isActive(context));
        assert.equal(command.run("keyboard_shortcut", undefined, context), true);
        assert.equal(selections, 1);
        enabled = false;
        assert(!command.isActive(context));
        release();
        assert.equal(entries.size, 0);
    });
}

test("one broken unregister cannot retain a live handler or prevent releasing the other commands", () => {
    const anchor = commandAnchor();
    anchor.addEventListener(commandEvents["switch-mode"], (e) => e.preventDefault());
    const handles: RegisteredCommand[] = [];
    const removed: string[] = [];
    const register = () =>
        protectNativeModeCommands(anchor as unknown as Element, {
            aP: () => true,
            zf(id, run, { isActive }) {
                handles.push({ isActive, run });
                return () => {
                    removed.push(id);
                    if (id === "switchToMode1") throw Error("failed unsubscribe");
                };
            },
        });
    const stop = register();
    const first = handles[0];
    assert(first && stop);
    assert(first.isActive({}));
    assert.throws(stop);
    assert.equal(removed.length, handles.length);
    assert(!first.isActive({}));
    assert.equal(first.run("keyboard_shortcut", undefined, {}), false);
    assert.equal(register(), undefined);
    stop();
    assert.equal(removed.length, handles.length);
});

test("an old callback stays inert after re-registration on the same document", () => {
    const anchor = commandAnchor();
    anchor.addEventListener(commandEvents["native-navigation"], (e) => e.preventDefault());
    const entries: RegisteredCommand[] = [];
    const register = () =>
        protectNativeModeCommands(anchor as unknown as Element, {
            aP: () => true,
            zf(id, run, { isActive }) {
                if (id === "toggleSidebar") entries.push({ isActive, run });
                return () => {};
            },
        });
    register()?.();
    const stop = register();
    const [old, current] = entries;
    assert(old && current && stop);
    assert(!old.isActive({}));
    assert.equal(old.run("keyboard_shortcut", undefined, {}), false);
    assert(current.isActive({}));
    assert.equal(current.run("keyboard_shortcut", undefined, {}), true);
    stop();
});
