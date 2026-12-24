import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { connect, evaluate } from "../dist/installer/official/attach.js";
import { pollOfficial, readPort, targets } from "../dist/installer/official/launch.js";

function session(accountScope, title, deferReason, automaticState) {
    const id = crypto.randomUUID();
    return {
        id,
        threadId: id,
        hostId: "local",
        accountScope,
        accessId: "first",
        title,
        state: "deferred",
        automaticState,
        lifecycleManaged: true,
        canDefer: true,
        note: "保留备注",
        deferReason,
        readOnly: false,
        canOpen: true,
        presence: "present",
        version: 1,
        inputVersion: 1,
        sectionVersion: "original",
    };
}

function mount(mountEnhancerBoard, session) {
    const accountScope = "a".repeat(64);
    const sessions = [
        session(accountScope, "可取消搁置", "等回复", "review"),
        session(accountScope, "邻卡", null),
    ];
    const actions = [];
    const writes = [];
    async function request(path, body) {
        if (path === "/api/sessions")
            return {
                accountScope,
                states: { review: "待审阅", deferred: "待处理" },
                sessions: structuredClone(sessions),
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (path === "/api/state") {
            actions.push(body.intent);
            writes.push(body);
            return new Promise(() => {});
        }
        return {};
    }
    const panel = document.querySelector("main");
    mountEnhancerBoard(panel, request, () => {}, { open: () => actions.push("open"), close() {} });
    const root = panel.firstElementChild.shadowRoot;
    root.addEventListener("dragstart", (event) => {
        if (!event.defaultPrevented) actions.push("drag");
    });
    window.board = { root, actions, writes, sessions };
}

async function writePage(folder, voice) {
    const built = await build({
        configFile: fileURLToPath(
            new URL("../src/ui/entry/desktop/vite.config.mts", import.meta.url),
        ),
        logLevel: "error",
        resolve: {
            alias: voice
                ? [
                      {
                          find: /.*extensions\/desktop\/sticky-dictation$/,
                          replacement: fileURLToPath(
                              new URL("./sticky-voice-fixture.mjs", import.meta.url),
                          ),
                      },
                  ]
                : [],
        },
        build: {
            write: false,
            lib: { entry: "src/ui/entry/desktop/mount.ts", formats: ["iife"], name: "desktop" },
        },
    });
    const page = join(folder, "board.html");
    const script = [built]
        .flat()
        .at(-1)
        .output.find((entry) => entry.type === "chunk").code;
    await writeFile(join(folder, "board.js"), script);
    await writeFile(
        page,
        `<!doctype html><meta charset="utf-8"><main style="height:100vh"></main>
        <script src="board.js"></script><script>(${mount})(desktop.mountEnhancerBoard, ${session})</script>`,
    );
    return pathToFileURL(page).href;
}

async function start(context, voice = false) {
    const folder = await mkdtemp(join(tmpdir(), "sticky-"));
    const profile = join(folder, "profile");
    let chrome, closed, socket;
    context.after(async () => {
        socket?.close();
        chrome?.kill();
        await closed;
        await rm(folder, { recursive: true, force: true, maxRetries: 3 });
    });
    const url = await writePage(folder, voice);
    const browser =
        process.env.BOARD_TEST_BROWSER ??
        (process.platform === "darwin"
            ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
            : "google-chrome");
    chrome = spawn(
        browser,
        [
            "--headless",
            "--no-proxy-server",
            "--remote-debugging-port=0",
            "--window-size=1600,900",
            `--user-data-dir=${profile}`,
            url,
        ],
        { timeout: 20000, stdio: "ignore" },
    );
    await once(chrome, "spawn");
    closed = once(chrome, "close");
    const target = await pollOfficial(5000, async () => {
        const port = readPort(profile);
        if (port)
            return (await targets(port)).find((row) => row.url === url && row.type === "page");
    });
    assert.ok(target, "Chrome did not load the isolated desktop board");
    socket = await connect(target.webSocketDebuggerUrl);
    return socket;
}

function positions() {
    const root = window.board?.root;
    const button = 'button[data-action="edit-defer-reason"]:enabled';
    const sticky = root?.querySelector(`.card[draggable="true"] .sticky-strip ${button}`);
    const neighbor = root?.querySelector(
        `.card:not([draggable="true"]) .card-actions ${button}.sticky-empty`,
    );
    if (!sticky || !neighbor) return;
    function center(node) {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
    }
    return {
        note: center(sticky),
        tape: { x: center(sticky).x, y: sticky.getBoundingClientRect().top - 2 },
        neighbor: center(neighbor),
        neighborTitle: center(neighbor.closest(".card").querySelector(".card-title")),
        title: center(sticky.closest(".card").querySelector(".card-title")),
        review: center(root.querySelector("#column-review .column-heading")),
    };
}

function restoredFocus() {
    const button = window.board.root.activeElement;
    if (button?.dataset.action === "edit-defer-reason" && button.closest(".card")?.draggable)
        return true;
}

function input(socket) {
    async function send(method, params) {
        const reply = await socket.call(`Input.dispatch${method}Event`, params);
        assert.equal(reply.error, undefined);
    }
    async function mouse(from, ...points) {
        const held = { buttons: 1, button: "left" };
        await send("Mouse", { type: "mouseMoved", ...from });
        await send("Mouse", { type: "mousePressed", ...held, ...from, clickCount: 1 });
        for (const point of points) await send("Mouse", { type: "mouseMoved", ...held, ...point });
        await send("Mouse", {
            type: "mouseReleased",
            button: "left",
            clickCount: 1,
            ...(points.at(-1) ?? from),
        });
    }
    async function hold(point, during) {
        await send("Mouse", { type: "mouseMoved", ...point });
        await send("Mouse", {
            type: "mousePressed",
            ...point,
            buttons: 1,
            button: "left",
            clickCount: 1,
        });
        await during();
        await send("Mouse", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
    }
    async function key(key, windowsVirtualKeyCode) {
        for (const type of ["keyDown", "keyUp"])
            await send("Key", {
                type,
                key,
                code: key,
                windowsVirtualKeyCode,
                text: type === "keyDown" && key === "Enter" ? "\r" : "",
            });
    }
    return { mouse, key, hold, hover: (point) => send("Mouse", { type: "mouseMoved", ...point }) };
}

async function checkStickyDrag({ mouse, hover, points, report }) {
    const { note, title, review, neighbor } = points;
    const shift = { ...note, x: note.x + 16 };
    await mouse(points.tape, shift, review, review);
    assert.deepEqual(await report(), [false], "dragging from tape moved the session");
    await mouse(note, shift, review, review);
    assert.deepEqual(await report(), [false], "dragged the sticky to another column");
    await mouse(note, shift);
    assert.deepEqual(await report(), [false], "moving within the sticky opened it");
    await mouse(note, title);
    assert.deepEqual(await report(), [false], "released over the card title");
    await mouse(note, neighbor);
    assert.deepEqual(await report(), [false], "released over the next sticky");
    await mouse(note, title, note);
    assert.deepEqual(await report(), [false], "returning to the sticky opened it");
    await hover(points.neighborTitle);
    await mouse(neighbor, note, neighbor);
    assert.deepEqual(await report(), [false], "dragging over a fixed card opened it");
}

test("sticky presses cannot move or open a card while title drags still work", async (context) => {
    const socket = await start(context);
    const { mouse, key, hover } = input(socket);
    const points = await pollOfficial(4000, () => evaluate(socket, `(${positions})()`));
    assert.ok(points, "no editable sticky on the desktop board");
    const { note, title, review } = points;
    const editor = "board.root.querySelector('dialog[open]')?.className ?? false";
    const report = () => evaluate(socket, `[...board.actions, ${editor}]`);
    await checkStickyDrag({ mouse, hover, points, report });
    await mouse(note, { ...note, x: note.x + 1 });
    assert.deepEqual(await report(), ["sticky-dialog"], "small pointer jitter prevented editing");
    assert.equal(await evaluate(socket, '!!board.root.querySelector(".voice-start")'), false);
    assert.equal(await evaluate(socket, `!!board.root.querySelector('${microphone}')`), false);
    await key("Escape", 27);
    const restored = () => pollOfficial(2000, () => evaluate(socket, `(${restoredFocus})()`));
    assert.ok(await restored(), "closing the editor did not return focus to the sticky");
    assert.deepEqual(await report(), [false]);
    await key("Enter", 13);
    assert.deepEqual(
        await report(),
        ["sticky-dialog"],
        "keyboard activation after restoring focus",
    );
    await key("Escape", 27);
    assert.ok(await restored());
    await mouse(points.tape, points.tape);
    assert.deepEqual(await report(), ["sticky-dialog"], "tape was not part of the sticky");
    await key("Escape", 27);
    assert.ok(await restored());
    await mouse(title, note, review, review);
    assert.deepEqual(await report(), ["drag", "resume-automatic", false]);
});

const microphone = 'button[data-action="dictate-defer-reason"]';
const shortcut = `.card[draggable=true] ${microphone}`;
const blank = `.card:not([draggable=true]) .card-actions ${microphone}.sticky-mic`;

async function voicePage(context) {
    const socket = await start(context, true);
    const { mouse, key, hold, hover } = input(socket);
    const run = (expression) => evaluate(socket, expression);
    const wait = (expression) =>
        pollOfficial(2000, async () => (await run(expression)) || undefined);
    const points = await pollOfficial(4000, () => run(`(${positions})()`));
    await run(`window.find = selector => board.root.querySelector(selector);
        window.latest = () => inputs.at(-1);
        Object.defineProperty(window, "field", {get: () => find("#defer-reason")});true`);
    const center = async (selector) => {
        const point = await wait(`(() => {
            const button = find('${selector}');
            if(!button || button.disabled || find('#editor').getAnimations().length) return;
            const {x,y,width,height} = button.getBoundingClientRect();
            return {x:x+width/2,y:y+height/2};
        })()`);
        assert.ok(point, selector);
        return point;
    };
    const tap = async (selector) => mouse(await center(selector));
    return { run, tap, key, wait, mouse, points, center, hold, hover };
}

async function openVoice(context) {
    const page = await voicePage(context);
    await page.mouse(page.points.note);
    assert.ok(await page.wait("!!find('.voice-start')"));
    return page;
}

test("sticky dictation previews only, restores cancelled text and requires confirmation", async (context) => {
    const { run, tap, key, wait } = await openVoice(context);
    assert.equal(await run('find(".voice-start").click(); inputs.length'), 0);
    await run("field.setSelectionRange(1,3);true");
    await tap(".voice-start");
    await run("latest().preview('周五');true");
    assert.deepEqual(await run('[field.value, field.readOnly, !!find("#save"), board.actions]'), [
        "等周五",
        true,
        false,
        [],
    ]);
    await key("Escape", 27);
    assert.equal(await wait("latest().signal.aborted && !!find('.voice-start')"), true);
    assert.deepEqual(await run("[field.value,field.selectionStart,field.selectionEnd]"), [
        "等回复",
        1,
        3,
    ]);
    await tap(".voice-start");
    await run("inputs[0].resolve('迟到的文字'); latest().preview('明天');true");
    await tap(".voice-stop");
    assert.equal(await run("field.value"), "等明天");
    await run("latest().resolve('明天开会');true");
    assert.equal(
        await wait("field.value==='等明天开会' && board.root.activeElement===field"),
        true,
    );
    assert.deepEqual(await run("[field.selectionStart,board.actions]"), [5, []]);
    await tap(".voice-start");
    await tap(".voice-stop");
    await run("latest().resolve('再讨论');true");
    assert.equal(await wait("field.value==='等明天开会再讨论'"), true);
    await tap("#save");
    assert.deepEqual(await run("board.actions"), ["edit-defer-reason"]);
});

test("sticky dictation keeps the draft on denial and ignores a result after dismissal", async (context) => {
    const { run, tap, wait, hover, points } = await openVoice(context);
    await tap(".voice-start");
    await run("latest().reject(new DOMException('denied','NotAllowedError'));true");
    assert.equal(await wait("find('#sticky-feedback')?.textContent.includes('麦克风')"), true);
    assert.equal(await run("field.value"), "等回复");
    await tap(".voice-start");
    await tap(".voice-stop");
    await tap('[aria-label="取消听写"]');
    await tap("#cancel");
    await wait("!find('#editor')?.open");
    await hover(points.neighborTitle);
    await tap(".card:not([draggable=true]) .card-actions .sticky-empty");
    assert.ok(
        await wait("!!find('#editor[open] #defer-reason')"),
        "empty sticky was not clickable",
    );
    await run("latest().resolve('不属于此卡');true");
    assert.equal(await run("find('#defer-reason').value"), "");
    assert.deepEqual(await run("board.actions"), []);
});

test("the card microphone accepts only a click starting on it and leaves title drags usable", async (context) => {
    const { run, mouse, points, center, tap, wait } = await voicePage(context);
    const mic = await center(shortcut);
    const report = () => run('[inputs.length, !!find("#editor[open]"), board.actions]');
    await run(`find('${shortcut}').click();true`);
    assert.deepEqual(await report(), [0, false, []]);
    const { note, title, review } = points;
    await mouse(mic, { ...mic, x: mic.x + 6 });
    await mouse(mic, note, mic);
    await mouse(mic, title);
    await mouse(mic, review, review);
    await mouse(note, mic);
    assert.deepEqual(await report(), [0, false, []]);
    const pencil = await center('.card[draggable=true] [data-action="edit-defer-reason"] svg');
    assert.ok(mic.x > pencil.x);
    await mouse(pencil);
    assert.ok(await wait("!!find('.voice-start')"));
    assert.deepEqual(await report(), [0, true, []]);
    await tap("#cancel");
    assert.ok(await wait("!find('#editor[open]')"));
    await mouse(title, mic, review, review);
    assert.deepEqual(await report(), [0, false, ["drag", "resume-automatic"]]);
});

test("one trusted card microphone click appends speech and saves only the confirmed reason", async (context) => {
    const { run, mouse, center, tap, wait } = await voicePage(context);
    const mic = await center(shortcut);
    const id = await run(`find('${shortcut}').closest(".card").dataset.id`);
    await mouse(mic, { ...mic, x: mic.x + 1 });
    assert.ok(await wait("!!find('#editor[open] .voice-stop')"));
    assert.deepEqual(await run("[inputs.length, field.value, field.readOnly, board.actions]"), [
        1,
        "等回复",
        true,
        [],
    ]);
    await run("latest().preview('周');latest().preview('周五');true");
    assert.equal(await run("field.value"), "等回复\n周五");
    await tap(".voice-stop");
    await run("latest().resolve('周五再问');true");
    assert.ok(await wait("!!find('#save:enabled')"));
    assert.deepEqual(await run("[inputs.length, field.value, board.actions]"), [
        1,
        "等回复\n周五再问",
        [],
    ]);
    await tap("#save");
    assert.deepEqual(await run("board.writes"), [
        {
            id,
            intent: "edit-defer-reason",
            deferReason: "等回复\n周五再问",
            version: 1,
            inputVersion: 1,
            sectionVersion: "original",
        },
    ]);
});

test("keyboard dictation on a blank sticky leaves the reminder out of the draft and request", async (context) => {
    const { run, center, key, tap, wait } = await voicePage(context);
    await center(blank);
    await run(`find('${blank}').focus();true`);
    assert.ok(
        await wait(`board.root.activeElement === find('${blank}') &&
            find('${blank}').checkVisibility({checkOpacity:true})`),
        "keyboard did not reveal the microphone",
    );
    assert.equal(await run('find(".card-actions .sticky-empty").textContent.trim()'), "");
    await key("Enter", 13);
    assert.ok(await wait("!!find('.voice-stop')"));
    const hint = await run("field.placeholder");
    assert.ok(hint.trim());
    assert.equal(
        await run(`find('${blank}').closest(".card").textContent.includes(field.placeholder)`),
        false,
    );
    assert.deepEqual(await run("[inputs.length, field.value, field.placeholder]"), [1, "", hint]);
    await run("latest().preview('等等');true");
    await key("Escape", 27);
    assert.ok(await wait("latest().signal.aborted && !!find('.voice-start')"));
    assert.deepEqual(await run("[field.value, field.placeholder, board.actions]"), ["", hint, []]);
    await tap(".voice-start");
    await tap(".voice-stop");
    await run("inputs[0].resolve('已取消');latest().resolve('等周五');true");
    assert.ok(await wait("field.value==='等周五' && !field.readOnly"));
    await tap("#save");
    assert.deepEqual(await run("[inputs.length, board.actions, board.writes[0].deferReason]"), [
        2,
        ["edit-defer-reason"],
        "等周五",
    ]);
});

test("a busy microphone or failed transcription leaves the original sticky editable for retry", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await tap(shortcut);
    assert.ok(await wait("!!find('.voice-stop')"));
    await run("latest().reject(new DOMException('busy','NotReadableError'));true");
    assert.ok(
        await wait("find('#sticky-feedback')?.textContent.includes('麦克风') && !field.readOnly"),
    );
    assert.equal(await run("field.value"), "等回复");
    await tap(".voice-start");
    await run("latest().preview('未确认');true");
    await tap(".voice-stop");
    await run("latest().reject(new Error('failed'));true");
    assert.ok(await wait("!!find('.voice-start') && !field.readOnly"));
    assert.deepEqual(await run("[inputs.length, field.value, board.actions]"), [2, "等回复", []]);
    await tap("#cancel");
    assert.ok(await wait("!find('#editor[open]')"));
    await tap(shortcut);
    assert.ok(await wait("inputs.length === 3 && !!find('.voice-stop')"));
    await tap('[aria-label="取消听写"]');
    assert.deepEqual(await run("[latest().signal.aborted,field.value,board.actions]"), [
        true,
        "等回复",
        [],
    ]);
});

test("Escape during startup and pagehide while stopping both discard late speech", async (context) => {
    const { run, tap, key, wait } = await openVoice(context);
    await run("window.holdStart=true;field.setSelectionRange(1,3);true");
    await tap(".voice-start");
    assert.ok(await wait("inputs.length===1 && !find('.voice-stop') && field.readOnly"));
    const indicator = () =>
        run('getComputedStyle(find(".voice-state"),"::before").backgroundColor');
    const pending = await indicator();
    await key("Escape", 27);
    assert.ok(await wait("latest().signal.aborted && !!find('.voice-start')"));
    await run(`window.holdStart=false;
        latest().recording(()=>{});
        latest().preview('中止');
        latest().resolve('不应写入');true`);
    assert.deepEqual(await run("[field.value, field.selectionStart, field.selectionEnd]"), [
        "等回复",
        1,
        3,
    ]);
    await tap(".voice-start");
    assert.notEqual(await indicator(), pending);
    await tap(".voice-stop");
    assert.equal(await indicator(), pending);
    await run("window.dispatchEvent(new PageTransitionEvent('pagehide'));true");
    assert.ok(await wait("latest().signal.aborted"));
    await run("latest().resolve('已经离开');true");
    assert.deepEqual(await run("[inputs.length, field.value, board.actions]"), [2, "等回复", []]);
});

test("a revoked card discards speech previews but retains the typed draft without restarting", async (context) => {
    const { run, tap, wait } = await openVoice(context);
    await run(
        `field.value="未确认原文";field.dispatchEvent(new Event("input",{bubbles:true}));true`,
    );
    await tap(".voice-start");
    await run("latest().preview('识别预览');true");
    assert.ok(await wait("field.value.includes('识别预览')"));
    await run("board.sessions[0].accessId='reconnected';find('#refresh').click();true");
    assert.ok(await wait("latest().signal.aborted && !find('#editor[open]')"));
    await tap('.card[draggable=true] [data-action="edit-defer-reason"]');
    assert.ok(await wait("!!find('.voice-start')"));
    await run("latest().resolve('迟到');true");
    assert.deepEqual(await run("[inputs.length, field.value, board.actions]"), [
        1,
        "未确认原文",
        [],
    ]);
});

test("closing or withdrawing access while the sticky opens invalidates the original gesture", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await run(
        'find("#editor").addEventListener("focusin", () => find("#editor").close(), {once:true});true',
    );
    await tap(shortcut);
    assert.ok(await wait("!find('#editor[open]') && !field"));
    assert.equal(await run("inputs.length"), 0);
    await run(
        'find("#editor").addEventListener("focusin", () => {probes[0].revoke();probes[0].allow();}, {once:true});true',
    );
    await tap(shortcut);
    assert.ok(await wait("!!find('#editor[open] .voice-start')"));
    assert.deepEqual(await run("[probes.length, inputs.length,field.value]"), [1, 0, "等回复"]);
    await tap("#cancel");
    assert.ok(
        await wait("!find('#editor[open]') && board.root.activeElement?.matches('.sticky-mic')"),
    );
    await tap(shortcut);
    assert.ok(await wait("!!find('.voice-stop')"));
    assert.equal(await run("inputs.length"), 1);
});

