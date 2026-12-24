import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import {
    captureWindow,
    mark,
    modelSeen,
    scriptModelResponse,
    seedIdentity,
    until,
} from "./native-composer-cdp.mjs";
import { withPeerAppServer } from "./native-peer.mjs";

const page = "[data-codex-enhancer-wide-board]";
const scrim = "[data-codex-enhancer-conversation-scrim]";
const root = `document.querySelector('${page}')?.firstElementChild?.shadowRoot`;
const snapshot = "data-codex-enhancer-workspace-navigation";
const event = "codex-enhancer:workspace-navigation";
const editor = `[...document.querySelectorAll('.ProseMirror[contenteditable=true]')].find(x=>x.checkVisibility())`;
const card = (thread, selector) =>
    `${root}?.querySelector('.card[data-id="${thread}"] ${selector}')`;

async function wideBoard(client) {
    const expand = `document.querySelector('[data-codex-enhancer-tasks]')?.shadowRoot?.getElementById('board-expand')`;
    await until(() => client.evaluate(`Boolean(${expand})`), "wide board button");
    await client.evaluate(`${expand}.click()`);
    await until(() => client.evaluate(`Boolean(${root}?.getElementById('board'))`), "wide board");
    await until(
        () => client.evaluate(`document.querySelector('${page}')?.hasAttribute('${snapshot}')`),
        "workspace subscription",
    );
    await client.call(
        ({ page, snapshot, event }) => {
            const panel = document.querySelector(page);
            const updates = [JSON.parse(panel.getAttribute(snapshot))];
            window.navigationLive = { panel, updates };
            panel.addEventListener(event, () =>
                updates.push(JSON.parse(panel.getAttribute(snapshot))),
            );
        },
        { page, snapshot, event },
    );
}

async function openCard(client, thread) {
    const title = card(thread, ".card-title");
    await until(() => client.evaluate(`Boolean(${title})`), "wide board session card");
    await client.evaluate(
        `(() => { const button = ${title}; const group = button.closest('details'); if (group) group.open = true; button.focus(); button.click(); })()`,
    );
    await until(
        () =>
            client.evaluate(
                `Boolean(document.querySelector('[data-codex-enhancer-conversation-toggle]'))`,
            ),
        "native conversation title actions",
    );
}

async function archiveCurrent(client, thread) {
    await wideBoard(client);
    await openCard(client, thread);
    await client.evaluate(
        `document.querySelector('[data-codex-enhancer-conversation-close]').click()`,
    );
    const archive = card(thread, '[data-action="archive"]');
    await until(
        () =>
            client.evaluate(`(() => {
            const button = ${archive};
            if (!button || button.disabled) return false;
            button.focus();
            if (!button.matches(':focus') ||
                !button.checkVisibility({opacityProperty:true, visibilityProperty:true})) return false;
            button.click();
            return true;
        })()`),
        "archivable current session",
    );
    const update = await until(
        () =>
            client.evaluate(
                `window.navigationLive.updates.find(x=>x.reason === 'archive-fallback')`,
            ),
        "native archive fallback",
    );
    assert.equal(
        await client.evaluate(`window.navigationLive.panel === document.querySelector('${page}')`),
        true,
    );
    await until(() => client.evaluate(`!${card(thread, ".card-title")}`), "archived card removed");
    mark("archive-retains-wide-board", { thread, update, samePanel: true });
    await verifyArchiveReadAccess(client, thread);
}

async function boardRequest() {
    const { connectBoard } = createRequire(import.meta.url)("./dist/compat/client.js");
    return (await connectBoard("state/session-board")).request;
}

async function verifyArchiveReadAccess(client, id, request = undefined) {
    request ??= await boardRequest();
    await until(async () => {
        const { archivedSessions } = await request("/api/sessions");
        return archivedSessions.some((card) => card.id === id && card.canOpen);
    }, "confirmed archive history entry");
    const before = await client.evaluate("location.pathname + location.search");
    await assert.rejects(request("/api/open", { id }), /恢复后可继续对话/);
    const transcript = await request("/api/archive-read", { id });
    assert(
        transcript.turns.some(({ messages }) =>
            messages.some(({ role }) => role === "userMessage"),
        ),
    );
    assert.equal(await client.evaluate("location.pathname + location.search"), before);
    assert.equal(await client.evaluate(`Boolean(document.querySelector('${scrim}'))`), false);
    mark("archived-session-opens-only-in-history", {
        id,
        transcriptRead: true,
        routePreserved: true,
    });
}

