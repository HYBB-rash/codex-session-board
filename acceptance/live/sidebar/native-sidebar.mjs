import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
    connect,
    enterEnhancer,
    holdModelResponse,
    mark,
    model,
    modelSeen,
    openDrawer,
    seedIdentity,
    targets,
    until,
} from "./native-composer-cdp.mjs";
import { navigationLifecycle } from "./native-navigation.mjs";
import { windowLifecycle } from "./native-sidebar-windows.mjs";

const tasks = "[data-codex-enhancer-tasks]";
const style = "[data-codex-enhancer-task-style]";
const scroll = "[data-app-action-sidebar-scroll]";
const section = "[data-app-action-sidebar-section-heading='Recents']";
const editor =
    "[...document.querySelectorAll('.ProseMirror[contenteditable=true]')].find(x=>x.checkVisibility())";
const pageRoot = "[data-codex-enhancer-page='session-board']";
const scrim = "[data-codex-enhancer-conversation-scrim]";
const modeControl = `document.querySelector('button[aria-label^="Switch mode"]')`;
const taskRoot = `document.querySelector("${tasks}")?.shadowRoot`;
const boardRoot = `document.querySelector("${pageRoot}")?.firstElementChild?.shadowRoot`;
const current = `JSON.parse(document.querySelector("${tasks}")?.getAttribute('data-codex-enhancer-main-conversation') || 'null')`;

function dom(client, selector) {
    const element = `document.querySelector(${JSON.stringify(selector)})`;
    return {
        exists: () => client.evaluate(`Boolean(${element})`),
        visible: () =>
            client.evaluate(`${element}?.checkVisibility({visibilityProperty:true}) === true`),
        click: () => client.evaluate(`${element}.click()`),
    };
}

async function shell(client) {
    await until(
        async () => {
            await client.button("Skip");
            return dom(client, "[data-app-shell-workspace]").exists();
        },
        "native shell",
        30000,
    );
    await until(dom(client, "[data-codex-enhancer-product-mode]").exists, "native product mode");
}

async function liveSections(client) {
    await until(
        () => client.evaluate(`Boolean(${taskRoot}?.querySelector('#board-expand'))`),
        "task sidebar enabled",
        30000,
    );
    const proof = await until(async () => {
        return (await readFile("logs/runtime.jsonl", "utf8"))
            .split("\n")
            .find(
                (line) =>
                    line.includes('"stage":"task-sidebar-surface"') &&
                    line.includes('"state":"ready"'),
            );
    }, "recognized sidebar binding");
    assert.ok(proof.includes(`"build":"${process.env.APP_BUILD}"`), proof);
}

async function board(client) {
    await openDrawer(client);
    await until(
        () => client.evaluate(`Boolean(${boardRoot}?.getElementById('board'))`),
        "production board",
    );
    await client.evaluate(`${boardRoot}.getElementById('board-collapse').click()`);
    await until(async () => !(await dom(client, pageRoot).exists()), "native content restored");
    mark("first-launch-and-return", true);
}

function visibleThread(client) {
    return client.call(() => {
        const active = document.querySelector('[data-app-shell-active-page="true"]');
        const timeline = active?.querySelector(
            '[data-app-shell-focus-area="main"] [data-app-action-timeline-scroll]',
        );
        const marker = timeline?.querySelector("[data-above-composer-conversation-id]");
        return marker?.getAttribute("data-above-composer-conversation-id") ?? null;
    });
}

async function startOrdinary(client, message) {
    const send = "button[aria-label='Send']";
    await until(() => client.evaluate(`Boolean(${editor})`), "ordinary editor");
    await client.evaluate(`${editor}.focus()`);
    await client.send("Input.insertText", { text: message });
    await until(
        () =>
            client.evaluate(
                `Boolean([...document.querySelectorAll(${JSON.stringify(send)})].find(x=>x.checkVisibility() && !x.disabled))`,
            ),
        "ordinary send enabled",
    );
    await client.button("Send");
    await until(
        () => modelSeen.some((entry) => JSON.stringify(entry.input).includes(message)),
        "ordinary route to App Server and model",
        25000,
    );
    return until(async () => {
        const id = await visibleThread(client);
        return /^[a-f0-9-]{36}$/.test(id ?? "") && id;
    }, "real rendered session ID");
}

async function sendOrdinary(client, message) {
    const id = await startOrdinary(client, message);
    await until(
        () => client.evaluate(`document.body.innerText.includes('isolated echo')`),
        "native assistant response",
        20000,
    );
    return id;
}