test("hiding the board during direct speech retires its grant and never resumes automatically", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await tap(shortcut);
    assert.ok(await wait("!!find('.voice-stop')"));
    await run("latest().preview('临时');document.querySelector('main').hidden=true;true");
    assert.ok(await wait("latest().signal.aborted && probes[0].signal.aborted"));
    await run("probes[0].allow();latest().resolve('迟到');true");
    assert.deepEqual(await run("[!!find('.sticky-mic'), !!find('.voice-start'), field.value]"), [
        false,
        false,
        "等回复",
    ]);
    await run("document.querySelector('main').hidden=false;true");
    assert.ok(await wait("probes.length===2 && !!find('.voice-start')"));
    await run("probes[0].revoke();true");
    assert.deepEqual(
        await run("[!!find('.voice-start'), inputs.length, field.value, board.actions]"),
        [true, 1, "等回复", []],
    );
    await tap(".voice-start");
    assert.ok(await wait("inputs.length===2 && !!find('.voice-stop')"));
    await run("latest().preview('不保存');probes[1].revoke();true");
    assert.ok(await wait("latest().signal.aborted && !field.readOnly && !find('.voice-start')"));
    await run("latest().resolve('不得回填');true");
    assert.deepEqual(await run("[field.value, !!find('.sticky-mic'), board.actions]"), [
        "等回复",
        false,
        [],
    ]);
});