async function archiveInAnotherProcess(beforeArchive) {
    return withPeerAppServer(async ({ request, completeTurn }) => {
        const { thread } = await request("thread/start", { cwd: process.cwd() });
        const prompt = "Isolated conversation from another App Server";
        scriptModelResponse(prompt, [
            () => ({
                id: "fixture-peer-reply",
                type: "message",
                role: "assistant",
                phase: "final_answer",
                content: [{ type: "output_text", text: "Reply from the peer session" }],
            }),
        ]);
        const turn = await completeTurn(thread.id, prompt);
        const before = await beforeArchive(thread.id, turn);
        await request("thread/archive", { threadId: thread.id });
        return { id: thread.id, before };
    });
}

async function verifyExternalArchive(client) {
    const request = await boardRequest();
    const listedActive = async (id) => {
        const { sessions } = await request("/api/sessions");
        return sessions.find((row) => row.id === id && !row.archived);
    };
    const { id, before } = await archiveInAnotherProcess((id, turn) =>
        until(async () => {
            await seedIdentity(client);
            const { sessions } = await request("/api/refresh", {});
            return sessions.find(
                (row) =>
                    row.id === id &&
                    !row.archived &&
                    !row.readOnly &&
                    row.canOpen &&
                    row.canArchive &&
                    row.archiveTurnId === turn,
            );
        }, "writable session before external archive"),
    );
    await seedIdentity(client);
    const staleCard = Boolean(await listedActive(id));
    await assert.rejects(request("/api/open", { id }), /恢复后可继续对话/);
    await assert.rejects(request("/api/preview-reply", { id }), /已归档/);
    const { version, inputVersion, sectionVersion, updatedAt } = before;
    const { item: archive } = await request("/api/archive", {
        id,
        version,
        inputVersion,
        sectionVersion,
        updatedAt,
        turnId: before.archiveTurnId,
        inputKey: before.archiveInputKey,
        attemptId: crypto.randomUUID(),
    });
    assert.equal(archive.status, "rejected");
    assert.equal(archive.archivedAt, undefined);
    await assert.rejects(
        request("/api/state", {
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "archived note must be refused",
        }),
        /已归档/,
    );
    await verifyArchiveReadAccess(client, id, request);
    assert.deepEqual(await request("/api/archive-restore", { id }), { restored: true });
    const after = await until(() => listedActive(id), "restored session");
    assert.equal(after.note, before.note);
    assert.match((await request("/api/preview-reply", { id })).html, /Reply from the peer session/);
    await assert.rejects(request("/api/archive-read", { id }), /未确认此会话已归档/);
    mark("external-archive-history-and-restore", {
        id,
        staleCard,
        restored: true,
        archivedNoteRejected: true,
        archivedPreviewRejected: true,
        duplicateArchiveRejected: true,
        restoredPreviewRead: true,
    });
}

async function activeDirectory(request) {
    const { sessions, recoveringSessions, scanningSessions } = await request("/api/refresh", {});
    assert.deepEqual(recoveringSessions, []);
    assert.equal(scanningSessions?.length ?? 0, 0);
    const active = sessions.filter((session) => !session.archived);
    assert.ok(
        active.every((session) => session.canOpen),
        "visible native sessions must remain openable",
    );
    const ids = active.map(({ id }) => id).sort();
    assert.equal(new Set(ids).size, ids.length);
    return ids;
}

