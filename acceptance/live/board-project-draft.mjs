import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { nativeNewConversationMarkers } from "../../dist/extensions/desktop/cloud-composer.js";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { windowRpcSource } from "../../dist/runtime/window-rpc.js";
import { cloudFixture } from "./cloud-fixture.mjs";
import { open } from "./compatibility/connection.mjs";
import { requestIdentity, verifyCompletion } from "./compatibility/held-turn.mjs";
import { record, trial } from "./compatibility/trial.mjs";
import {
    model,
    modelSeen,
    openDrawer,
    scriptModelResponse,
    until,
} from "./composer/native-composer-cdp.mjs";

const name = "ComposerProject";
const stickyExample = process.env.BOARD_STICKY === "1";
const answer = "已同步会话状态，并保留了你的便签。";
const root = `/home/tester/ChatGPT/${name}`;
const {
    version,
    roles,
    native = false,
    delay: pause = 32400,
} = JSON.parse(readFileSync("/case.json", "utf8"));
const selection = version === "26.1218.51550" ? "q" : "Z";
const board =
    'document.querySelector("[data-codex-enhancer-wide-board]")?.firstElementChild?.shadowRoot';
const ui = (id) => `${board}?.getElementById("${id}")`;
const editor =
    '[...document.querySelectorAll(".ProseMirror[contenteditable=true]")].findLast(el=>el.checkVisibility())';
const overlay = 'document.querySelector("[data-codex-enhancer-conversation-scrim]")';

function trustFolder(path) {
    const dialogs = [...document.querySelectorAll("[role=dialog],dialog")].filter(
        (el) =>
            el.checkVisibility() &&
            [...el.querySelectorAll("*")].some(
                (child) => child.checkVisibility() && child.textContent.trim() === path,
            ),
    );
    if (!dialogs.length) return false;
    const buttons = [...dialogs[0].querySelectorAll("button")].filter(
        (el) => el.checkVisibility() && el.textContent.trim() === "Trust folder",
    );
    if (dialogs.length !== 1 || buttons.length !== 1) throw Error("ambiguous project folder trust");
    buttons[0].click();
    return true;
}

async function createProject(client) {
    assert.equal(process.env.HOME, "/home/tester");
    assert.equal(process.env.CODEX_HOME, "/home/tester/codex");
    await mkdir("/home/tester/ChatGPT", { recursive: true });
    await mkdir(root);
    assert.deepEqual(await readdir(root), []);
    const { accountId, userId } = await client.evaluate(desktopWorldSource({ kind: "context" }));
    const created = client.evaluate(
        desktopWorldSource({
            accountId,
            userId,
            hostId: "local",
            kind: "project-registry",
            action: "create",
            name,
            roots: [root],
        }),
    );
    await until(() => Promise.race([created, client.call(trustFolder, root)]), "isolated project");
    const project = await created;
    assert.equal(project.hostId, "local");
    assert.deepEqual(project.roots, [root]);
    assert(project.id);
    return project.id;
}

function nativeState(load, { draftId, selection }) {
    const { scope } = load("iDH4").l();
    const projects = load("ndjw"),
        drafts = load("V3rO");
    const threadId = draftId && scope.get(drafts.T, draftId);
    return {
        currentDraft: scope.get(drafts.R, "new-conversation"),
        selected: scope.get(projects[selection]),
        threadId,
        assignment: threadId && scope.get(projects.W)?.[threadId],
        roots: threadId && scope.get(projects.a, threadId),
    };
}

function cards() {
    const root = document.querySelector("[data-codex-enhancer-wide-board]").firstElementChild
        .shadowRoot;
    return [...root.querySelectorAll(".card[data-id]")].map((el) => ({
        id: el.dataset.id,
        label: el.querySelector(".project-tag summary")?.textContent.trim() ?? null,
    }));
}

async function click(client, element) {
    await until(
        () => client.evaluate(`!!(${element})?.checkVisibility() && !(${element}).disabled`),
        element,
    );
    await client.evaluate(`(${element}).click()`);
}

async function choose(client, id, value) {
    const picker = ui(id);
    await click(client, picker);
    const selected = JSON.stringify(value);
    const row = `[...${board}.querySelectorAll('[role=option]')].find(el=>el.checkVisibility()&&el.dataset.optionId===${selected})`;
    await click(client, row);
    await until(
        () => client.evaluate(`${picker}.dataset.value===${selected}`),
        `selected ${value}`,
    );
}

async function refresh(client) {
    const button = ui("refresh");
    const ready = () =>
        until(() => client.evaluate(`${button}?.ariaDisabled==="false"`), "board refreshed");
    await ready();
    assert(
        await client.evaluate(
            `(async()=>{ ${button}.click(); await Promise.resolve(); return ${button}.ariaDisabled==="true"; })()`,
        ),
    );
    await ready();
}