async function view(client, mode) {
    if (mode === "enhancer") await enterEnhancer(client);
    else {
        await clickControl(client, modeControl);
        await until(
            () => client.evaluate(`${modeControl}.ariaExpanded === 'true'`),
            "open mode menu",
        );
        await clickControl(
            client,
            `document.getElementById(${modeControl}.getAttribute('aria-controls')).querySelector('[role=menuitem]')`,
        );
    }
    await until(
        async () => (await dom(client, section).visible()) === (mode === "native"),
        `native sections visible in ${mode}`,
    );
}

async function navigation(client, threadId) {
    const row = `${taskRoot}?.querySelector('[data-task-id="${threadId}"]')`;
    await until(
        () => client.evaluate(`Boolean(${row} && !${row}.disabled)`),
        "task sidebar target",
    );
    await client.evaluate(`(() => {
        const group = (${row}).closest('details');
        if (group) group.open = true;
    })()`);
    await client.evaluate(`${row}.click()`);
    const identity = await until(
        () => client.evaluate(`${current}?.threadId === ${JSON.stringify(threadId)} && ${current}`),
        "confirmed rendered session context",
    );
    assert.equal(identity.hostId, "local");
    assert.match(identity.accountScope, /^[a-f0-9]{64}$/);
    assert.equal(await client.evaluate(`${row}.getAttribute('aria-current')`), "page");
    assert.equal(await visibleThread(client), threadId);
    mark("task-navigation-context", identity);
}

async function nativeInput(client, draft) {
    await client.evaluate(`window.__sidebarLiveEditor = ${editor}; ${editor}.focus()`);
    await client.send("Input.insertText", { text: draft });
    await view(client, "native");
    await view(client, "enhancer");
    await client.evaluate(`${taskRoot}.getElementById('board-expand').click()`);
    await until(dom(client, "[data-codex-enhancer-wide-board]").exists, "expanded board");
    await client.evaluate(`${boardRoot}.getElementById('board-collapse').click()`);
    await until(
        async () => !(await dom(client, pageRoot).exists()),
        "collapse to ordinary native session",
    );
    assert.equal(
        await client.evaluate(`window.__sidebarLiveEditor === ${editor} && ${editor}.textContent`),
        draft,
    );
    assert.equal(await client.evaluate(`${taskRoot}.activeElement?.id`), "board-expand");
    mark("native-draft-preserved", { sameNode: true, focus: "board-expand" });
}

async function overlay(client, threadId) {
    const shortcut = process.env.MODE_SHORTCUT_LIVE === "1" && (await assignModeShortcut(client));
    await openDrawer(client);
    const card = `${boardRoot}?.querySelector('.card[data-id="${threadId}"] .card-title')`;
    await until(() => client.evaluate(`Boolean(${card})`), "board target card");
    await client.evaluate(`(() => {
        const group = (${card}).closest('details:not([open])');
        group?.querySelector('summary')?.click();
        ${card}.focus();
    })()`);
    assert.equal(
        await client.evaluate(`${boardRoot}.activeElement === ${card}`),
        true,
        "visible card focus before open",
    );
    await client.evaluate(`${card}.click()`);
    await until(
        dom(client, "[data-codex-enhancer-conversation-toggle]").visible,
        "native titlebar actions",
    );
    assert.equal(await visibleThread(client), threadId);
    await dom(client, "[data-codex-enhancer-conversation-toggle]").click();
    assert.equal(
        await client.evaluate(`document.querySelector(${JSON.stringify(pageRoot)}).inert`),
        true,
    );
    await verifyLockedModeControl(client, Boolean(shortcut));
    await dom(client, "[data-codex-enhancer-conversation-toggle]").click();
    await dom(client, "[data-codex-enhancer-conversation-close]").click();
    await until(async () => !(await dom(client, scrim).exists()), "close floating session");
    assert.equal(await client.evaluate(`${boardRoot}.activeElement === ${card}`), true);
    await client.evaluate(`${boardRoot}.getElementById('board-collapse').click()`);
    await client.evaluate(`${modeControl}.focus()`);
    await key(client, "Enter", 13);
    await until(
        () => client.evaluate(`${modeControl}.ariaExpanded === "true"`),
        "restored mode menu",
    );
    await key(client, "Escape", 27);
    await until(
        () => client.evaluate(`${modeControl}.ariaExpanded === "false"`),
        "close mode menu",
    );
    if (shortcut) {
        await modeShortcut(client);
        await until(
            () => client.evaluate(`${modeControl}.ariaLabel !== ${JSON.stringify(shortcut)}`),
            "mode shortcut restores switching after the overlay closes",
        );
        await clickControl(client, modeControl);
        await until(
            () => client.evaluate(`${modeControl}.ariaExpanded === "true"`),
            "restore the original mode",
        );
        const original = shortcut.split(": ").at(-1);
        await clickControl(
            client,
            `[...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent.trim().startsWith(${JSON.stringify(original)}))`,
        );
        await until(
            () => client.evaluate(`${modeControl}.ariaLabel === ${JSON.stringify(shortcut)}`),
            "original mode restored",
        );
        mark("native-mode-shortcut-works-after-close", true);
    }
    mark("floating-titlebar-and-return", { threadId, focusRestored: true });
}

