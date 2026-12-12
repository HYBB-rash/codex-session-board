import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { mark, until } from "./native-composer-cdp.mjs";
import {
    board,
    boardOpen,
    editTodo,
    evaluate,
    focus,
    newTodo,
    pressEnter,
    ready,
    record,
    saveButton,
    scrim,
    todoStore,
    type,
    ui,
} from "./native-composer-ui.mjs";

async function restorePermissions(card) {
    const first = await record(card, 1);
    first.input.settings.permission.mode = "full-access";
    first.input.settings.permission.approvalPolicy = "never";
    await writeFile(`${await todoStore()}/${card}.1.json`, JSON.stringify(first));
    await editTodo(card);
    await ready();
    assert.ok(await evaluate(`document.body.innerText.includes('Full access')`));
    await focus();
    await type(" after reopen");
    await pressEnter();
    await until(() => evaluate(`!${scrim}`), "save restored permissions");
    const restored = await record(card, 2);
    assert.equal(restored.input.settings.permission.mode, "full-access");
    assert.equal(restored.input.settings.permission.approvalPolicy, "never");
    mark("permission-setting-restored", restored.input.settings.permission);
    return restored;
}

async function rejectUnavailableWorktree(card, recorded) {
    recorded.input.settings.worktree = {
        startingState: { type: "branch", branchName: "main" },
        environmentConfigPath: null,
    };
    const path = `${await todoStore()}/${card}.2.json`;
    const savedBytes = JSON.stringify(recorded);
    await writeFile(path, savedBytes);
    await boardOpen();
    await until(
        () => evaluate(`${ui(`[data-todo-id="${card}"]`)}?.textContent.includes('after reopen')`),
        "board displays the latest saved revision",
    );
    await editTodo(card);
    const message = await until(
        () =>
            evaluate(
                `(() => {
                    const feedback = ${ui("#feedback")}?.textContent;
                    return feedback?.includes("原生输入栏未能恢复工作树设置") ? feedback : null;
                })()`,
            ),
        "unsupported worktree reports partial restore",
    ).catch(async (error) => {
        mark("worktree-restore-diagnostic", await evaluate(`${ui("#feedback")}?.textContent`));
        throw error;
    });
    assert.match(message, /草稿可能只恢复了一部分/);
    assert.equal(await evaluate(`Boolean(${saveButton})`), false);
    assert.equal(await readFile(path, "utf8"), savedBytes);
    await assert.rejects(readFile(`${await todoStore()}/${card}.3.json`), { code: "ENOENT" });
    mark("worktree-setting-unavailable", {
        reportedPartialRestore: true,
        savedRevisionUnchanged: true,
    });
}

async function replaySettings() {
    await newTodo();
    await focus();
    await type("legacy settings in an isolated projectless profile");
    await until(() => evaluate(`!${saveButton}.disabled`), "save settings fixture");
    await evaluate(`${saveButton}.click()`);
    await until(() => evaluate(`!${scrim}`), "save closes settings fixture");
    await boardOpen();
    const card = await until(
        () => evaluate(`${board}?.querySelector('[data-todo-id]')?.getAttribute('data-todo-id')`),
        "settings fixture card",
    );
    await rejectUnavailableWorktree(card, await restorePermissions(card));
}

export { replaySettings };
