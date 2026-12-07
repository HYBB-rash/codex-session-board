import assert from "node:assert/strict";
import { test } from "node:test";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { BoardService } from "../../extensions/service.js";
import { bindTodoComposer } from "./todo-composer.js";

test("unmounted TODO composer ignores a draft that finishes opening later", async (context) => {
    const previous = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", new EventTarget());
    context.after(() => Reflect.set(globalThis, "window", previous));
    let finish!: (draft: unknown) => void;
    const opening = new Promise((resolve) => {
        finish = resolve;
    });
    const calls: string[] = [];
    const composer = bindTodoComposer(
        { navigate: async () => calls.push("navigate") } as unknown as DesktopConnection,
        { openTodo: () => opening } as unknown as BoardService,
        () => calls.push("close"),
        async () => {
            calls.push("open");
            return true;
        },
        () => calls.push("proof"),
    );
    const pending = composer.open({});
    composer.stop();
    composer.stop();
    finish({ binding: { id: "old" } });
    await assert.rejects(pending);
    assert.deepEqual(calls, []);
});

test("an unregistered SSH TODO leaves the native registration dialog and releases its draft", async (context) => {
    const previous = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", new EventTarget());
    context.after(() => Reflect.set(globalThis, "window", previous));
    const close = context.mock.fn();
    const navigate = context.mock.fn(async () => "registration");
    const draft = { binding: { id: "ssh-todo" }, navigate };
    const composer = bindTodoComposer(
        { navigate: async () => undefined } as unknown as DesktopConnection,
        { openTodo: async () => draft } as unknown as BoardService,
        close,
        async (start, _origin, options) => {
            assert.equal(typeof start, "function");
            if (typeof start !== "function") return false;
            assert.equal(await start(), "registration");
            options?.closed?.();
            return false;
        },
        context.mock.fn(),
    );
    const registration = { ok: true, registration: true };
    assert.deepEqual(await composer.open({}), registration);
    assert.deepEqual(await composer.open({}), registration);
    composer.stop();
    assert.equal(navigate.mock.callCount(), 2);
    assert.equal(close.mock.callCount(), 2);
});