async function openDraft(client, projectId) {
    await openDrawer(client);
    await refresh(client);
    await click(client, ui("new-session"));
    await choose(client, "new-project", projectId);
    await click(client, ui("new-target-open"));
    await until(
        () =>
            client.evaluate(
                `!!${overlay} && !document.querySelector("[data-codex-enhancer-conversation-loading]") && !!${editor}`,
            ),
        "native draft",
    );
}

async function openNativeDraft(client, projectId) {
    await client.evaluate(
        cloudFixture(
            async (load, { markers, projectId }) => {
                const entries = Object.keys(load.m).filter((id) =>
                    markers.every((marker) => load.m[id]?.toString().includes(marker)),
                );
                if (entries.length !== 1) throw Error("ambiguous native conversation entry");
                const { scope } = load("iDH4").l();
                await load(entries[0]).startNewConversation(scope, {
                    activeProject: { projectKind: "local", projectId },
                    codexAppMode: "codex",
                    freshDraft: true,
                    prefillComposerMode: "local",
                });
            },
            JSON.stringify({ markers: nativeNewConversationMarkers, projectId }),
        ),
    );
    await until(() => client.evaluate(`!!${editor}`), "native editor");
}

async function sendDraft(client, nativeId) {
    const { evaluate, send } = client;
    const state = (draftId) =>
        evaluate(cloudFixture(nativeState, JSON.stringify({ draftId, selection })));
    const { currentDraft: draft } = await state();
    assert.match(draft, /^client-new-thread:/);
    const opened = performance.now();
    const prompt = stickyExample ? "复查侧栏拖拽后的状态同步" : `draft-${crypto.randomUUID()}`;
    if (stickyExample)
        scriptModelResponse(prompt, [
            () => ({
                id: "fixture-final",
                type: "message",
                role: "assistant",
                phase: "final_answer",
                content: [{ type: "output_text", text: answer }],
            }),
        ]);
    await evaluate(`${editor}.focus()`);
    await send("Input.insertText", { text: prompt });
    await delay(pause);
    const before = await state(draft);
    assert.deepEqual(before.selected, { type: "local", projectId: nativeId });
    assert.equal(before.currentDraft, draft);
    assert(!before.threadId);
    assert.equal(modelSeen.length, 0);
    if (!native) assert.deepEqual(await client.call(cards), []);
    const elapsed = Math.round(performance.now() - opened);
    record("before-send", { elapsed, ...before });
    for (const type of ["rawKeyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
            type,
            key: "Enter",
            code: "Enter",
            windowsVirtualKeyCode: 13,
        });
    const after = await until(async () => {
        const current = await state(draft);
        return current.assignment && current;
    }, "native binding and project assignment");
    record("native-binding", { draft, ...after });
    assert.deepEqual(after.assignment, { projectKind: "local", projectId: nativeId });
    assert.deepEqual(after.roots, [root]);
    return { elapsed, draft, threadId: after.threadId, prompt };
}

async function verifyTurn(read, threadId, prompt) {
    const readThread = async () => {
        const { thread } = await read("thread/read", { threadId, includeTurns: true });
        assert.equal(thread.id, threadId);
        assert.equal(thread.cwd, root);
        assert.equal(thread.turns.length, 1);
        return thread;
    };
    await until(
        () => modelSeen.some((req) => requestIdentity(req).threadId === threadId),
        "native request for bound draft",
    );
    await verifyCompletion(async () => (await readThread()).turns[0]);
    const thread = await readThread();
    const sent = modelSeen.filter((req) => requestIdentity(req).threadId === threadId);
    assert.deepEqual(sent.map(requestIdentity), [{ threadId, turnId: thread.turns[0].id }]);
    assert(
        sent[0].input.some(
            (item) =>
                item.role === "user" &&
                item.content?.some(
                    (part) => part.type === "input_text" && part.text.trim() === prompt,
                ),
        ),
    );
    return readThread;
}

async function observeProject(client, projectId, threadId, readThread) {
    const deadline = performance.now() + 8000;
    return until(async () => {
        const beforeRefresh = await client.call(cards);
        const { projectId: initialProjectId } = await readThread();
        const labeled = beforeRefresh.some((row) => row.id === threadId && row.label === name);
        if ((initialProjectId === projectId && labeled) || performance.now() >= deadline)
            return { beforeRefresh, initialProjectId };
    }, "project assignment");
}