async function confirmFirstTurn(client, text, request, previous) {
    const reply = Promise.withResolvers();
    scriptModelResponse(
        text,
        Array(4).fill(async () => {
            await reply.promise;
            return {
                id: "draft-reply",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "isolated draft response" }],
            };
        }),
    );
    try {
        await client.button("Send");
        const promoted = await until(
            () =>
                client.evaluate(
                    `window.navigationLive.updates.findLast(x=>x.reason === 'draft-submitted' && x.page.kind === 'conversation')`,
                ),
            "native draft promoted to formal conversation",
        );
        const { threadId } = promoted.page.conversation;
        const active = await until(async () => {
            const { sessions } = await request("/api/refresh", {});
            return sessions.find(({ id, state }) => id === threadId && state === "in_progress");
        }, "verified first turn in progress");
        assert.ok(active.archiveTurnId);
        assert.equal(active.canDefer, false);
        assert.deepEqual(await activeDirectory(request), [...previous, threadId].sort());
        assert.ok(
            await client.evaluate(
                `window.navigationLive.scrim === document.querySelector('${scrim}') && !!document.querySelector('[data-codex-enhancer-mode]')`,
            ),
        );
        const toggle = `document.querySelector('[data-codex-enhancer-conversation-toggle]')`;
        await until(
            () => client.evaluate(`!!${toggle}?.checkVisibility()`),
            "first turn focus control",
        );
        await client.evaluate(`${toggle}.click()`);
        await until(
            () => client.evaluate(`window.navigationLive.panel.inert`),
            "first turn focused",
        );
        await captureWindow(client, "first-turn-focus");
        await client.evaluate(`${toggle}.click()`);
        assert.ok(
            await client.evaluate(
                `!window.navigationLive.panel.inert && window.navigationLive.scrim === document.querySelector('${scrim}')`,
            ),
        );
        mark("first-turn-confirmed", {
            threadId,
            turn: active.archiveTurnId,
            count: 1,
            focus: true,
        });
        return promoted;
    } finally {
        reply.resolve();
    }
}

async function openBoardDraft(client) {
    const open = `${root}?.getElementById('new-session')`;
    await until(
        () => client.evaluate(`Boolean(${open} && !${open}.disabled)`),
        "board new session button",
    );
    await client.evaluate(`${open}.click()`);
    await until(
        () =>
            client.evaluate(`(() => {
        const root = ${root};
        if (root?.getElementById('new-target')?.open) root.getElementById('new-target-open').click();
        return !!document.querySelector('${scrim}') && !document.querySelector('[data-codex-enhancer-conversation-loading]') && !!${editor};
    })()`),
        "board-owned native draft editor",
    );
    await client.evaluate(
        `window.navigationLive.scrim = document.querySelector('${scrim}'); ${editor}.focus()`,
    );
}

async function revisitDraft(client, view, text) {
    const close = `document.querySelector('[data-codex-enhancer-conversation-close]')`;
    await until(() => client.evaluate(`!!${close}?.checkVisibility()`), "draft close control");
    await client.evaluate(`${close}.click()`);
    await until(() => client.evaluate(`!document.querySelector('${scrim}')`), "draft closed");
    await client.evaluate(`${root}.getElementById('board-collapse').click()`);
    assert.equal(await client.evaluate(`${editor}.textContent`), text);
    await view(client, "native");
    const native = await until(
        () =>
            client.evaluate(`(() => {
            const input = ${editor};
            if (input) return { draft: input.textContent };
            if (document.body.innerText.includes("This chat is archived")) return { archived: true };
        })()`),
        "native draft or restored archive page",
    );
    if ("draft" in native) assert.equal(native.draft, text);
    mark("native-page-after-draft", { archived: native.archived === true });
    await view(client, "enhancer");
    await wideBoard(client);
    await openBoardDraft(client);
    await until(
        () => client.evaluate(`${editor}.textContent === ${JSON.stringify(text)}`),
        "draft restored",
    );
    await captureWindow(client, "restored-draft");
}

