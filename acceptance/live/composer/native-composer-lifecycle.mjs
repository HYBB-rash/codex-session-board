import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
    connect,
    mark,
    modelSeen,
    openNativeWindow,
    seedIdentity,
    targets,
    until,
} from "./native-composer-cdp.mjs";
import { observeWindowRequests } from "./native-composer-requests.mjs";
import {
    board,
    button,
    call,
    editor,
    editorText,
    evaluate,
    first,
    focus,
    newTodo,
    pressEnter,
    saveButton,
    scrim,
    target,
    todoStore,
    type,
    ui,
} from "./native-composer-ui.mjs";

async function ordinarySend() {
    await until(
        async () => {
            await button("Skip");
            return evaluate('!!document.querySelector("[data-app-shell-workspace]")');
        },
        "native shell",
        30000,
    );
    const sendButton = `[...document.querySelectorAll('button[aria-label="Send"]')].find(x=>x.checkVisibility())`;
    await until(() => evaluate(`Boolean(${editor} && ${sendButton})`), "ordinary composer");
    const ordinary = "ordinary native send to isolated model";
    await focus();
    await type(ordinary);
    await until(
        () => evaluate(`Boolean(${sendButton} && !${sendButton}.disabled)`),
        "ordinary send enabled",
    );
    await evaluate(`${sendButton}.click()`);
    await until(
        () => modelSeen.some((x) => JSON.stringify(x.input).includes(ordinary)),
        "ordinary reaches real App Server and loopback model",
    ).catch(async (error) => {
        mark("ordinary-diagnostic", {
            body: await evaluate("document.body.innerText"),
            calls: modelSeen.length,
            wire: (await readFile("logs/desktop.log", "utf8"))
                .split("\n")
                .filter((x) => x.includes("thread/start") || x.includes("turn/start"))
                .slice(-20),
        });
        throw error;
    });
    const starts = await until(async () => {
        const logs = (await readFile("logs/desktop.log", "utf8")).split("\n");
        const result = Object.fromEntries(
            ["thread/start", "turn/start"].map((method) => [
                method,
                logs.filter(
                    (line) =>
                        line.startsWith("[AppServerConnection] response_routed") &&
                        line.includes(`method=${method} `) &&
                        line.includes("errorCode=null"),
                ).length,
            ]),
        );
        return result["turn/start"] === 1 && result;
    }, "real successful native thread and turn start");
    assert.deepEqual(starts, { "thread/start": 1, "turn/start": 1 });
    mark("ordinary-delivered", {
        nativeRequests: starts,
        inputMatches: true,
        modelCalls: modelSeen.length,
    });
}
async function pendingSave() {
    await newTodo();
    await focus();
    await type("old window draft closing with write outstanding");
    const rpc = process.env.APP_BUILD?.startsWith("26.1209.");
    if (rpc) await observeWindowRequests("late");
    else await writeFile("/home/tester/delay-one-save", "");
    await evaluate(`${saveButton}.click()`);
    const destination = await until(
        () =>
            rpc
                ? evaluate("window.todoRequestTrace.destination")
                : readFile("/home/tester/save-reached-storage", "utf8"),
        "real pending storage publication",
    );
    await until(() => evaluate(`!${scrim}`), "close old editor while save pending");
    await newTodo();
    await focus();
    await type("independent reopened draft before old reply");
    if (rpc) await evaluate("window.finishTodoWrite()");
    else await writeFile("/home/tester/release-old-save", "");
    const old = await until(
        () => readFile(destination, "utf8").then(JSON.parse),
        "underlying cancelled-view save still published",
    );
    await sleep(550);
    assert.equal(old.input.text, "old window draft closing with write outstanding");
    assert.equal(await editorText(), "independent reopened draft before old reply");
    assert.ok(await evaluate(`Boolean(${scrim} && ${saveButton})`));
    assert.equal(modelSeen.length, 0);
    mark("save-in-flight-release", {
        oldRevision: old.revision,
        reopenedDraftPreserved: true,
    });
}
async function replaceEditor() {
    await newTodo();
    const mounted = await evaluate(
        `${editor}.focus(); window.__priorComposerEditor=${editor}; Boolean(window.__priorComposerEditor?.isConnected)`,
    );
    assert.equal(mounted, true);
    await type("old draft with a mounted editor");
    await until(
        () => editorText().then((text) => text === "old draft with a mounted editor"),
        "input in first mounted editor",
    );
    await evaluate(`document.querySelector('[data-codex-enhancer-conversation-scrim]').click()`);
    await until(() => evaluate(`!${scrim}`), "first editor closed");
    await newTodo();
    const ownership = await evaluate(
        `({different:${editor}!==window.__priorComposerEditor,oldConnected:window.__priorComposerEditor.isConnected,text:${editor}.textContent})`,
    );
    assert.equal(ownership.different, true);
    assert.equal(ownership.text, "");
    await focus();
    await type("replacement native editor owns this draft");
    await until(
        () => editorText().then((text) => text === "replacement native editor owns this draft"),
        "input in replacement editor",
    );
    await pressEnter();
    await until(() => evaluate(`!${scrim}`), "replacement editor saved");
    const folder = await todoStore();
    const names = await until(async () => {
        const saved = (await readdir(folder)).filter((name) => name.endsWith(".json"));
        return saved.length && saved;
    }, "persisted replacement draft");
    assert.equal(names.length, 1);
    const [name] = names;
    const persisted = JSON.parse(await readFile(`${folder}/${name}`));
    assert.equal(persisted.input.text, "replacement native editor owns this draft");
    assert.equal(modelSeen.length, 0);
    mark("native-editor-replacement", { ...ownership, onlyReplacementSaved: true });
}

