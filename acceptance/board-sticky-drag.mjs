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
            if (body.intent !== "edit-defer-reason") return new Promise(() => {});
            if (window.rejectReason) {
                await new Promise((resolve) => setTimeout(resolve, 80));
                throw new Error("保存失败");
            }
            const target = sessions.find((row) => row.id === body.id);
            target.version++;
            target.sectionVersion = `rev${target.version}`;
            target.deferReason = body.deferReason;
            return { ok: true, session: structuredClone(target) };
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
            lib: {
                entry:
                    voice === "polish"
                        ? "acceptance/sticky-polish-fixture.mjs"
                        : "src/ui/entry/desktop/mount.ts",
                formats: ["iife"],
                name: "desktop",
            },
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
    const sticky = root?.querySelector(`.card[draggable="true"] > .sticky-strip ${button}`);
    const neighbor = root?.querySelector(
        `.card:not([draggable="true"]) > .sticky-strip ${button}.sticky-empty`,
    );
    if (!sticky || !neighbor) return;
    function center(node) {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
    }
    return {
        note: center(sticky),
        tape: { x: center(sticky).x, y: center(sticky).y - sticky.offsetHeight / 2 - 3 },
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
    await mouse(points.tape, { ...points.tape, x: points.tape.x + 6 }, points.tape);
    assert.deepEqual(await report(), [false], "returning to the tape opened it");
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

async function clearDraggableReason(socket) {
    await evaluate(
        socket,
        `board.sessions[0].deferReason=null;
        board.root.querySelector("#refresh").click();true`,
    );
    return pollOfficial(2000, () =>
        evaluate(
            socket,
            `board.root.querySelectorAll(".sticky-empty").length===2 ? (${positions})() : undefined`,
        ),
    );
}

test("sticky presses cannot move or open a card while title drags still work", async (context) => {
    const socket = await start(context);
    const { mouse, key, hover } = input(socket);
    const points = await pollOfficial(4000, () => evaluate(socket, `(${positions})()`));
    assert.ok(points, "no editable sticky on the desktop board");
    const { note } = points;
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
    const empty = await clearDraggableReason(socket);
    assert.ok(empty, "draggable blank paper missing");
    await checkStickyDrag({ mouse, hover, points: empty, report });
    await mouse(empty.tape);
    assert.deepEqual(await report(), ["sticky-dialog"], "blank tape did not open its editor");
    await key("Escape", 27);
    assert.ok(await restored());
    await mouse(empty.title, empty.note, empty.review, empty.review);
    assert.deepEqual(await report(), ["drag", "resume-automatic", false]);
});

const microphone = "button.sticky-mic";
const shortcut = `.card[draggable=true] > .sticky-strip ${microphone}`;
const blank = `.card:not([draggable=true]) > .sticky-strip ${microphone}`;

async function voicePage(context, voice = true) {
    const socket = await start(context, voice);
    const { mouse, key, hold, hover } = input(socket);
    const run = (expression) => evaluate(socket, expression);
    const wait = (expression) =>
        pollOfficial(2000, async () => (await run(expression)) || undefined);
    const points = await pollOfficial(4000, () => run(`(${positions})()`));
    assert.ok(points, "missing an editable paper strip");
    await run(`window.find = selector => board.root.querySelector(selector);
        window.latest = () => inputs.at(-1);
        window.visible = element => element?.checkVisibility({checkOpacity:true,visibilityProperty:true});
        window.editorOpened = false;
        new MutationObserver(() => { window.editorOpened = true; })
            .observe(find("#editor"), { attributes:true, attributeFilter:["open"] });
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
    const resize = (width, height) =>
        socket.call("Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: false,
        });
    return { run, tap, key, wait, mouse, points, center, hold, hover, resize };
}

async function openVoice(context, voice = true) {
    const page = await voicePage(context, voice);
    await page.mouse(page.points.note);
    assert.ok(await page.wait("!!find('.voice-start')"));
    return page;
}

function visibleActions() {
    const root = window.board.root;
    const actions = root.querySelector(".sticky-actions");
    const area = actions.getBoundingClientRect();
    return [...actions.children].every((node) => {
        const box = node.getBoundingClientRect();
        const target = root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return (
            box.left >= area.left - 1 &&
            box.right <= area.right + 1 &&
            node.scrollWidth <= node.clientWidth + 1 &&
            node.contains(target)
        );
    });
}

test("language changes keep the same dictation, preview, selection and polish request", async (context) => {
    const { run, tap, wait, resize } = await openVoice(context, "polish");
    async function change(lang, phase, label) {
        await run(`document.documentElement.lang="${lang}";true`);
        assert.ok(await wait(`find(".board-page").lang==="${lang}"`));
        assert.deepEqual(
            await run(`[field===activeField,field.value,field.readOnly,inputs.length,
            latest().signal.aborted,find(".sticky-actions").dataset.voicePhase,
            find(".voice-state").firstChild.textContent.trim(),board.actions]`),
            [true, "等嗯明天", true, 1, false, phase, label, []],
        );
        for (const width of [320, 390, 1024]) {
            await resize(width, 800);
            assert.equal(await run(`(${visibleActions})()`), true, `${lang} ${phase} ${width}`);
        }
    }
    await run("window.activeField=field;field.setSelectionRange(1,3);true");
    await tap(".voice-start");
    await run("latest().preview('嗯明天');true");
    await change("zh-CN", "recording", "录音中");
    await change("en-US", "recording", "Recording");
    await tap(".voice-stop");
    await change("zh-CN", "transcribing", "转录中");
    await change("en-US", "transcribing", "Transcribing");
    await run("latest().resolve('嗯明天');true");
    assert.ok(await wait("!!find('.voice-skip')"));
    await change("zh-CN", "polishing", "润色中");
    await change("en-US", "polishing", "Polishing");
    assert.deepEqual(
        await run("[polishes.length,polishes[0].signal.aborted,polishes[0].transcript]"),
        [1, false, "嗯明天"],
    );
    await tap(".voice-skip");
    assert.ok(await wait("!field.readOnly"));
    assert.deepEqual(await run("[field.value,field.selectionStart,board.writes]"), [
        "等嗯明天",
        4,
        [],
    ]);
});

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
    assert.equal(await wait("find('#sticky-feedback')?.dataset.voiceIssue==='denied'"), true);
    assert.equal(await run("field.value"), "等回复");
    await tap(".voice-start");
    await tap(".voice-stop");
    await tap(".voice-cancel");
    await tap("#cancel");
    await wait("!find('#editor')?.open");
    await hover(points.neighborTitle);
    await tap(".card:not([draggable=true]) > .sticky-strip .sticky-empty");
    assert.ok(
        await wait("!!find('#editor[open] #defer-reason')"),
        "empty sticky was not clickable",
    );
    await run("latest().resolve('不属于此卡');true");
    assert.deepEqual(await run("[field.value, field.placeholder]"), [
        "",
        await run("find('.sticky-empty').textContent"),
    ]);
    assert.deepEqual(await run("board.actions"), []);
});

test("the card microphone accepts only a click starting on it and leaves title drags usable", async (context) => {
    const { run, mouse, points, center, tap, wait } = await voicePage(context);
    const mic = await center(shortcut);
    const report = () => run('[inputs.length, !!find("#editor[open]"), board.actions]');
    assert.notEqual(await run(`find('${shortcut}').getAttribute('aria-haspopup')`), "dialog");
    await run(`find('${shortcut}').click();true`);
    assert.deepEqual(await report(), [0, false, []]);
    const { note, title, review } = points;
    await mouse(mic, { ...mic, x: mic.x + 6 });
    await mouse(mic, note, mic);
    await mouse(mic, title);
    await mouse(mic, review, review);
    await mouse(note, mic);
    const emptyMic = await center(blank);
    await mouse(emptyMic, { ...emptyMic, x: emptyMic.x - 6 }, emptyMic);
    await mouse(emptyMic, points.neighbor);
    await mouse(points.neighbor, emptyMic);
    assert.deepEqual(await report(), [0, false, []]);
    const pencil = await center('.card[draggable=true] [data-action="edit-defer-reason"] svg');
    assert.ok(mic.x > pencil.x);
    await mouse(pencil);
    assert.ok(await wait("!!find('.voice-start')"));
    assert.equal(await run("editorOpened"), true);
    assert.deepEqual(await report(), [0, true, []]);
    await tap("#cancel");
    assert.ok(await wait("!find('#editor[open]')"));
    await mouse(title, mic, review, review);
    assert.deepEqual(await report(), [0, false, ["drag", "resume-automatic"]]);
});

test("one trusted card click shows audio levels in place and stop alone saves the final reason", async (context) => {
    const { run, mouse, center, tap, wait } = await voicePage(context);
    const mic = await center(shortcut);
    const id = await run("window.holdStart=true;board.sessions[0].id");
    await mouse(mic, { ...mic, x: mic.x + 1 });
    assert.deepEqual(await run("[inputs.length,editorOpened,board.actions]"), [1, false, []]);
    assert.ok(
        await wait(
            "find('.sticky-recorder')?.dataset.voicePhase==='starting' && !find('.sticky-stop:enabled')",
        ),
    );
    await run(`latest().recording(() => latest().stopping());
        window.peak = () => Math.max(...Array.from(board.root.querySelectorAll(".sticky-wave i"),
            bar => bar.getBoundingClientRect().height));true`);
    assert.ok(await wait("!!find('.sticky-stop:enabled') && peak()>0"));
    await run("find('.sticky-stop').click();true");
    assert.equal(await run("!!find('.sticky-stop:enabled')"), true);
    const quiet = await run("latest().level(0);peak()");
    await run("window.level=0.8;window.meter=setInterval(()=>latest().level(level),40);true");
    assert.ok(await wait(`peak() > ${quiet + 2}`), "speech did not raise the waveform");
    await run("window.level=0;true");
    assert.ok(await wait(`peak() < ${quiet + 1}`), "waveform kept moving during silence");
    await run("clearInterval(meter);latest().preview('周');latest().preview('周五');true");
    await tap(".sticky-stop");
    assert.ok(await wait("find('.sticky-recorder')?.dataset.voicePhase==='transcribing'"));
    assert.deepEqual(
        await run("[inputs.length,editorOpened,board.actions,board.sessions[0].deferReason]"),
        [1, false, [], "等回复"],
    );
    await run("latest().resolve('周五再问');true");
    assert.ok(
        await wait(
            `find('.card[data-id="${id}"] .sticky-note')?.textContent==='等回复\\n周五再问'`,
        ),
    );
    assert.equal(await run("editorOpened"), false);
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

test("stopping dictation from the keyboard keeps focus on the same card", async (context) => {
    const { run, key, wait } = await voicePage(context);
    await run(`window.owner = find('${blank}').closest('.card');find('${blank}').focus();true`);
    await key("Enter", 13);
    assert.ok(await wait("!!find('.sticky-stop')"));
    await run("find('.sticky-stop').focus();true");
    await key("Enter", 13);
    assert.ok(await wait("find('.sticky-recorder')?.dataset.voicePhase==='transcribing'"));
    await run("latest().resolve('明天确认');true");
    assert.ok(
        await wait("board.sessions[1].deferReason==='明天确认' && !find('.sticky-recorder')"),
    );
    assert.deepEqual(
        await run(`[owner.querySelector('.card-title') === board.root.activeElement,
            editorOpened,board.actions]`),
        [true, false, ["edit-defer-reason"]],
    );
});

async function startBlankDictation({ run, center, key, wait, hover, points }) {
    await center(blank);
    await run(`window.paper = find('${blank}').parentElement;
        window.strip = selector => paper.querySelector(selector);
        window.holdStart=true; true`);
    assert.ok(
        await wait(`visible(strip('.sticky-empty span')) && visible(find('${blank}')) &&
            getComputedStyle(paper, '::after').backgroundImage.includes('gradient')`),
        "blank paper and microphone must appear before hover or focus",
    );
    const reminder = await run("strip('.sticky-empty').textContent");
    assert.ok(reminder.trim(), "blank sticky lost its reminder");
    await run(`find('${blank}').focus();true`);
    assert.ok(
        await wait(`board.root.activeElement === find('${blank}') &&
            find('${blank}').checkVisibility({checkOpacity:true})`),
        "keyboard did not reveal the microphone",
    );
    await key("Enter", 13);
    await hover(points.title);
    assert.ok(
        await wait(`visible(strip('.sticky-recorder [role=status]')) &&
            strip('.sticky-recorder').dataset.voicePhase==='starting' && !find('.sticky-stop')`),
    );
    await run("window.holdStart=false;latest().recording(() => latest().stopping());true");
    assert.ok(await wait("visible(strip('.sticky-wave')) && visible(strip('.voice-recording'))"));
    const quiet = await run("window.bar=()=>strip('.sticky-wave i:last-child').offsetHeight;bar()");
    await run("latest().level(0.8);true");
    assert.ok(
        await wait(
            `bar()>${quiet + 2} && /^0:0[1-9]$/.test(strip('.voice-recording').textContent)`,
        ),
    );
    return reminder;
}

test("keyboard dictation on a blank sticky cancels with Escape and never saves the reminder", async (context) => {
    const page = await voicePage(context);
    const { run, key, tap, wait } = page;
    const reminder = await startBlankDictation(page);
    await run("latest().preview('等等');true");
    await key("Escape", 27);
    assert.ok(await wait("latest().signal.aborted && !find('.sticky-recorder')"));
    assert.deepEqual(await run("[strip('.sticky-empty').textContent,editorOpened,board.actions]"), [
        reminder,
        false,
        [],
    ]);
    await tap(blank);
    await tap(".sticky-stop");
    assert.ok(await wait("strip('.sticky-recorder')?.dataset.voicePhase==='transcribing'"));
    assert.deepEqual(await run("[board.sessions[1].deferReason,board.writes]"), [null, []]);
    await run("inputs[0].resolve('已取消');latest().resolve('等周五');true");
    assert.ok(await wait("board.sessions[1].deferReason==='等周五' && !find('.sticky-empty')"));
    assert.deepEqual(
        await run("[inputs.length, board.actions, board.writes[0].deferReason,editorOpened]"),
        [2, ["edit-defer-reason"], "等周五", false],
    );
    await tap(blank);
    await tap(".sticky-stop");
    await run("latest().resolve('再问一次');true");
    assert.ok(await wait("board.sessions[1].deferReason==='等周五\\n再问一次'"));
    assert.deepEqual(
        await run(
            "[board.writes[1].version,board.writes[1].sectionVersion,editorOpened,board.writes.length]",
        ),
        [2, "rev2", false, 2],
    );
});

test("busy, denied, failed or cancelled speech leaves the original sticky editable", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    for (const name of ["NotReadableError", "NotAllowedError", "Error"]) {
        await tap(shortcut);
        assert.ok(await wait("!!find('.sticky-stop')"));
        await run("latest().preview('预览');true");
        if (name === "Error") await tap(".sticky-stop");
        await run(`latest().reject(new DOMException("test","${name}"));true`);
        assert.ok(
            await wait("!find('.sticky-recorder') && !!find('.sticky-feedback')?.textContent"),
        );
        assert.deepEqual(
            await run(
                "[find('.card[draggable=true] .sticky-note').textContent,editorOpened,board.actions]",
            ),
            ["等回复", false, []],
        );
    }
    await tap(shortcut);
    await tap(".sticky-cancel");
    assert.deepEqual(await run("[latest().signal.aborted,inputs.length,board.actions]"), [
        true,
        4,
        [],
    ]);
    await tap(".card[draggable=true] .sticky-note");
    assert.ok(await wait("field?.value==='等回复' && !field.readOnly"));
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
    await tap(shortcut);
    assert.ok(await wait("find('.sticky-feedback')?.dataset.voiceIssue==='unsaved' && !field"));
    assert.equal(await run("inputs.length"), 1);
    await tap('.card[draggable=true] [data-action="edit-defer-reason"]');
    assert.ok(await wait("!!find('.voice-start')"));
    await run("latest().resolve('迟到');true");
    assert.deepEqual(await run("[inputs.length, field.value, board.actions]"), [
        1,
        "未确认原文",
        [],
    ]);
});

test("stale startup and stop results cannot write to a replacement deferral", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await run("window.holdStart=true;true");
    await tap(shortcut);
    await tap(".sticky-cancel");
    assert.ok(await wait("latest().signal.aborted && !find('.sticky-recorder')"));
    await tap(shortcut);
    await run("inputs[0].recording(()=>{}); inputs[0].resolve('已取消'); true");
    assert.ok(await wait("find('.sticky-recorder')?.dataset.voicePhase==='starting'"));
    await run("probes[0].revoke();probes[0].allow();true");
    assert.ok(await wait("latest().signal.aborted && !find('.sticky-recorder')"));
    await run("window.holdStart=false;latest().recording(()=>{});latest().resolve('迟到');true");
    await tap(shortcut);
    await tap(".sticky-stop");
    await run(`Object.assign(board.sessions[0],{version:2,deferReason:"已修改"});
        find("#refresh").click();true`);
    assert.ok(
        await wait(
            "latest().signal.aborted && find('.card[draggable=true] .sticky-note')?.textContent==='已修改'",
        ),
    );
    await run("latest().resolve('迟到');true");
    assert.deepEqual(await run("[inputs.length,editorOpened,board.actions]"), [3, false, []]);
});

test("hiding the board during direct speech retires its grant and never resumes automatically", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await tap(shortcut);
    assert.ok(await wait("!!find('.sticky-stop')"));
    await run("latest().preview('临时');document.querySelector('main').hidden=true;true");
    assert.ok(await wait("latest().signal.aborted && probes[0].signal.aborted"));
    await run("probes[0].allow();latest().resolve('迟到');true");
    assert.deepEqual(
        await run("[!!find('.sticky-mic'), !!find('.sticky-recorder'), editorOpened]"),
        [false, false, false],
    );
    await run("document.querySelector('main').hidden=false;true");
    assert.ok(await wait("probes.length===2 && !!find('.sticky-mic')"));
    await run("probes[0].revoke();true");
    assert.deepEqual(await run("[inputs.length,board.actions]"), [1, []]);
    await tap(shortcut);
    assert.ok(await wait("inputs.length===2 && !!find('.sticky-stop')"));
    await run("latest().preview('不保存');probes[1].revoke();true");
    assert.ok(
        await wait("latest().signal.aborted && !find('.sticky-recorder') && !find('.sticky-mic')"),
    );
    await run("latest().resolve('不得回填');true");
    assert.deepEqual(
        await run(
            "[find('.card[draggable=true] .sticky-note').textContent, editorOpened, board.actions]",
        ),
        ["等回复", false, []],
    );
});

test("direct speech only appears on currently editable cards in this account", async (context) => {
    const { run, center, wait } = await voicePage(context);
    await center(shortcut);
    const mics = "board.root.querySelectorAll('.sticky-mic').length";
    assert.equal(await run(mics), 2);
    await run("board.sessions[1].readOnly=true;find('#refresh').click();true");
    assert.ok(await wait(`${mics}===1 && !!find('${shortcut}')`));
    assert.equal(
        await run(`(() => {
            const card = find('.card[data-id="'+board.sessions[1].id+'"]');
            return visible(card.querySelector('.sticky-strip .sticky-empty:disabled')) &&
                !card.querySelector('.sticky-mic,.sticky-empty svg,[data-command="edit-defer-reason"]');
        })()`),
        true,
        "blank read-only paper lost its placeholder or offered an edit",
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
    assert.ok(await wait("inputs.length===1 && !!find('.sticky-stop')"));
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

function shortenTimeouts(run) {
    return run(`window.holdStart=true;
        const schedule = window.setTimeout;
        window.resetWait = () => { window.setTimeout = schedule; };
        window.setTimeout = (fn, ms, ...args) =>
            schedule(fn, [20000,30000].includes(ms) ? 120 : ms, ...args);true`);
}

test("inline timeouts release the mic and ignore results after the card retries", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    const timedOut =
        "latest()?.signal.aborted && find('.sticky-feedback')?.dataset.voiceIssue==='timeout' && !find('.sticky-recorder')";
    await shortenTimeouts(run);
    await tap(shortcut);
    assert.ok(await wait(timedOut));
    await run("window.holdStart=false;true");
    await tap(shortcut);
    await tap(".sticky-stop");
    assert.ok(await wait(timedOut));
    await run("resetWait();true");
    await tap(shortcut);
    await run(
        "inputs[0].recording(()=>{});inputs[0].resolve('超时');inputs[1].resolve('迟到');true",
    );
    assert.deepEqual(
        await run("[inputs.length,!!find('.sticky-stop:enabled'),editorOpened,board.actions]"),
        [3, true, false, []],
    );
    await tap(".sticky-cancel");
});

test("startup and finalization timeouts restore the draft and ignore late results after retry", async (context) => {
    const { run, tap, wait } = await openVoice(context);
    await shortenTimeouts(run);
    await tap(".voice-start");
    const timedOut =
        "latest()?.signal.aborted && find('#sticky-feedback')?.dataset.voiceIssue==='timeout' && !field.readOnly";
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
    assert.ok(await wait("!!find('.sticky-stop')"));
    await tap(".sticky-stop");
    await run("latest().resolve('周五再问');true");
    assert.ok(await wait("board.sessions[0].deferReason==='等评审\\n周五再问'"));
    assert.deepEqual(await run("[editorOpened,board.sessions[0].note,board.sessions[0].manual]"), [
        false,
        "保留备注",
        true,
    ]);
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

test("the waveform and recording controls cannot initiate a drag, stop, or cancel on release after moving", async (context) => {
    const { run, tap, center, mouse, points, wait } = await voicePage(context);
    await tap(shortcut);
    await tap(".sticky-wave");
    for (const selector of ["tape", ".sticky-wave", ".sticky-cancel", ".sticky-stop"]) {
        const start = selector === "tape" ? points.tape : await center(selector);
        await mouse(start, { ...start, x: start.x + 6 }, start);
        await mouse(start, points.review, points.review);
        assert.deepEqual(
            await run(
                "[!!find('.sticky-stop:enabled'),latest().signal.aborted,editorOpened,board.actions]",
            ),
            [true, false, false, []],
            selector,
        );
    }
    await tap(".sticky-stop");
    await tap(".sticky-cancel");
    assert.ok(await wait("latest().signal.aborted && !find('.sticky-recorder')"));
    await run("latest().resolve('过时');true");
    assert.deepEqual(await run("[inputs.length,editorOpened,board.actions]"), [1, false, []]);
});

test("a native stop without a user stop never commits a transcript", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await tap(shortcut);
    assert.ok(await wait("!!find('.sticky-stop:enabled')"));
    await run("latest().stopping();latest().resolve('服务自行结束');true");
    assert.ok(await wait("!find('.sticky-recorder')"));
    assert.deepEqual(await run("[board.sessions[0].deferReason, editorOpened,board.actions]"), [
        "等回复",
        false,
        [],
    ]);
    await tap(".card[draggable=true] .sticky-note");
    assert.ok(await wait("field?.value==='等回复\\n服务自行结束'"));
});

test("opening a different sticky cannot leave the microphone recording under the editor", async (context) => {
    const { run, tap, mouse, points, wait, hover } = await voicePage(context);
    await tap(shortcut);
    await hover(points.neighborTitle);
    await mouse(points.neighbor);
    assert.ok(
        await wait(
            "!!find('#editor[open]') && latest().signal.aborted && !find('.sticky-recorder')",
        ),
    );
    await run("latest().resolve('上一张的结果');true");
    assert.deepEqual(await run("[field.value,inputs.length,board.actions]"), ["", 1, []]);
});

test("an empty result and oversized speech preserve the saved reason without any write", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    for (const speech of ["'   '", "'长'.repeat(2000)"]) {
        await tap(shortcut);
        await tap(".sticky-stop");
        await run(`latest().resolve(${speech});true`);
        assert.ok(
            await wait("!!find('.sticky-feedback')?.textContent && !find('.sticky-recorder')"),
        );
        assert.deepEqual(await run("[board.sessions[0].deferReason,editorOpened,board.actions]"), [
            "等回复",
            false,
            [],
        ]);
    }
    await tap(".card[draggable=true] .sticky-note");
    assert.ok(
        await wait("field?.value==='等回复\\n'+'长'.repeat(2000) && find('#save')?.disabled"),
    );
});

test("a rejected reason write restores the previous sticky and reports the failure inline", async (context) => {
    const { run, tap, wait } = await voicePage(context);
    await run("window.rejectReason=true;true");
    await tap(shortcut);
    await tap(".sticky-stop");
    await run("latest().resolve('周五再问');true");
    assert.ok(await wait("!!find('.sticky-feedback')?.textContent && !find('.sticky-recorder')"));
    assert.deepEqual(
        await run(
            "[find('.card[draggable=true] .sticky-note').textContent,editorOpened,board.actions]",
        ),
        ["等回复", false, ["edit-defer-reason"]],
    );
    await tap(shortcut);
    assert.ok(await wait("find('.sticky-feedback')?.dataset.voiceIssue==='unsaved'"));
    assert.equal(await run("inputs.length"), 1);
    await tap(".card[draggable=true] .sticky-note");
    assert.ok(await wait("field?.value==='等回复\\n周五再问'"));
    await run("window.rejectReason=false;true");
    await tap("#save");
    assert.ok(
        await wait("!find('#editor[open]') && board.sessions[0].deferReason==='等回复\\n周五再问'"),
    );
    assert.deepEqual(await run("board.actions"), ["edit-defer-reason", "edit-defer-reason"]);
});

test("an empty sticky preserves speech and shows a retry path after a delayed write failure", async (context) => {
    const { run, tap, hover, points, wait } = await voicePage(context);
    await hover(points.neighborTitle);
    await tap(blank);
    assert.ok(await wait("!!find('.sticky-stop')"));
    await hover(points.title);
    assert.ok(await wait("find('.sticky-wave')?.checkVisibility({checkOpacity:true})"));
    await tap(".sticky-stop");
    await run("window.rejectReason=true;latest().resolve('等新版本');true");
    assert.ok(await wait("find('.sticky-feedback')?.dataset.voiceIssue==='saveFailed'"));
    assert.deepEqual(await run("[board.sessions[1].deferReason,editorOpened,board.actions]"), [
        null,
        false,
        ["edit-defer-reason"],
    ]);
    await tap(".sticky-empty");
    assert.ok(await wait("field?.value==='等新版本'"));
    await tap("#cancel");
    assert.ok(await wait("!find('#editor[open]') && !find('.sticky-feedback')"));
});

test("permission feedback on an empty sticky cannot hide the other card actions", async (context) => {
    const { run, tap, hover, points, wait } = await voicePage(context);
    const reminder = await run("find('.sticky-empty').textContent");
    await tap(blank);
    await run("latest().preview('未确认');true");
    await tap(".sticky-cancel");
    assert.ok(await wait("latest().signal.aborted && !find('.sticky-recorder')"));
    await run("latest().resolve('已取消');true");
    await tap(blank);
    await tap(".sticky-stop");
    await run("latest().reject(new Error('转录失败'));true");
    assert.ok(await wait("find('.sticky-feedback')?.dataset.voiceIssue==='failed'"));
    assert.deepEqual(
        await run("[find('.sticky-empty').textContent,board.sessions[1].deferReason,board.writes]"),
        [reminder, null, []],
    );
    await hover(points.neighborTitle);
    await tap(blank);
    await run("latest().reject(new DOMException('denied','NotAllowedError'));true");
    assert.ok(await wait("find('.sticky-feedback')?.dataset.voiceIssue==='denied'"));
    const card = ".card:not([draggable=true])";
    assert.ok(
        await run(`['.card-more','.archive-check','.sticky-mic','.sticky-empty'].every(selector =>
        find('${card} '+selector)?.checkVisibility({checkOpacity:true,visibilityProperty:true}))`),
    );
    await tap(`${card} .card-more`);
    assert.ok(await wait("!!find('.card-actions :popover-open')"));
    assert.deepEqual(await run("[find('.sticky-empty').textContent,editorOpened,board.actions]"), [
        reminder,
        false,
        [],
    ]);
});

test("sticky polish keeps final speech visible and skip inserts it once at the selection", async (context) => {
    const { tap, wait, run } = await openVoice(context, "polish");
    await run("field.setSelectionRange(1,3);true");
    await tap(".voice-start");
    await tap(".voice-stop");
    await run("latest().resolve('嗯明天');true");
    assert.ok(await wait("!!find('.voice-skip')"));
    assert.deepEqual(
        await run(
            "[field.value,field.readOnly,polishes[0].existingText,polishes[0].transcript,board.actions]",
        ),
        ["等嗯明天", true, "等回复", "嗯明天", []],
    );
    await tap(".voice-skip");
    assert.ok(await wait("polishes[0].signal.aborted && !field.readOnly"));
    await run("polishes[0].resolve('明天');true");
    assert.deepEqual(await run("[field.value,field.selectionStart,board.actions]"), [
        "等嗯明天",
        4,
        [],
    ]);
    await tap(".voice-start");
    await tap(".voice-stop");
    await run("latest().resolve('呃再讨论');true");
    assert.ok(await wait("!!find('.voice-skip')"));
    await run("polishes[1].resolve('再讨论');true");
    assert.ok(await wait("field.value==='等嗯明天再讨论' && !field.readOnly"));
    assert.deepEqual(await run("board.actions"), []);
    await tap("#save");
    assert.deepEqual(await run("board.writes.map(x=>x.deferReason)"), ["等嗯明天再讨论"]);
});

test("sticky card skips to the raw transcript once or appends the polished result", async (context) => {
    const { tap, wait, run } = await voicePage(context, "polish");
    await tap(shortcut);
    await tap(".sticky-stop");
    await run("latest().resolve('嗯下午三点');true");
    assert.ok(await wait("find('.sticky-polishing')?.textContent.includes('嗯下午三点')"));
    assert.deepEqual(
        await run("[polishes[0].id===board.sessions[0].id,polishes[0].existingText,board.writes]"),
        [true, "等回复", []],
    );
    await tap(".voice-skip");
    assert.ok(await wait("polishes[0].signal.aborted && board.writes.length===1"));
    await tap(blank);
    await tap(".sticky-stop");
    await run("latest().resolve('呃上线');polishes[0].resolve('周三');true");
    assert.ok(await wait("polishes.length===2"));
    await run("polishes[1].resolve('上线');true");
    assert.ok(await wait("board.writes.length===2"));
    assert.deepEqual(await run("board.writes.map(x=>x.deferReason)"), [
        "等回复\n嗯下午三点",
        "上线",
    ]);
});

test("sticky polish uses raw text on rejection and timeout but discards cancelled generations", async (context) => {
    const { tap, wait, run, key } = await openVoice(context, "polish");
    await run("field.setSelectionRange(3,3);true");
    async function start() {
        await tap(".voice-start");
        await tap(".voice-stop");
        await run("latest().resolve('呃原文');true");
        assert.ok(await wait("!!find('.voice-skip')"));
    }
    await start();
    await key("Escape", 27);
    assert.ok(
        await wait("polishes[0].signal.aborted && !field.readOnly && field.value==='等回复'"),
    );
    await start();
    await run("polishes[0].resolve('过期');polishes[1].reject(Error('offline'));true");
    assert.ok(await wait("!field.readOnly && field.value==='等回复呃原文'"));
    await run(
        "const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===8000?250:ms,...args);true",
    );
    await start();
    assert.ok(await wait("polishes[2].signal.aborted && !field.readOnly"));
    assert.deepEqual(await run("[field.value,board.writes]"), ["等回复呃原文呃原文", []]);
});

test("sticky polish loses authorization with the microphone and keeps automatic stops as drafts", async (context) => {
    const { tap, wait, run, mouse, points } = await voicePage(context, "polish");
    await tap(shortcut);
    await tap(".sticky-stop");
    await run("latest().resolve('原始转写');true");
    assert.ok(await wait("!!find('.voice-skip')"));
    await run("probes[0].revoke();probes[0].allow();polishes[0].resolve('迟到');true");
    assert.ok(await wait("polishes[0].signal.aborted && !find('.voice-skip')"));
    await tap(shortcut);
    await run("latest().stopping();latest().resolve('嗯明天');true");
    assert.ok(await wait("polishes.length===2"));
    await run("polishes[1].resolve('明天');true");
    assert.ok(await wait("!!find('.sticky-feedback')"));
    await mouse(points.note);
    assert.ok(await wait("field?.value==='等回复\\n明天'"));
    assert.deepEqual(await run("board.writes"), []);
});

test("sticky cleanup isolates context and rejects lost time, negation, numbers or names", async () => {
    const { polishTranscript } = await import("../src/extensions/desktop/sticky-polish.ts");
    const raw = "嗯下周四，先不动 thread/name/set 的 20 项";
    const clean = "下周四，先不动 thread/name/set 的 20 项。";
    const long = "先核对这件事情，然后整理资料，给我一份清单。";
    assert.equal(await polishTranscript(long, undefined, async () => "可以"), long);
    const context = { title: "标题", reply: "r".repeat(1200), existingText: "x".repeat(2100) };
    const result = await polishTranscript(raw, context, async (instructions, input) => {
        assert.ok(!instructions.includes(raw));
        assert.deepEqual(JSON.parse(input), {
            ...context,
            reply: "r".repeat(1000),
            existingText: "x".repeat(2000),
            transcript: raw,
        });
        return clean;
    });
    assert.equal(result, clean);
    for (const invalid of [
        null,
        "",
        "  ",
        clean.replace("下周", "周"),
        clean.replace("不", ""),
        clean.replace("20", "12"),
        clean.replace("thread/name/set", "其他接口"),
        clean.repeat(4),
    ]) {
        assert.equal(await polishTranscript(raw, undefined, async () => invalid), raw);
    }
});
