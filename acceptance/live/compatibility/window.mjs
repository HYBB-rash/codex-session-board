import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import * as rpc from "../../../dist/runtime/window-rpc.js";
import {
    mark,
    model,
    openDrawer,
    scriptModelResponse,
    until,
} from "../composer/native-composer-cdp.mjs";
import { open } from "./connection.mjs";
import { inspect, surface } from "./field.mjs";
import { bindTurn, requestIdentity, verifyCompletion } from "./held-turn.mjs";
import { finishInput, openMenu, selectRow } from "./menu-input.mjs";
import { verifyNativeTurn } from "./native-turn.mjs";
import { hiddenSidebar, restoredSidebar, sidebarOrder, trackSidebar } from "./sidebar-lifetime.mjs";
import { record, trial } from "./trial.mjs";

const chinese = process.env.APP_LOCALE === "zh-CN";
const words = chinese
    ? {
          work: "ChatGPT 工作",
          send: "发送",
          hide: "隐藏侧边栏",
          show: "显示侧边栏",
          search: "搜索 ChatGPT",
      }
    : {
          work: "ChatGPT Work",
          send: "Send",
          hide: "Hide sidebar",
          show: "Show sidebar",
          search: "Search ChatGPT",
      };
const button = `(()=>{
    const controls=[...document.querySelectorAll('button[aria-haspopup="menu"][aria-expanded]')].filter(el=>{
        const title=el.textContent.trim();
        return !el.disabled&&el.ariaDisabled!=="true"&&el.checkVisibility({visibilityProperty:true})
            &&["ChatGPT Work","ChatGPT 工作","Codex"].includes(title)
            &&(el.ariaLabel?.includes(title)||el.ariaLabel?.includes("Enhancer"));
    });
    return controls.length===1?controls[0]:null;
})()`;
const menu = `document.getElementById(${button}.getAttribute("aria-controls"))`;
const items = `[...${menu}.querySelectorAll("[role=menuitem]")]`;
const editor =
    "[...document.querySelectorAll('.ProseMirror[contenteditable=true]')].find(x=>x.checkVisibility())";
const active = `document.querySelector('[data-app-shell-active-page="true"] [data-app-shell-main-surface]')`;
const id = `document.querySelector('[data-app-shell-active-page="true"] [data-app-shell-focus-area="main"] [data-above-composer-conversation-id]')?.getAttribute("data-above-composer-conversation-id")`;
const tasks = 'document.querySelector("[data-codex-enhancer-tasks]")';
const expand = `${tasks}?.shadowRoot?.getElementById("board-expand")`;
const enabled = `${expand}?.checkVisibility({visibilityProperty:true})`;
const page = `document.querySelector('[data-codex-enhancer-page="session-board"]')`;
const drawer = `${page}?.checkVisibility({visibilityProperty:true})`;
const native = `document.querySelector("[data-codex-enhancer-product-mode]")?.getAttribute("data-codex-enhancer-product-mode")`;
const choices = ["ChatGPT Work", "Codex", "Enhancer"];
const translated = [words.work, "Codex", "Enhancer"];
const draft = "unsent test draft";
const prompt = "Hold this test run through mode selection";

