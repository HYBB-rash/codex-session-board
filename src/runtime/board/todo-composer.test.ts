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