test("direct speech only appears on currently editable cards in this account", async (context) => {
    const { run, center, wait } = await voicePage(context);
    await center(shortcut);
    const mics = "board.root.querySelectorAll('.sticky-mic').length";
    assert.equal(await run(mics), 2);
    await run("board.sessions[1].readOnly=true;find('#refresh').click();true");
    assert.ok(await wait(`${mics}===1 && !!find('${shortcut}')`));
    assert.equal(
        await run(`find('.card[data-id="'+board.sessions[1].id+'"]').querySelector(
            '.sticky-paper,[data-command="edit-defer-reason"]') === null`),
        true,
        "blank read-only deferral offered a sticky",
    );
    await run(
        `board.sessions[0].readOnly=true;board.sessions[1].readOnly=false;
        board.sessions[1].accountScope='b'.repeat(64);find('#refresh').click();true`,
    );
    assert.ok(await wait(`${mics}===0`));
    assert.deepEqual(await run("[inputs.length, board.actions]"), [0, []]);
});

test("a press held across replacement of the deferral cannot dictate into the new one", async (context) => {
    const { run, center, hold, tap, wait } = await voicePage(context);
    for (const key of ["version", "inputVersion", "sectionVersion", "hostId"]) {
        const reason = `更新${key}`;
        await hold(await center(shortcut), async () => {
            const value = key === "version" || key === "inputVersion" ? 2 : "changed";
            await run(
                `Object.assign(board.sessions[0],${JSON.stringify({ [key]: value, deferReason: reason })});find("#refresh").click();true`,
            );
            assert.ok(
                await wait(
                    `find(".card[draggable=true] .sticky-note")?.textContent===${JSON.stringify(reason)}`,
                ),
            );
        });
        assert.deepEqual(await run("[inputs.length,!!field,board.actions]"), [0, false, []], key);
    }
    await tap(shortcut);
    assert.ok(await wait("inputs.length===1 && !!find('.voice-stop')"));
});