function driver(client, next) {
    const { evaluate: ev, send } = client;
    async function click(element) {
        const point = await ev(
            `(()=>{const el=(${element});if(!el?.checkVisibility())throw Error("not clickable");const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
            await send("Input.dispatchMouseEvent", {
                type,
                ...point,
                button: "left",
                clickCount: 1,
            });
    }
    async function key(key) {
        for (const type of ["keyDown", "keyUp"])
            await send("Input.dispatchKeyEvent", {
                type,
                key,
                windowsVirtualKeyCode: {
                    Enter: 13,
                    Escape: 27,
                    End: 35,
                    Home: 36,
                    ArrowUp: 38,
                    ArrowDown: 40,
                }[key],
            });
    }
    async function screenshot(name) {
        const { data } = await send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`/evidence/${name}.png`, Buffer.from(data, "base64"), { flag: "wx" });
    }
    const wait = (expr, label = expr) => until(() => ev(expr), label);
    return {
        client,
        ev,
        send,
        click,
        key,
        screenshot,
        wait,
        next,
        searchShortcut: [],
        shortcutOwnership: [],
    };
}

async function menuState(ui, keyboard = false) {
    const { ev, wait } = ui;
    await openMenu(ui, button, keyboard);
    await wait(
        `${menu}?.role==="menu"&&${menu}.getAttribute("aria-labelledby")===${button}.id`,
        "native menu",
    );
    await delay(250);
    const entries = await ev(`${items}.map(el=>el.innerText.split("\\n"))`);
    const labels = entries.map(([title]) => title);
    if (labels.includes("Enhancer"))
        assert.deepEqual(entries.at(-1), [
            "Enhancer",
            chinese ? "按状态浏览会话，打开看板" : "Organize sessions by status",
        ]);
    const rows = choices.filter((_, i) => labels.includes(translated[i]));
    assert.equal(labels.length, rows.length, "unrecognized or repeated native mode");
    assert.deepEqual(rows.slice(0, 2), choices.slice(0, 2));
    return {
        labels,
        rows,
        mode: (await ev(native)) ?? null,
        commands: await ev('document.documentElement.hasAttribute("data-codex-enhancer-commands")'),
    };
}

async function dismiss(ui, screenshot) {
    const { labels, ...state } = await menuState(ui);
    if (screenshot) await ui.screenshot("menu");
    await ui.key("Escape");
    await ui.wait(
        `${button}.ariaExpanded==="false" && document.activeElement===${button}`,
        "dismissed and refocused",
    );
    const proof = await finishInput(ui, "mode-dismiss", button, native, labels);
    assert.equal(proof.native, state.mode);
    return state;
}

async function preflight(ui) {
    await ui.wait(`!!${editor} && !!${button} && !!${tasks}`, "native surfaces");
    await delay(850);
    const observed = await ui.ev(
        `({browser:navigator.language,document:document.documentElement.lang,title:${button}.textContent.trim()})`,
    );
    record("native-locale", observed);
    assert.deepEqual(
        observed,
        { browser: process.env.APP_LOCALE, document: process.env.APP_LOCALE, title: words.work },
        "official UI locale mismatch",
    );
    const ready = await ui.ev(
        `${button}.ariaLabel.includes("Enhancer") && ${enabled} && !${drawer}`,
    );
    const state = await dismiss(ui, true);
    if (state.mode === "work" && state.commands && state.rows.length === 3) {
        assert.deepEqual(state.rows, choices);
        assert(ready, "Enhancer sidebar and closed drawer before opening the menu");
        return { status: "pass", state };
    }
    await delay(1200);
    assert.deepEqual(await dismiss(ui, false), state, "inconsistent mode failure");
    if (state.mode === "work" && state.rows.length === 2) {
        assert.deepEqual(state.rows, choices.slice(0, 2));
        return { status: state.commands ? "menu-regression" : "menu-commands-regression", state };
    }
    assert.deepEqual(state.rows, state.mode ? choices : choices.slice(0, 2));
    assert(state.mode === null || state.mode === "work");
    return { status: "mode-regression", state };
}

function windowRead(client, request) {
    if (rpc.windowRpcSource) return client.evaluate(rpc.windowRpcSource(request));
    return client.call(rpc.windowRpc, request);
}

async function start({ client, ev, send, wait, click }, held) {
    const hosts = await windowRead(client);
    const local = hosts.filter((h) => h.hostId === "local");
    assert.equal(local.length, 1);
    record("turn-client", local[0]);
    await ev(`${editor}.focus()`);
    await send("Input.insertText", { text: prompt });
    const submit = `[...document.querySelectorAll('button[aria-label="${words.send}"]')].find(x=>x.checkVisibility()&&!x.disabled)`;
    await wait(`!!${submit}`, "native send");
    await click(submit);
    const threadId = await wait(`/^[a-f0-9-]{36}$/.test(${id})&&${id}`, "thread");
    const request = {
        ...local[0],
        method: "thread/read",
        params: { threadId, includeTurns: true },
        timeoutMs: 8000,
    };
    const read = await bindTurn(threadId, held, until, () => windowRead(client, request));
    const before = await read();
    record("turn", before);
    assert.equal(before.status, "inProgress");
    await delay(1000);
    await ev(
        `void(window.fixture={editor:${editor},main:${active},tasks:${tasks},host:window.__officialBridgeHost,route:location.href});fixture.editor.focus()`,
    );
    await send("Input.insertText", { text: draft });
    return { before, read, connection: local[0] };
}

async function intact({ ev, client }, { before, read, connection }, status = "inProgress") {
    const state = await ev(
        `({main:!!fixture.main&&fixture.main===${active},tasks:fixture.tasks===${tasks},count:document.querySelectorAll("[data-codex-enhancer-tasks]").length,editor:fixture.editor===${editor},text:fixture.editor.textContent,owner:fixture.host===window.__officialBridgeHost,route:fixture.route===location.href,id:${id}})`,
    );
    assert.deepEqual(state, {
        main: true,
        tasks: true,
        count: 1,
        editor: true,
        text: draft,
        owner: true,
        route: true,
        id: before.threadId,
    });
    const turn = await read();
    assert.deepEqual(turn, { ...before, status });
    await verifyNativeTurn(client, connection, turn);
}

async function remount({ ev, wait, click, client }) {
    const hide = `[...document.querySelectorAll("button[aria-label]")].find(b=>b.ariaLabel.startsWith("${words.hide}")&&b.checkVisibility())`;
    await client.call(trackSidebar);
    await click(hide);
    await wait(
        `!${enabled} && !fixture.tasks.isConnected && !fixture.sidebar.host.isConnected`,
        "sidebar owner and view detached",
    );
    await delay(450);
    const hidden = await client.call(hiddenSidebar);
    record("sidebar-hidden", hidden);
    assert(hidden.released && hidden.removed && hidden.detached);
    assert(!hidden.visible && hidden.parked === hidden.retained);
    await click(hide.replace(words.hide, words.show));
    const parent = `${tasks}.parentElement`;
    const owner = `${parent}.closest("aside")`;
    const binding = hidden.retained
        ? `${parent}===fixture.sidebar.scroll && fixture.sidebar.scroll.isConnected`
        : `${parent}!==fixture.sidebar.scroll && !fixture.sidebar.scroll.isConnected`;
    await wait(
        `${enabled} && ${binding} && ${owner}?.isConnected && ${owner}!==fixture.sidebar.host`,
        "sidebar reattached",
    );
    await delay(400);
    record("sidebar-restored", await client.call(restoredSidebar));
    assert(await ev(`${tasks}===fixture.tasks && ${binding} && !fixture.sidebar.host.isConnected`));
}

async function select(ui, index, keyboard, phase) {
    const { ev, wait } = ui;
    const { labels, rows, commands, mode } = await menuState(ui, keyboard);
    assert.deepEqual(rows, choices);
    assert(commands);
    await selectRow(ui, items, labels, translated[index], keyboard);
    await wait(
        `${button}.ariaExpanded==="false"&&${button}.ariaLabel.includes(${JSON.stringify(translated[index])})`,
        "selected mode",
    );
    await delay(280);
    const proof = await finishInput(ui, phase, button, native, labels);
    assert.equal(proof.native, ["work", "codex", mode][index]);
    assert.equal(Boolean(await ev(enabled)), index === 2);
    assert(!(await ev(drawer)));
}

async function searchShortcut(ui, expected) {
    const { send, ev, key, wait } = ui;
    const search = `document.activeElement?.placeholder==="${words.search}"`;
    const before = await ui.next();
    assert(!(await ev(search)));
    for (const type of ["rawKeyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
            type,
            key: "k",
            code: "KeyK",
            modifiers: 2,
            windowsVirtualKeyCode: 75,
        });
    if (expected) await wait(search, "native Ctrl+K");
    await delay(500);
    const visible = await ev(search);
    mark("shortcut", { expected, visible });
    assert.equal(visible, expected, "Ctrl+K command ownership");
    if (visible) {
        await key("Escape");
        await wait(`!(${search})`, "search dismissed");
        await delay(300);
    }
    const after = await ui.next();
    assert(
        await ev(`!!window.__officialBridgeHost && fixture.route===location.href && !!${tasks}`),
    );
    ui.searchShortcut.push(visible);
    ui.shortcutOwnership.push([before, after]);
    mark("shortcut-ownership", { before, after });
}

async function closeDrawer({ ev, key, click, wait }, keyboard) {
    await ev(`(() => {
        const panel = ${page};
        const right = panel.getBoundingClientRect().right;
        const frames = [];
        window.drawerReturn = { right, frames, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches };
        const observer = new MutationObserver(() => {
            observer.disconnect();
            function sample() {
                const edge = panel.getBoundingClientRect().right;
                frames.push(Math.round(edge));
                if (edge > 0 && frames.length < 120) requestAnimationFrame(sample);
            }
            requestAnimationFrame(sample);
        });
        observer.observe(panel, { attributes: true, attributeFilter: ["data-codex-enhancer-page"] });
    })()`);
    if (keyboard) await key("Escape");
    else await click(`${page}.firstElementChild.shadowRoot.getElementById("board-collapse")`);
    await wait(
        `!${drawer} && ${tasks}.shadowRoot.activeElement===${expand}`,
        "closed and refocused",
    );
    await wait("window.drawerReturn.frames.at(-1) === 0", "drawer slid out of view");
    const motion = await ev("window.drawerReturn");
    record("drawer-return", { keyboard, ...motion });
    if (!motion.reduced) {
        const edges = motion.frames.filter((x) => x > 0 && x < motion.right - 1);
        assert(
            edges.some((x, j) => x < edges[j - 1]),
            "missing visible drawer return",
        );
    }
}

async function exerciseDrawer(ui, i) {
    const { client, ev, wait } = ui;
    if (i === 1 || i === 4) await remount(ui);
    if (i === 1) await searchShortcut(ui, true);
    const order = await client.call(sidebarOrder);
    record("sidebar-order", order);
    assert(order.last && (!order.visible || order.bottom <= order.top + 1), "sidebar order");
    record("before-drawer", await client.call(surface));
    await openDrawer(client);
    record("after-drawer", await client.call(surface));
    await wait(drawer);
    if (i === 1) await ui.screenshot("drawer");
    if (i === 4 || i === 9)
        await ui.send("Emulation.setDeviceMetricsOverride", {
            width: i === 4 ? 900 : 1400,
            height: 780,
            deviceScaleFactor: 1,
            mobile: false,
        });
    await delay(450);
    if (i === 1) await searchShortcut(ui, false);
    assert(await ev(drawer));
    await closeDrawer(ui, i % 2 === 1);
    assert(await ev(`${enabled} && ${tasks}.shadowRoot.activeElement===${expand}`));
    const closed = await client.call(surface);
    record("closed-drawer", closed);
    assert(closed.focused && !closed.drawer);
    if (i === 1) await searchShortcut(ui, true);
    return closed;
}

function nativeLog(threadId) {
    const log = readFileSync("/home/tester/app.log", "utf8")
        .split("\n")
        .filter(
            (line) =>
                line.includes("response_routed") &&
                (line.includes("method=turn/interrupt ") ||
                    (line.includes("method=turn/start ") &&
                        line.includes(`conversationId=${threadId} `))),
        );
    mark("native-receipts", log);
    const count = (method) => log.filter((l) => l.includes(`method=turn/${method} `)).length;
    assert.equal(count("start"), 1);
    assert.equal(count("interrupt"), 0);
    return { starts: count("start"), interrupts: count("interrupt") };
}

function holdTurn(held) {
    const { promise, resolve } = Promise.withResolvers();
    scriptModelResponse(
        prompt,
        Array(12).fill(async (body) => {
            const request = requestIdentity(body);
            held.push(request);
            record("held-request", request);
            await promise;
            return {
                id: "isolated-mode",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "verified completion after switching" }],
            };
        }),
    );
    return resolve;
}

async function scenario(ui, current, exercise) {
    const held = [];
    const resolve = holdTurn(held);
    let turn;
    const visits = [];
    await trial(
        "interaction",
        async () => {
            turn = await start(ui, held);
            await intact(ui, turn);
            if (exercise) return exercise(turn.before.threadId, () => intact(ui, turn));
            for (const [i, index] of [1, 2, 1, 0, 2, 0, 1, 2, 0, 2, 1, 0].entries()) {
                const keyboard = [1, 2, 5, 6, 8, 9].includes(i);
                await select(ui, index, keyboard, "mode-selection");
                if ([0, 1, 3].includes(i)) await select(ui, index, !keyboard, "mode-reselect");
                const closed = index === 2 ? await exerciseDrawer(ui, i) : undefined;
                await intact(ui, turn);
                visits.push({
                    choice: choices[index],
                    keyboard,
                    remounted: i === 1 || i === 4,
                    drawer: !!closed,
                    refocused: closed?.focused ?? false,
                });
                mark("intact", visits.at(-1));
            }
        },
        {
            release: resolve,
            complete: async () => {
                if (turn) await verifyCompletion(turn.read);
            },
        },
        () => inspect(ui, current),
    );
    await ui.wait(
        `${active}.innerText.includes("verified completion after switching")`,
        "visible reply",
    );
    await intact(ui, turn, "completed");
    return {
        visits,
        before: turn.before,
        after: await turn.read(),
        ...nativeLog(turn.before.threadId),
        draft: true,
        searchShortcut: ui.searchShortcut,
        shortcutOwnership: ui.shortcutOwnership,
    };
}

async function qualify() {
    const { roles, nonce, version, locale, localeFixture } = JSON.parse(
        readFileSync("/case.json", "utf8"),
    );
    const { client, factories, close, current, next } = await open(roles);
    let lifecycle;
    const ui = driver(client, next);
    const result = await trial(
        "window",
        async () => {
            const probe = process.env.LANGUAGE_PROBE;
            if (probe) {
                const { nativeLanguages, manualLanguages } = await import("./language-window.mjs");
                const controls = { button, menu, items, tasks };
                await ui.wait(`!!${editor} && !!${button} && !!${tasks}`, "native surfaces");
                if (probe === "restart") {
                    const { restartSelection } = await import("./language-selection.mjs");
                    await restartSelection(ui, tasks);
                    return { status: "pass", probe };
                }
                if (probe === "native") {
                    await nativeLanguages(ui, controls);
                    return { status: "pass", probe };
                }
                assert.equal(probe, "manual");
                const continuity = await scenario(ui, current, (threadId, intact) =>
                    manualLanguages(ui, controls, threadId, intact),
                );
                return { status: "pass", probe, continuity };
            }
            const result = await trial(
                "preflight",
                () => preflight(ui),
                {},
                () => inspect(ui, current),
            );
            if (result.status === "pass") result.continuity = await scenario(ui, current);
            return result;
        },
        {
            close: async () => {
                lifecycle = await close();
            },
        },
    );
    return { nonce, version, locale, localeFixture, factories, lifecycle, ...result };
}

try {
    const result = await trial("qualification", qualify, {
        disconnect: () => model.closeAllConnections(),
        stopModel: () => model.close(),
    });
    record("result", result);
    process.exitCode = result.status === "pass" ? 0 : 3;
} catch (error) {
    console.error(error);
    process.exitCode = 1;
}
process.exit(process.exitCode);
