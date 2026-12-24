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

function session(accountScope, title, automaticState) {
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
        deferReason: "等回复",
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
    const sessions = [session(accountScope, "可取消搁置", "review"), session(accountScope, "邻卡")];
    const actions = [];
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
    window.board = { root, actions };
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
    const sticky = root?.querySelector(`.card[draggable="true"] ${button}`);
    const neighbor = root?.querySelector(`.card:not([draggable="true"]) ${button}`);
    if (!sticky || !neighbor) return;
    function center(node) {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
    }
    return {
        note: center(sticky),
        tape: { x: center(sticky).x, y: sticky.getBoundingClientRect().top - 2 },
        neighbor: center(neighbor),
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
    return { mouse, key };
}

test("sticky presses cannot move or open a card while title drags still work", async (context) => {
    const socket = await start(context);
    const { mouse, key } = input(socket);
    const points = await pollOfficial(4000, () => evaluate(socket, `(${positions})()`));
    assert.ok(points, "no editable sticky on the desktop board");
    const { note, title, review, neighbor } = points;
    const editor = "board.root.querySelector('dialog[open]')?.className ?? false";
    const report = () => evaluate(socket, `[...board.actions, ${editor}]`);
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
    await mouse(neighbor, note, neighbor);
    assert.deepEqual(await report(), [false], "dragging over a fixed card opened it");
    await mouse(note, { ...note, x: note.x + 1 });
    assert.deepEqual(await report(), ["sticky-dialog"], "small pointer jitter prevented editing");
    assert.equal(await evaluate(socket, '!!board.root.querySelector(".voice-start")'), false);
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

async function openVoice(context) {
    const socket = await start(context, true);
    const { mouse, key } = input(socket);
    const run = (expression) => evaluate(socket, expression);
    const wait = (expression) =>
        pollOfficial(2000, async () => (await run(expression)) || undefined);
    const points = await pollOfficial(4000, () => run(`(${positions})()`));
    await mouse(points.note);
    await wait("!!board.root.querySelector('.voice-start')");
    await run(`window.find = selector => board.root.querySelector(selector);
        window.field = find("#defer-reason");
        window.latest = () => inputs.at(-1); true`);
    const tap = async (selector) => {
        const point = await wait(`(() => {
            const button = find('${selector}');
            if(!button || button.disabled || find('#editor').getAnimations().length) return;
            const {x,y,width,height} = button.getBoundingClientRect();
            return {x:x+width/2,y:y+height/2};
        })()`);
        assert.ok(point, selector);
        await mouse(point);
    };
    return { run, tap, key, wait };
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
    const { run, tap, wait } = await openVoice(context);
    await tap(".voice-start");
    await run("latest().reject(new DOMException('denied','NotAllowedError'));true");
    assert.equal(await wait("find('#sticky-feedback')?.textContent.includes('麦克风')"), true);
    assert.equal(await run("field.value"), "等回复");
    await tap(".voice-start");
    await tap(".voice-stop");
    await tap('[aria-label="取消听写"]');
    await tap("#cancel");
    await wait("!find('#editor')?.open");
    await tap(".card:not([draggable=true]) .sticky-note");
    await run("latest().resolve('不属于此卡');true");
    assert.equal(await run("find('#defer-reason').value"), "等回复");
    assert.deepEqual(await run("board.actions"), []);
});