test("renewing eligibility invalidates an in-flight press on either microphone", async (context) => {
    const { run, center, hold, tap, wait, points, mouse } = await voicePage(context);
    const renew = () => run("probes[0].revoke();probes[0].allow();true");
    await hold(await center(shortcut), renew);
    assert.deepEqual(await run("[inputs.length,!!field,board.actions]"), [0, false, []]);
    await mouse(points.note);
    assert.ok(await wait("!!find('.voice-start')"));
    await hold(await center(".voice-start"), renew);
    assert.deepEqual(await run("[inputs.length,field.value,board.actions]"), [0, "等回复", []]);
    await tap(".voice-start");
    assert.ok(await wait("inputs.length===1 && !!find('.voice-stop')"));
});

test("startup and finalization timeouts restore the draft and ignore late results after retry", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await run(`window.holdStart=true;
        const schedule = window.setTimeout;
        window.resetWait = () => { window.setTimeout = schedule; };
        window.setTimeout = (fn, ms, ...args) =>
            schedule(fn, [20000,30000].includes(ms) ? 120 : ms, ...args);true`);
    await tap(shortcut);
    const timedOut =
        "latest()?.signal.aborted && find('#sticky-feedback')?.textContent.includes('超时') && !field.readOnly";
    assert.ok(await wait(timedOut));
    assert.equal(await run("field.value"), "等回复");
    await run("window.holdStart=false;field.setSelectionRange(1,3);true");
    await tap(".voice-start");
    await tap(".voice-stop");
    assert.ok(await wait(timedOut));
    assert.deepEqual(await run("[field.value,field.selectionStart,field.selectionEnd]"), [
        "等回复",
        1,
        3,
    ]);
    await run("resetWait();true");
    await tap(".voice-start");
    await run("inputs[0].resolve('过时');inputs[1].preview('过时');inputs[1].resolve('过时');true");
    assert.deepEqual(await run("[inputs.length,field.value,board.actions]"), [3, "等回复", []]);
    await tap(".voice-stop");
    await run("latest().resolve('周五');true");
    assert.ok(await wait("field.value==='等周五' && !field.readOnly"));
});

test("Work appends to the current deferral without changing its note or manual placement", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await run(`Object.assign(board.sessions[0],{
        source:"cloud",cloudSource:"work",cloudManaged:true,manual:true,sectionVersion:"work",
        cloudExecution:"review",deferReason:"等评审"
    });find("#refresh").click();true`);
    const id = await run("board.sessions[0].id");
    const card = `.card[data-id="${id}"]`;
    assert.ok(await wait(`find('${card} .sticky-note')?.textContent==="等评审"`));
    await tap(`${card} .sticky-mic`);
    assert.ok(await wait("!!find('.voice-stop')"));
    await tap(".voice-stop");
    await run("latest().resolve('周五再问');true");
    assert.ok(await wait("field.value==='等评审\\n周五再问' && !field.readOnly"));
    assert.deepEqual(await run("board.actions"), []);
    await tap("#save");
    assert.deepEqual(await run("board.writes"), [
        {
            id,
            intent: "edit-defer-reason",
            deferReason: "等评审\n周五再问",
            version: 1,
            inputVersion: 1,
            sectionVersion: "work",
        },
    ]);
});