function otherModeCommand(mode) {
    return mode.endsWith("Codex") ? "Switch to Work" : "Switch to Codex";
}

async function modeShortcut(client) {
    for (const type of ["rawKeyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "M",
            code: "KeyM",
            modifiers: 11,
            windowsVirtualKeyCode: 77,
        });
}

async function assignModeShortcut(client) {
    const mode = await client.evaluate(`${modeControl}.ariaLabel`);
    const command = otherModeCommand(mode);
    await selectNativeCommand(client, "Keyboard shortcuts");
    const search = `document.querySelector('input[placeholder="Search shortcuts"]')`;
    await until(() => client.evaluate(`Boolean(${search})`), "shortcut settings open");
    await clickControl(client, search);
    await client.send("Input.insertText", { text: command });
    const edit = `document.querySelector('[aria-label="Set shortcut for ${command}"]')`;
    await until(() => client.evaluate(`Boolean(${edit})`), "mode shortcut editable");
    await clickControl(client, edit);
    await until(
        () =>
            client.evaluate(
                `document.activeElement.ariaLabel === 'Shortcut capture for ${command}'`,
            ),
        "mode shortcut capture",
    );
    await modeShortcut(client);
    await until(
        () => client.evaluate(`document.body.innerText.includes('Ctrl+Alt+Shift+M')`),
        "assigned mode shortcut",
    );
    await client.button("Back to app");
    await until(() => client.evaluate(`${modeControl}.checkVisibility()`), "back from shortcuts");
    return mode;
}

async function verifyLockedModeControl(client, shortcut) {
    await until(() => client.evaluate(`${modeControl}?.checkVisibility()`), "native mode control");
    const state = () =>
        client.evaluate(
            `[${modeControl}.ariaLabel, ${modeControl}.ariaExpanded, Boolean(document.querySelector('${scrim}'))]`,
        );
    const before = await state();
    assert.deepEqual(before.slice(1), ["false", true]);
    await clickControl(client, modeControl);
    assert.deepEqual(await state(), before, "focused conversation locked mouse mode selection");
    await client.evaluate(`${modeControl}.focus()`);
    assert.equal(await client.evaluate(`document.activeElement === ${modeControl}`), true);
    await key(client, "Enter", 13);
    assert.deepEqual(await state(), before, "focused conversation locked keyboard mode selection");
    if (shortcut) {
        await modeShortcut(client);
        await client.evaluate("new Promise(resolve => requestAnimationFrame(resolve))");
        assert.deepEqual(
            await state(),
            before,
            "focused conversation locked the assigned shortcut",
        );
    }
    const command = otherModeCommand(before[0]);
    await selectNativeCommand(client, command);
    assert.deepEqual(
        await state(),
        before,
        "focused conversation locked command-menu mode selection",
    );
    mark("focused-conversation-locks-native-mode", {
        mouse: true,
        keyboard: true,
        command,
        shortcut,
    });
}

async function selectNativeCommand(client, command) {
    for (const type of ["rawKeyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "k",
            code: "KeyK",
            modifiers: 2,
            windowsVirtualKeyCode: 75,
        });
    const search = `document.activeElement?.placeholder === 'Search ChatGPT'`;
    await until(() => client.evaluate(search), "command menu focused");
    await client.send("Input.insertText", { text: command });
    const option = `[...document.querySelectorAll('[role=option]')].find(item=>item.textContent.trim().startsWith(${JSON.stringify(command)}))`;
    await until(() => client.evaluate(`Boolean(${option})`), "native command is available");
    await clickControl(client, option);
    await until(() => client.evaluate(`!(${search})`), "command menu closed");
}