async function sendBoardDraft(client, view) {
    const request = await boardRequest();
    const before = await activeDirectory(request);
    await openBoardDraft(client);
    assert.deepEqual(await activeDirectory(request), before);
    await captureWindow(client, "empty-draft");
    const text = "navigation acceptance first message from board draft";
    await client.send("Input.insertText", { text });
    await until(
        () =>
            client.evaluate(
                `Boolean([...document.querySelectorAll('button[aria-label="Send"]')].find(x => x.checkVisibility() && !x.disabled))`,
            ),
        "native draft send button",
    );
    assert.deepEqual(await activeDirectory(request), before);
    await revisitDraft(client, view, text);
    assert.deepEqual(await activeDirectory(request), before);
    mark("unsubmitted-draft", { active: before.length, additional: 0, restored: true });
    const promoted = await confirmFirstTurn(client, text, request, before);
    await until(
        () => client.evaluate(`document.body.innerText.includes('isolated draft response')`),
        "model reply in live draft timeline",
    );
    await captureWindow(client, "first-turn");
    assert.ok(modelSeen.some((request) => JSON.stringify(request).includes(text)));
    assert.equal(
        await client.evaluate(
            `window.navigationLive.panel === document.querySelector('${page}') && window.navigationLive.scrim === document.querySelector('${scrim}')`,
        ),
        true,
    );
    const threadId = promoted.page.conversation.threadId;
    const dispatches = (await readFile("logs/desktop.log", "utf8"))
        .split("\n")
        .filter(
            (line) =>
                line.startsWith("[AppServerConnection] response_routed") &&
                line.includes(`conversationId=${threadId} `) &&
                line.includes("method=turn/start "),
        );
    assert.equal(dispatches.length, 1);
    assert.ok(dispatches[0].includes("errorCode=null"));
    mark("board-draft-promotion", {
        promoted,
        samePanel: true,
        sameScrim: true,
        dispatches: dispatches.length,
        identity: "isolated account atoms",
    });
}

async function leaveByNativeNavigation(client, thread, unsent) {
    await seedIdentity(client);
    await client.evaluate(`document.querySelector('${scrim}').click()`);
    await openCard(client, thread);
    await until(
        () => client.evaluate(`${editor}.textContent === ${JSON.stringify(unsent)}`),
        "original unsent reply",
    );
    mark("unsent-reply-restored", { thread });
    await client.evaluate(
        `document.querySelector('[data-codex-enhancer-conversation-toggle]').click()`,
    );
    const point = await until(
        () =>
            client.call(() => {
                const choice = [
                    ...document.querySelectorAll(
                        'button,a,[role="button"],[data-sidebar-destination]',
                    ),
                ].find(
                    (element) =>
                        element.checkVisibility({ visibilityProperty: true }) &&
                        [element.getAttribute("aria-label"), element.innerText?.trim()].some(
                            (text) => text?.toLowerCase() === "new chat",
                        ),
                );
                if (!choice) return null;
                const bounds = choice.getBoundingClientRect();
                return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
            }),
        "visible native New chat control in expanded layout",
    );
    const previous = await client.evaluate(
        `JSON.parse(document.querySelector('${page}').getAttribute('${snapshot}'))`,
    );
    assert.equal(previous.page.conversation.threadId, thread);
    await client.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        button: "left",
        clickCount: 1,
        ...point,
    });
    await client.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        button: "left",
        clickCount: 1,
        ...point,
    });
    await until(
        () =>
            client.evaluate(
                `!document.querySelector('${page}') && !document.querySelector('${scrim}') && !document.querySelector('[data-app-shell-active-page="true"] [data-above-composer-conversation-id]')`,
            ),
        "native New Chat exits wide board",
    );
    const result = await client.call(() => {
        const { panel, scrim } = window.navigationLive;
        return {
            retired: !panel.isConnected && !scrim.isConnected,
            oldBoardFocused: panel.contains(document.activeElement),
            connectedFocus: Boolean(document.activeElement?.isConnected),
        };
    });
    assert.deepEqual(result, { retired: true, oldBoardFocused: false, connectedFocus: true });
    mark("user-navigation-retires-board", { ...result, from: thread });
}

export async function navigationLifecycle(client, thread, nextThread, unsent, view) {
    await archiveCurrent(client, thread);
    await sendBoardDraft(client, view);
    await leaveByNativeNavigation(client, nextThread, unsent);
    if (process.env.HOST_TASKS_LIVE === "1") await verifyExternalArchive(client);
}