async function verifyNavigation(client, projectId) {
    assert.equal(await client.evaluate(`${ui("project-filter")}.dataset.value`), "all");
    await click(client, ui("project-filter"));
    await until(
        () => client.evaluate(`${board}.activeElement?.getAttribute("role")==="combobox"`),
        "project search focus",
    );
    const { data } = await client.send("Page.captureScreenshot", { format: "png" });
    writeFileSync("/evidence/switcher.png", Buffer.from(data, "base64"), { flag: "wx" });
    for (const type of ["keyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "Escape",
            code: "Escape",
            windowsVirtualKeyCode: 27,
        });
    await until(
        () =>
            client.evaluate(
                `${board}?.activeElement===${ui("project-filter")} && ${ui("project-filter")}?.ariaExpanded==="false"`,
            ),
        "Escape returned to the board title",
    );
    await click(client, ui("filters-open"));
    await click(client, `${ui("host-filter")}?.querySelector('[data-option-id="local"]')`);
    await until(
        () => client.evaluate(`${ui("host-filter")}.dataset.value==="local"`),
        "local board",
    );
    await choose(client, "project-filter", `project:${projectId}`);
    assert.equal(await client.evaluate(`${ui("project-filter")}.textContent.trim()`), name);
    const byProject = await client.call(cards);
    await choose(client, "project-filter", "daily");
    const byDefault = await client.call(cards);
    const reminder = await client.evaluate(`${ui("other-attention")}?.ariaLabel ?? null`);
    if (stickyExample) assert.equal(reminder, null);
    else assert.match(reminder ?? "", /待审阅 1 条/u);
    await click(client, ui(reminder ? "other-attention" : "all-sessions"));
    await until(
        () => client.evaluate(`${ui("project-filter")}.dataset.value==="all"`),
        "global board",
    );
    const global = await client.call(cards);
    return { byProject, byDefault, global, reminder };
}

async function verifyBoard(client, projectId, threadId, readThread) {
    const expected = native ? null : projectId;
    if (native) await openDrawer(client);
    else {
        await click(client, 'document.querySelector("[data-codex-enhancer-conversation-close]")');
        await until(() => client.evaluate(`!${overlay}`), "native overlay closed");
    }
    await until(
        async () => (await client.call(cards)).some((x) => x.id === threadId),
        "project card",
    );
    const initial = await observeProject(client, expected, threadId, readThread);
    await refresh(client);
    const afterRefresh = await client.call(cards);
    const excerpt = () =>
        client.evaluate(
            `${board}.querySelector('.card[data-id="${threadId}"] .card-excerpt')?.textContent ?? null`,
        );
    if (stickyExample) {
        await until(async () => (await excerpt()) === answer, "confirmed final answer");
        record("review-excerpt", { confirmed: true });
    } else assert.equal(await excerpt(), null, "unmarked answer shown as a result");
    const { data } = await client.send("Page.captureScreenshot", { format: "png" });
    writeFileSync("/evidence/project.png", Buffer.from(data, "base64"), { flag: "wx" });
    if (stickyExample) {
        const { verifySticky } = await import("./board-sticky.mjs");
        await verifySticky(client, { board, ui, id: threadId, refresh, readThread });
        assert.equal(await excerpt(), null, "a deferred card kept its review excerpt");
    }
    const navigation = await verifyNavigation(client, projectId);
    const threadProjectId = (await readThread()).projectId;
    record("project-results", {
        threadId,
        projectId,
        threadProjectId,
        ...initial,
        afterRefresh,
        ...navigation,
    });
    const matches = [{ id: threadId, label: name }];
    assert.deepEqual(initial.beforeRefresh, matches);
    assert.deepEqual(afterRefresh, matches);
    assert.deepEqual(navigation.byProject, [{ id: threadId, label: null }]);
    assert.deepEqual(navigation.byDefault, []);
    assert.deepEqual(navigation.global, matches);
    assert.equal(initial.initialProjectId, expected);
    assert.equal(threadProjectId, expected);
}

async function scenario(client) {
    const nativeId = await createProject(client);
    const hosts = await client.evaluate(windowRpcSource());
    assert.equal(hosts.length, 1);
    const [local] = hosts;
    assert.equal(local.hostId, "local");
    const read = (method, params) =>
        client.evaluate(windowRpcSource({ ...local, method, params, timeoutMs: 8000 }));
    const project = await until(async () => {
        const page = await read("project/list", { limit: 100 });
        const matches = page.data.filter((p) => p.roots.some((r) => r.path === root));
        return matches.length === 1 && matches[0];
    }, "local project published");
    assert.equal(project.name, name);
    assert(project.id);
    if (native) await openNativeDraft(client, nativeId);
    else await openDraft(client, project.id);
    const { prompt, ...sent } = await sendDraft(client, nativeId);
    const readThread = await verifyTurn(read, sent.threadId, prompt);
    await verifyBoard(client, project.id, sent.threadId, readThread);
    return { ...sent, native, nativeId, projectId: project.id };
}

async function exercise() {
    assert(Number.isSafeInteger(pause) && pause >= 0 && pause <= 2147483647);
    const { client, close } = await open(roles);
    return trial("project-board", () => scenario(client), {
        close: async () => {
            const { initial, final, active } = await close();
            assert.equal(active, 1);
            assert.deepEqual(final, initial);
        },
    });
}

try {
    const result = await trial("window", exercise, {
        disconnect: () => model.closeAllConnections(),
        stop: () => model.close(),
    });
    record("project-draft", result);
    process.exit(0);
} catch (error) {
    console.error(error);
    process.exit(1);
}