async function nativeSidebarReplacement(client) {
    await client.evaluate(
        `window.__sidebarLiveRoot = document.querySelector("${tasks}"); void (window.__sidebarLiveScroll = document.querySelector("${scroll}"))`,
    );
    await client.button("Hide sidebar");
    await until(async () => !(await dom(client, scroll).visible()), "native sidebar hidden");
    await client.button("Show sidebar");
    await until(dom(client, tasks).visible, "task sidebar remounted");
    const result = await client.call(
        ({ tasks, style }) => ({
            mounts: document.querySelectorAll(tasks).length,
            styles: document.querySelectorAll(style).length,
            sameTaskNode: window.__sidebarLiveRoot === document.querySelector(tasks),
            nativeScrollReplaced:
                window.__sidebarLiveScroll !== document.querySelector(tasks)?.parentElement,
        }),
        { tasks, style },
    );
    assert.deepEqual(result, {
        mounts: 1,
        styles: 1,
        sameTaskNode: true,
        nativeScrollReplaced: true,
    });
    mark("native-sidebar-toggle", result);
    await client.button("Hide sidebar");
    await until(async () => !(await dom(client, scroll).visible()), "native sidebar hidden again");
    await client.button("Show sidebar");
    await until(dom(client, tasks).visible, "task sidebar remounted again");
    assert.equal(
        await client.evaluate(`window.__sidebarLiveRoot === document.querySelector('${tasks}')`),
        true,
    );
    mark("second-sidebar-toggle", { sameTaskNode: true });
}

const openDropdown = (root) => `${root}.querySelector('[data-enhancer-dropdown]:popover-open')`;

