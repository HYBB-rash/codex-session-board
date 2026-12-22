import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { captureWindow, mark, scriptModelResponse, until } from "./native-composer-cdp.mjs";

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
        const binding = modules("iDH4");
        const current = new URL(entry.src).pathname === "/assets/348410.db75a7f5a0.js";
        const { scope } = current ? binding.l() : binding.lv();
        const local = modules("Dgwo").V(scope, "local");
        const { thread } = await local.sendRequest(
            "thread/read",
            { threadId, includeTurns: true },
            { timeoutMs: 8000 },
        );
        return { thread: thread.id, turns: thread.turns.map(({ id, status }) => ({ id, status })) };
    }, id);
}

const nativeChoices = ["ChatGPT Work", "Codex"];
const enhancedPath = [
    "Codex",
    "Enhancer",
    "Codex",
    "ChatGPT Work",
    "Enhancer",
    "ChatGPT Work",
    "Codex",
    "Enhancer",
    "ChatGPT Work",
    "Enhancer",
    "Codex",
    "ChatGPT Work",
];

async function sidebar(client, target) {
    const result = await client.call(() => {
        const tasks = document.querySelector("[data-codex-enhancer-tasks]");
        const recents = document.querySelector(
            '[data-app-action-sidebar-section-heading="Recents"]',
        );
        return {
            retained: tasks === window.modeBaseline.tasks,
            old: Boolean(tasks?.shadowRoot?.getElementById("sidebar-view")),
            tasks: Boolean(tasks?.shadowRoot?.querySelector(".tasks")?.checkVisibility()),
            recents: recents?.checkVisibility(),
            open: Boolean(document.querySelector("[data-codex-enhancer-page]")?.checkVisibility()),
        };
    });
    mark("mode-sidebar", { target, ...result });
    assert.deepEqual(result, {
        retained: true,
        old: false,
        tasks: target === "Enhancer",
        recents: target !== "Enhancer",
        open: false,
    });
}

export async function selectMode(client, target, { key, clickControl, enhanced }, keyboard) {
    await until(
        () =>
            client.evaluate(`(async () => {
        const control = ${trigger};
        const first = control.getBoundingClientRect();
        await new Promise(requestAnimationFrame);
        const {x, y, width, height} = control.getBoundingClientRect();
        return x === first.x && width > 0 && control.contains(document.elementFromPoint(x + width/2, y + height/2));
    })()`),
        "mode button is reachable after the sidebar animation",
    );
    await clickControl(client, trigger);
    await until(
        () => client.evaluate(`${trigger}.ariaExpanded === 'true' && ${menu}?.role === 'menu'`),
        "official menu",
    );
    const entries = await client.evaluate(`${rows}.map(item => item.innerText.split('\\n'))`);
    const choices = entries.map(([title]) => title);
    mark("mode-choices", { target, choices });
    assert.deepEqual(choices, enhanced ? [...nativeChoices, "Enhancer"] : nativeChoices);
    if (enhanced) assert.deepEqual(entries[2], ["Enhancer", "Organize sessions by status"]);
    if (enhanced && target === "Enhancer" && !keyboard) await captureWindow(client, "mode-menu");
    const option = `${rows}[${choices.indexOf(target)}]`;
    if (!keyboard) await clickControl(client, option);
    else {
        if (target === "Enhancer") {
            await key(client, "End", 35);
            await until(
                () => client.evaluate(`document.activeElement === ${option}`),
                "keyboard reachability",
            );
        } else await client.evaluate(`${option}.focus()`);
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
    const turn = active.turns[0].id;
    const service = actions.enhanced
        ? await (await import("./native-mode-service.mjs")).observeModes(client, id, turn)
        : undefined;
    await client.evaluate(
        `void (window.modeBaseline = { main: ${main}, editor: ${editor}, tasks: document.querySelector("[data-codex-enhancer-tasks]"), route: location.href }); ${editor}.focus()`,
    );
    await client.send("Input.insertText", { text: draft });
    await until(() => client.evaluate(`${editor}.textContent === '${draft}'`), "unsent input");
    if (actions.enhanced) await sidebar(client, "ChatGPT Work");
    await toggleRecents(client, clickControl);
    const path = actions.enhanced ? enhancedPath : ["Codex", "ChatGPT Work"];
    for (const [index, target] of path.entries()) {
        const choices = await selectMode(client, target, actions, index % 2 === 1);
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
        if (service) {
            await sidebar(client, target);
            if (index < 4) await captureWindow(client, target.toLowerCase().replace(" ", "-"));
            await service.check(target);
        } else mark("stock-mode", { active, target, choices, injected: await checkStock(client) });
    }
    return { turn, service };
}

async function checkReply(client, id, { turn, service }, visibleThread) {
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
    await service?.completed();
    mark(service ? "enhanced-continuity" : "stock-continuity", {
        build: process.env.APP_BUILD,
        id,
        turns,
        interrupts,
        injected: service ? true : await checkStock(client),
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
    if (!actions.enhanced) await checkStock(client);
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
