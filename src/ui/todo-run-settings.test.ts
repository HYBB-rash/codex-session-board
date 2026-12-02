import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { localHostId } from "../extensions/desktop/identity.js";
import type { TodoCard } from "../extensions/todo/service.js";
import { createTodoRunSettings } from "./todo-run-settings.js";

test("a late options response after reconnect cannot replace the current TODO options", async () => {
    const card: TodoCard = {
        id: "draft",
        hostId: localHostId,
        projectId: null,
        cwd: "/fixture",
        revision: 1,
        sequence: 1,
        accountScope: "account",
        storeId: "store",
        selection: { model: null, serviceTier: null },
        effort: null,
        preview: "",
        attachmentCount: 0,
        updatedAt: 1,
        status: "draft",
    };
    const replies: ((name: string) => void)[] = [];
    let renders = 0;
    const settings = createTodoRunSettings(
        () =>
            new Promise((resolve) => {
                replies.push((name) =>
                    resolve({ models: [], defaults: card.selection, warning: name }),
                );
            }),
        () => renders++,
    );
    const view = () => settings.view(card, true);
    assert.ok(view().disabled);
    assert.ok(view().disabled);
    assert.equal(replies.length, 1);
    settings.update([card], () => false);
    assert.ok(view().disabled);
    assert.equal(replies.length, 2);
    replies[1]?.("current");
    await setImmediate();
    assert.equal(view().warning, "current");
    replies[0]?.("old");
    await setImmediate();
    assert.equal(view().warning, "current");
    assert.equal(renders, 1);
});
