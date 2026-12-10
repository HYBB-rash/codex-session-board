import assert from "node:assert/strict";
import { test } from "node:test";
import { conversationScrim } from "./conversation-route.js";
import { protectNativeModeCommands } from "./mode-commands.js";

test("only available native mode commands are intercepted while the owning overlay is open", () => {
    const context = { focus: "command-menu" };
    let called = 0;
    let open = false;
    const board = {
        isConnected: true,
        querySelector: (selector: string) => open && selector === `[${conversationScrim}]`,
    };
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
        zf(command: string, run: () => true, { isActive }: { isActive(value: unknown): boolean }) {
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
    release();
    release();
    assert.equal(entries.get("switchToMode3")?.length, 1);
});