async function twoWindows(identity) {
    await call(openNativeWindow);
    const secondTarget = await until(
        async () => (await targets()).find((x) => x.id !== target.id),
        "second actual desktop window",
    );
    const secondWindow = connect(secondTarget);
    try {
        assert.deepEqual(await seedIdentity(secondWindow), identity);
        const markerA = "first native window unique draft";
        const markerB = "second native window unique draft";
        async function typeWindow(client, marker) {
            await client.send("Page.bringToFront");
            if (!(await client.evaluate(`Boolean(${ui("#board")})`)))
                await client.evaluate(
                    "document.querySelector('[data-codex-enhancer-item=\"session-board\"]')?.click()",
                );
            await until(
                () =>
                    client.evaluate(`Boolean(${ui("#new-todo")} && !${ui("#new-todo")}.disabled)`),
                "enabled TODO in each window",
            );
            await client.evaluate(`${ui("#new-todo")}.click()`);
            await until(
                () => client.evaluate(`${ui("#new-target-open")}?.checkVisibility()`),
                "target chooser in each window",
            );
            await client.evaluate(`${ui("#new-target-open")}.click()`);
            await until(
                () => client.evaluate(`Boolean(${saveButton} && ${editor})`),
                "ready editor in each window",
            ).catch(async (failure) => {
                mark("two-window-diagnostic", {
                    marker,
                    body: await client.evaluate("document.body.innerText"),
                    board: await client.evaluate(`${board}?.textContent?.slice(-1600)`),
                    role: await client.evaluate(
                        `Array.from(document.querySelectorAll('[data-codex-enhancer-conversation-scrim]')).length`,
                    ),
                });
                throw failure;
            });
            await client.evaluate(`${editor}.focus()`);
            await client.send("Input.insertText", { text: marker });
            assert.equal(await client.evaluate(`${editor}.textContent`), marker);
        }
        await typeWindow(first, markerA);
        await typeWindow(secondWindow, markerB);
        assert.equal(await first.evaluate(`${editor}.textContent`), markerA);
        assert.equal(await secondWindow.evaluate(`${editor}.textContent`), markerB);
        await first.evaluate(`${saveButton}.click()`);
        await secondWindow.send("Page.bringToFront");
        await pressEnter(secondWindow);
        await until(() => first.evaluate(`!${scrim}`), "first window save closes");
        await until(() => secondWindow.evaluate(`!${scrim}`), "second window save closes");
        const directory = await todoStore();
        const rows = await until(async () => {
            const drafts = await Promise.all(
                (await readdir(directory))
                    .filter((name) => name.endsWith(".json"))
                    .map((name) => readFile(`${directory}/${name}`, "utf8").then(JSON.parse)),
            );
            const rows = drafts.filter((row) => [markerA, markerB].includes(row.input.text));
            return rows.length >= 2 && rows;
        }, "both window records published");
        assert.equal(rows.length, 2);
        assert.equal(new Set(rows.map((row) => row.id)).size, 2);
        assert.deepEqual(new Set(rows.map((row) => row.input.text)), new Set([markerA, markerB]));
        assert.equal(modelSeen.length, 0);
        mark("two-real-windows", {
            windowIds: [target.id, secondTarget.id],
            draftIds: rows.map((row) => row.id),
            count: rows.length,
        });
    } finally {
        secondWindow.close();
    }
}

export { ordinarySend, pendingSave, replaceEditor, twoWindows };