async function key(client, key, windowsVirtualKeyCode) {
    for (const type of ["keyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", { type, key, windowsVirtualKeyCode });
}

async function clickControl(client, element) {
    const point = await client.evaluate(`(() => {
            const { x, y, width, height } = (${element}).getBoundingClientRect();
            return { x: x + width / 2, y: y + height / 2 };
        })()`);
    for (const type of ["mousePressed", "mouseReleased"])
        await client.send("Input.dispatchMouseEvent", {
            type,
            ...point,
            button: "left",
            clickCount: 1,
        });
}

async function sidebarDropdown(client) {
    const scope = `${taskRoot}.getElementById('sidebar-project-scope')`;
    await until(
        () => client.evaluate(`${scope}.checkVisibility({visibilityProperty:true})`),
        "visible sidebar project picker",
    );
    await clickControl(client, scope);
    await until(
        () => client.evaluate(`${taskRoot}.activeElement?.getAttribute('role') === 'combobox'`),
        "sidebar search focus",
    );
    const all = await client.evaluate(
        `${taskRoot}.querySelector('[data-option-id="all"][role="option"]')?.ariaLabel`,
    );
    assert.ok(all);
    const { nodes } = await client.send("Accessibility.getFullAXTree");
    assert.ok(nodes.some(({ role, name }) => role?.value === "option" && name?.value === all));
    await key(client, "Tab", 9);
    await until(
        () =>
            client.evaluate(
                `${taskRoot}.activeElement?.id === 'board-expand' && !${openDropdown(taskRoot)}`,
            ),
        "sidebar Tab continues past the dismissed picker",
    );
}

async function boardDropdown(client) {
    const project = `${boardRoot}.getElementById('project-filter')`;
    await openDrawer(client);
    await until(() => client.evaluate(`${project}?.disabled === false`), "board project picker");
    await clickControl(client, project);
    await until(() => client.evaluate(`Boolean(${openDropdown(boardRoot)})`), "open board picker");
    await key(client, "ArrowDown", 40);
    assert.equal(await client.evaluate(`${project}.dataset.value`), "all");
    await key(client, "Escape", 27);
    await until(
        () =>
            client.evaluate(
                `${boardRoot}.activeElement === ${project} && !${openDropdown(boardRoot)}`,
            ),
        "Escape closes the picker and returns focus without closing the board",
    );
    await clickControl(client, project);
    await clickControl(client, `${boardRoot}.getElementById('filter-toggle')`);
    await until(
        () =>
            client.evaluate(
                `${boardRoot}.activeElement?.id === 'search' && !${openDropdown(boardRoot)}`,
            ),
        "outside click dismisses the picker and leaves focus in search",
    );
    await client.evaluate(`${boardRoot}.getElementById('board-collapse').click()`);
}

async function verifyHostDecision(client, id, unaffected) {
    const { connectBoard } = createRequire(import.meta.url)("./dist/compat/client.js");
    const { request } = await connectBoard("state/session-board");
    const get = async () => {
        const { sessions } = await request("/api/sessions");
        return sessions.find((card) => card.id === id && card.lifecycleManaged && !card.readOnly);
    };
    const before = await until(
        async () => {
            const card = await get();
            return card?.canDefer && card;
        },
        "writable host task",
        30000,
    );
    const { version, inputVersion, sectionVersion } = before;
    const revision = { id, version, inputVersion, sectionVersion };
    await assert.rejects(
        request("/api/state", {
            ...revision,
            intent: "save-note",
            note: "forged state",
            state: "blocked",
        }),
        /参数无效/,
    );
    assert.equal((await get()).version, version);
    const note = "host ledger proof";
    const receipt = await request("/api/state", { ...revision, intent: "defer", note });
    assert.equal(receipt.session.state, "deferred");
    assert.equal(receipt.session.note, note);
    assert.equal(receipt.session.title, before.title);
    assert.equal(receipt.titlePending, undefined);
    await assert.rejects(
        request("/api/state", { ...revision, intent: "defer" }),
        /卡片位置或输入已更新|卡片已更新/,
    );
    await request("/api/refresh", {});
    const after = await get();
    assert.equal(after.state, "deferred");
    assert.equal(after.note, note);
    assert.equal(after.title, before.title);
    await verifyVisibleHostDecision(client, after);
    mark("native-host-authority", {
        before: version,
        after: after.version,
        titleUnchanged: true,
        state: after.state,
    });
    await verifyHostRecovery(client, request, after, unaffected);
}

async function verifyVisibleHostDecision(client, { id, state, title }) {
    await openDrawer(client);
    const selector = JSON.stringify(`.card[data-id=${JSON.stringify(id)}]`);
    await until(
        () =>
            client.evaluate(`(() => {
                const card = ${boardRoot}?.querySelector(${selector});
                return card?.closest('.column')?.dataset.state === ${JSON.stringify(state)} &&
                    card.getAttribute('aria-label') === ${JSON.stringify(title)};
            })()`),
        "visual host state with the complete native title",
    );
    await client.evaluate(`${boardRoot}.getElementById('board-collapse').click()`);
    await until(async () => !(await dom(client, pageRoot).exists()), "native content restored");
    mark("native-host-visual-projection", { state, titlePreserved: true });
}

function readOnlyTask(snapshot, card) {
    const matches = snapshot.sessions.filter(({ id }) => id === card.id);
    assert.equal(matches.length, 1);
    const [row] = matches;
    assert.equal(row.accountScope, card.accountScope);
    assert.equal(row.threadId, card.threadId);
    assert.ok(row.canOpen && row.readOnly);
    assert.equal(row.canDefer, false);
    assert.equal(row.canArchive, false);
    assert(!snapshot.recoveringSessions.some(({ id }) => id === card.id));
    return row;
}

async function verifyDeferredMenu(client, target, editable) {
    const trigger = `${target}?.querySelector('[data-action="card-more"]:enabled')`;
    const menu = openDropdown(target);
    await client.evaluate(`${trigger}.focus(); ${trigger}.click()`);
    await until(
        () => client.evaluate(`!!${menu}?.querySelector('[data-command="session-info"]:enabled')`),
        "deferred card menu",
    );
    for (const command of ["edit-note", "edit-defer-reason"]) {
        assert.equal(
            await client.evaluate(
                `!!${menu}?.querySelector('[data-command="${command}"]:enabled')`,
            ),
            editable,
            command,
        );
    }
    await key(client, "Escape", 27);
    await until(() => client.evaluate(`!${menu}`), "closed deferred card menu");
}

async function verifyHostRecovery(client, request, card, unaffected) {
    const { accountScope, id, version, inputVersion, sectionVersion } = card;
    assert.match(accountScope, /^[a-f0-9]{64}$/);
    const ledger = join("state", "codex-home", `enhancer-tasks-v2-${accountScope}`);
    const prior = JSON.parse(await readFile(join(ledger, `${id}.${version}.json`), "utf8"));
    assert.equal(prior.schemaVersion, 2);
    assert.equal(prior.record, undefined);
    assert.equal(prior.session.title, undefined);
    assert.equal(prior.session.execution.termination, "completed");
    const nextFile = join(ledger, `${id}.${version + 1}.json`);
    await verifyHostLedgerIdentity(request, card, ledger, nextFile);
    await writeFile(nextFile, "damaged fixture revision", { flag: "wx" });
    const blocked = await request("/api/refresh", {});
    assert.ok(blocked.sessions.some((row) => row.id === unaffected && !row.readOnly));
    const visible = readOnlyTask(blocked, card);
    assert.equal(visible.state, "deferred");
    assert.equal(visible.version, card.version);
    assert.equal(visible.note, card.note);
    const oldEdit = {
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "save-note",
        note: "must not save",
    };
    await assert.rejects(request("/api/state", oldEdit), /只读|核对/);
    assert.deepEqual(await request("/api/open", { id }), { ok: true });
    await until(async () => (await visibleThread(client)) === id, "open verified read-only task");
    assert.deepEqual(await request("/api/open", { id: unaffected }), { ok: true });
    await until(async () => (await visibleThread(client)) === unaffected, "return to other task");

    await openDrawer(client);
    const target = `${boardRoot}?.querySelector('.card[data-id="${id}"]')`;
    await until(
        () =>
            client.evaluate(`(() => {
            const card = ${target};
            return card?.checkVisibility() && !card.draggable &&
                !!card.querySelector('.card-title:enabled') &&
                !!card.querySelector('[data-action="archive"]:disabled') &&
                !card.querySelector('[data-action="edit-note"]:enabled, [data-action="edit-defer-reason"]:enabled') &&
                !${boardRoot}.querySelector('#session-recovery, #session-scan');
        })()`),
        "verified read-only task remains visible without a recovery area",
    );
    await verifyDeferredMenu(client, target, false);
    const note = "verified task after recovery";
    await writeFile(
        nextFile,
        JSON.stringify({
            ...prior,
            operation: crypto.randomUUID(),
            session: { ...prior.session, note, version: version + 1 },
        }),
    );
    await until(
        () => client.evaluate(`${boardRoot}.getElementById('refresh')?.ariaDisabled !== 'true'`),
        "ordinary board refresh available",
    );
    await client.evaluate(`${boardRoot}.getElementById('refresh').click()`);
    await until(
        () =>
            client.evaluate(`(() => {
            const card = ${target};
            return card?.closest('.column')?.dataset.state === 'deferred' &&
                card.querySelector('[data-action="edit-note"]:enabled')?.textContent === ${JSON.stringify(note)};
        })()`),
        "refresh restores task editing and the newer note",
    );
    await verifyDeferredMenu(client, target, true);
    await client.evaluate(`${boardRoot}.getElementById('board-collapse').click()`);
    const refreshed = await request("/api/refresh", {});
    const restored = refreshed.sessions.find((row) => row.id === id);
    assert.ok(restored?.canOpen && !restored.readOnly);
    assert.equal(restored.version, version + 1);
    assert.equal(restored.note, note);
    assert.equal(restored.state, "deferred");
    mark("native-host-recovery", { id, unaffected, lastState: visible.state, restored: true });
}

async function verifyHostLedgerIdentity(request, card, ledger, nextFile) {
    const { id, version, inputVersion, sectionVersion } = card;
    const identity = join(ledger, "identity");
    const original = await readFile(identity, "utf8");
    try {
        await writeFile(identity, crypto.randomUUID());
        await assert.rejects(
            request("/api/state", {
                id,
                version,
                inputVersion,
                sectionVersion,
                intent: "save-note",
                note: "wrong ledger",
            }),
            /账本归属已变更|只读/,
        );
        await assert.rejects(readFile(nextFile), { code: "ENOENT" });
        const blocked = await request("/api/refresh", {});
        readOnlyTask(blocked, card);
    } finally {
        await writeFile(identity, original);
    }
    const recovered = await request("/api/refresh", {});
    const restored = recovered.sessions.find((row) => row.id === id);
    assert.equal(restored?.version, version);
    assert.equal(restored?.note, card.note);
    mark("native-host-ledger-identity-changed", { rejected: true, version });
}

async function verifyNativeStop(client, trusted) {
    await client.evaluate("window.restoreAcceptanceAccount()");
    await client.button("New chat");
    await until(async () => (await visibleThread(client)) === null, "fresh native stop session");
    const prompt = `isolated native interruption fixture ${trusted ? "pointer" : "script"}`;
    holdModelResponse(prompt);
    const id = await startOrdinary(client, prompt);
    await seedIdentity(client);
    const { connectBoard } = createRequire(import.meta.url)("./dist/compat/client.js");
    const { request } = await connectBoard("state/session-board");
    const running = await until(async () => {
        const { sessions } = await request("/api/refresh", {});
        return sessions.find(
            (card) => card.id === id && card.state === "in_progress" && card.archiveTurnId,
        );
    }, "host readback was active");
    const stop = `[...document.querySelectorAll('button')].find(b => b.checkVisibility() && /^(Stop|Stop response|Interrupt)$/i.test(b.getAttribute('aria-label') ?? ''))`;
    await until(() => client.evaluate(`Boolean(${stop})`), "native stop button");
    if (trusted) await clickControl(client, stop);
    else await client.evaluate(`${stop}.click()`);
    await until(async () => {
        const latest = await readFile("logs/desktop.log", "utf8");
        return latest
            .split("\n")
            .some(
                (line) =>
                    line.startsWith("[AppServerConnection] response_routed") &&
                    line.includes(`conversationId=${id} `) &&
                    line.includes("method=turn/interrupt ") &&
                    line.includes("errorCode=null"),
            );
    }, "native interruption was accepted");
    const expected = trusted ? "review" : "blocked";
    const pending = await until(async () => {
        const snapshot = await request("/api/refresh", {});
        return snapshot.sessions.find((card) => card.id === id && card.state === expected);
    }, `native stop reaches ${expected}`);
    assert.equal(pending.archiveTurnId, running.archiveTurnId);
    assert.equal(pending.canDefer, trusted);
    assert.equal(pending.canArchive, true);
    assert.equal(pending.automaticState, expected);
    const file = join(
        "state",
        "codex-home",
        `enhancer-tasks-v2-${pending.accountScope}`,
        `${id}.${running.version + 1}.json`,
    );
    const defer = () =>
        request("/api/state", {
            id: pending.id,
            version: pending.version,
            inputVersion: pending.inputVersion,
            sectionVersion: pending.sectionVersion,
            intent: "defer",
        });
    if (trusted) {
        assert.equal(pending.version, running.version + 1);
        const { schemaVersion, session } = JSON.parse(await readFile(file, "utf8"));
        assert.equal(schemaVersion, 2);
        assert.equal(session.execution.termination, "user-stop");
        assert.equal(session.execution.turnId, running.archiveTurnId);
        assert.equal((await defer()).session.state, "deferred");
    } else {
        assert.equal(pending.version, running.version);
        await assert.rejects(defer(), /中断原因/);
        await assert.rejects(readFile(file), { code: "ENOENT" });
    }
    const current = (await request("/api/refresh", {})).sessions.find((card) => card.id === id);
    assert.equal(current?.state, trusted ? "deferred" : "blocked");
    assert(current?.canArchive);
    const archived = await request("/api/archive", {
        id: current.id,
        updatedAt: current.updatedAt,
        version: current.version,
        inputVersion: current.inputVersion,
        sectionVersion: current.sectionVersion,
        turnId: current.archiveTurnId,
        inputKey: current.archiveInputKey,
        attemptId: crypto.randomUUID(),
    });
    assert.equal(archived.item.status, "archived", archived.item.message);
    mark(trusted ? "native-stop-with-owner-receipt" : "native-stop-without-attribution", {
        id,
        previousState: running.state,
        state: pending.state,
        deferred: trusted ? current.state : null,
        archived: archived.item.status,
    });
}

async function runInteractions(client, first) {
    const { verifyInteractions, verifyEdits } = await import("./native-interactions.mjs");
    const controls = {
        start: (message) => startOrdinary(client, message),
        async enter() {
            await seedIdentity(client);
            await liveSections(client);
            await view(client, "enhancer");
        },
        click: (element) => clickControl(client, element),
        pressEscape: () => key(client, "Escape", 27),
        visibleThread: () => visibleThread(client),
    };
    if (process.env.UI3_LIVE === "edit")
        return verifyEdits(client, first, {
            ...controls,
            assignModeShortcut,
            modeShortcut,
            modeControl,
        });
    return verifyInteractions(client, first, controls);
}

async function run(client) {
    await shell(client);
    await board(client);
    await view(client, "native");
    const first = await sendOrdinary(client, "sidebar acceptance ordinary first thread");
    if (["1", "edit"].includes(process.env.UI3_LIVE)) return runInteractions(client, first);
    await client.button("New chat");
    await until(
        async () => (await visibleThread(client)) !== first,
        "native new conversation route",
    );
    const second = await sendOrdinary(client, "sidebar acceptance ordinary second thread");
    assert.notEqual(first, second);
    const shellLog = await readFile("logs/desktop.log", "utf8");
    const sent = shellLog
        .split("\n")
        .filter(
            (line) =>
                line.startsWith("[AppServerConnection] response_routed") &&
                line.includes("method=turn/start ") &&
                line.includes("errorCode=null"),
        );
    assert.equal(sent.length, 2);
    assert.ok(
        [first, second].every((id) => sent.some((line) => line.includes(`conversationId=${id} `))),
    );
    mark("ordinary-sessions", { first, second, modelCalls: modelSeen.length });
    await seedIdentity(client);
    await liveSections(client);
    await view(client, "enhancer");
    if (process.env.HOST_TASKS_LIVE === "1") await verifyHostDecision(client, first, second);
    await navigation(client, first);
    const unsent = "sidebar switch preserves this unsent native draft";
    await nativeInput(client, unsent);
    await overlay(client, second);
    if (process.env.NAVIGATION_LIVE === "1")
        await navigationLifecycle(client, second, first, unsent, view);
    await sidebarDropdown(client);
    await boardDropdown(client);
    mark("native-dropdowns", { sidebarTab: true, boardEscape: true, outsideFocus: true });
    await nativeSidebarReplacement(client);
    if (process.env.HOST_TASKS_LIVE === "1") await verifyNativeStop(client, false);
}

async function lifecycleTest(client, lifecycle) {
    const { verifyNativeFailure, verifyNativeWaiting } = await import(
        "./native-sidebar-lifecycle.mjs"
    );
    await shell(client);
    await seedIdentity(client);
    await enterEnhancer(client);
    const modes =
        lifecycle === "1" || lifecycle === "lifecycle"
            ? ["approval", "input", "failure", "stop"]
            : [lifecycle];
    for (const mode of modes) {
        if (mode === "stop") {
            await verifyNativeStop(client, false);
            await verifyNativeStop(client, true);
            continue;
        }
        await client.evaluate("window.restoreAcceptanceAccount()");
        await client.button("New chat");
        await until(async () => (await visibleThread(client)) === null, "new lifecycle session");
        const start = (prompt) => startOrdinary(client, prompt);
        if (mode === "failure") await verifyNativeFailure(client, start);
        else await verifyNativeWaiting(client, mode, start);
    }
}

const target = await until(async () => (await targets())[0], "real Desktop window");
const client = connect(target);
try {
    if (process.env.ARCHIVE_LIVE === "1") {
        const { verifySidebarArchive } = await import("./native-archive.mjs");
        await shell(client);
        await seedIdentity(client);
        await liveSections(client);
        await enterEnhancer(client);
        mark(
            "sidebar-archive",
            await verifySidebarArchive(client, {
                taskRoot,
                boardRoot,
                editor,
                sendOrdinary,
                visibleThread,
            }),
        );
    } else if (["stock", "enhanced"].includes(process.env.MODE_SELECTION_LIVE)) {
        const { verifyModes } = await import("./native-modes.mjs");
        const enhanced = process.env.MODE_SELECTION_LIVE === "enhanced";
        if (enhanced) {
            await shell(client);
            await seedIdentity(client);
        }
        await verifyModes(client, {
            clickControl,
            key,
            startOrdinary,
            visibleThread,
            editor,
            enhanced,
        });
    } else if (process.env.LIFECYCLE_LIVE && process.env.LIFECYCLE_LIVE !== "0") {
        await lifecycleTest(client, process.env.LIFECYCLE_LIVE);
    } else if (["pointer", "contract", "keyboard"].includes(process.env.DRAWER_LIVE)) {
        const { verifyDrawer } = await import("./native-drawer.mjs");
        await shell(client);
        await seedIdentity(client);
        await enterEnhancer(client);
        await verifyDrawer(client, {
            nativeSidebarReplacement,
            clickControl,
            key,
            startOrdinary,
            sendOrdinary,
            visibleThread,
            editor,
            taskRoot,
            boardRoot,
            pageRoot,
        });
    } else {
        await run(client);
        await windowLifecycle(client, target.id);
    }
} catch (error) {
    mark(
        "failed-window",
        await client.call(() => ({
            url: location.pathname,
            text: document.body.innerText.slice(-1400),
            tasks: document
                .querySelector("[data-codex-enhancer-tasks]")
                ?.shadowRoot?.innerHTML.slice(-2500),
            launcher: document.querySelector("[data-codex-enhancer-item]")?.outerHTML.slice(-400),
        })),
    );
    throw error;
} finally {
    client.close();
    model.close();
}
