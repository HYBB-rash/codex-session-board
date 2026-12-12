import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mark, scriptModelResponse, until } from "./native-composer-cdp.mjs";

const trigger = `document.querySelector('[data-sidebar-navigation-root="true"] nav button[data-size="lg"][data-optically-align="start"][aria-haspopup="menu"]')`;
const menu = `document.getElementById(${trigger}.getAttribute('aria-controls'))`;
const rows = `[...${menu}.querySelectorAll('[role=menuitem]')]`;
const main = `document.querySelector('[data-app-shell-active-page="true"] [data-app-shell-main-surface]')`;
const draft = "unsent between modes";

async function checkStock(client) {
    const injected = await client.call(() => ({
        host: Boolean(window.__codexEnhancerHost || window.__officialBridgeHost),
        composer: Boolean(window.__codexEnhancerTodoNative),
        nodes: [...document.querySelectorAll("*")].filter((node) =>
            node.getAttributeNames().some((key) => key.startsWith("data-codex-enhancer-")),
        ).length,
    }));
    assert.deepEqual(injected, { host: false, composer: false, nodes: 0 });
    return injected;
}

async function toggleRecents(client, clickControl) {
    const section = `document.querySelector('[data-app-action-sidebar-section-heading="Recents"]')`;
    const toggle = `${section}.querySelector('[data-app-action-sidebar-section-toggle]')`;
    for (const expanded of [false, true]) {
        await clickControl(client, toggle);
        await until(
            () =>
                client.evaluate(`
            ${toggle}.ariaExpanded === '${expanded}' &&
            ${section}.dataset.appActionSidebarSectionCollapsed === '${!expanded}'
        `),
            `Recents expanded=${expanded}`,
        );
    }
}

async function readTurn(client, id) {
    return client.call(async (threadId) => {
        const entry = document.querySelector('script[type=module][src*="/assets/348410."]');
        const modules = (await import(entry.src)).__webpack_require__;
        const local = modules("Dgwo").V(modules("iDH4").lv().scope, "local");
        const { thread } = await local.sendRequest(
            "thread/read",
            { threadId, includeTurns: true },
            { timeoutMs: 8000 },
        );
        return { thread: thread.id, turns: thread.turns.map(({ id, status }) => ({ id, status })) };
    }, id);
}

async function select(client, target, { key, clickControl }) {
    await clickControl(client, trigger);
    await until(
        () => client.evaluate(`${trigger}.ariaExpanded === 'true' && ${menu}?.role === 'menu'`),
        "official menu",
    );
    const choices = await client.evaluate(`${rows}.map(item => item.innerText.split('\\n')[0])`);
    assert.deepEqual(choices, ["ChatGPT Work", "Codex"]);
    const option = `${rows}[${choices.indexOf(target)}]`;
    if (target === "Codex") await clickControl(client, option);
    else {
        await client.evaluate(`${option}.focus()`);
        await key(client, "Enter", 13);
    }
    await until(
        () =>
            client.evaluate(
                `${trigger}.ariaExpanded === 'false' && ${trigger}.ariaLabel.endsWith('${target}')`,
            ),
        `selected ${target}`,
    );
    return choices;
}

async function exerciseModes(client, id, actions) {
    const { editor, visibleThread, clickControl } = actions;
    const active = await until(async () => {
        const current = await readTurn(client, id);
        return current.turns[0]?.status === "inProgress" && current;
    }, "running turn");
    assert.equal(active.thread, id);
    assert.equal(active.turns.length, 1);
    await client.evaluate(
        `void (window.modeBaseline = { main: ${main}, editor: ${editor}, route: location.href }); ${editor}.focus()`,
    );
    await client.send("Input.insertText", { text: draft });
    await until(() => client.evaluate(`${editor}.textContent === '${draft}'`), "unsent input");
    await toggleRecents(client, clickControl);
    for (const target of ["Codex", "ChatGPT Work"]) {
        const choices = await select(client, target, actions);
        assert.equal(await visibleThread(client), id);
        assert.deepEqual(
            await client.evaluate(`({
            main: !!modeBaseline.main && modeBaseline.main === ${main},
            editor: modeBaseline.editor === ${editor},
            route: modeBaseline.route === location.href,
            draft: ${editor}.textContent,
        })`),
            { main: true, editor: true, route: true, draft },
        );
        assert.deepEqual(await readTurn(client, id), active);
        mark("stock-mode", { active, target, choices, injected: await checkStock(client) });
    }
    return active.turns[0].id;
}

async function checkReply(client, id, turn, visibleThread) {
    const expected = { thread: id, turns: [{ id: turn, status: "completed" }] };
    await until(async () => {
        const result = await readTurn(client, id);
        assert.deepEqual(result, expected);
        return client.evaluate(`${main}.innerText.includes('continued after mode selection')`);
    }, "original response");
    assert.equal(await visibleThread(client), id);
    const responses = (await readFile("logs/desktop.log", "utf8"))
        .split("\n")
        .filter(
            (line) => line.includes("response_routed") && line.includes(`conversationId=${id} `),
        );
    const turns = responses.filter((line) => line.includes("method=turn/start ")).length;
    const interrupts = responses.filter((line) => line.includes("method=turn/interrupt ")).length;
    assert.equal(turns, 1);
    assert.equal(interrupts, 0);
    mark("stock-continuity", {
        build: process.env.APP_BUILD,
        id,
        turns,
        interrupts,
        injected: await checkStock(client),
    });
}

export async function verifyModes(client, actions) {
    const { editor, startOrdinary, visibleThread } = actions;
    await until(
        async () => {
            await client.button("Skip");
            return client.evaluate(`!!(${trigger} && ${editor})`);
        },
        "official workspace",
        32000,
    );
    await checkStock(client);
    assert.ok(await client.evaluate(`${trigger}.ariaLabel.endsWith("ChatGPT Work")`));
    const prompt = "hold the response through mode selection";
    const { promise, resolve } = Promise.withResolvers();
    scriptModelResponse(
        prompt,
        Array(5).fill(async () => {
            await promise;
            return {
                id: "mode-reply",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "continued after mode selection" }],
            };
        }),
    );
    try {
        const id = await startOrdinary(client, prompt);
        const turn = await exerciseModes(client, id, actions);
        resolve();
        await checkReply(client, id, turn, visibleThread);
    } finally {
        resolve();
    }
}
