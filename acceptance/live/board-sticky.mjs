import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { record } from "./compatibility/trial.mjs";
import { until } from "./composer/native-composer-cdp.mjs";

async function revisions(id) {
    const home = "/home/tester/codex";
    const ledgers = (await readdir(home)).filter((name) =>
        /^enhancer-tasks-v2-[a-f0-9]{64}$/.test(name),
    );
    assert.equal(ledgers.length, 1);
    const directory = join(home, ledgers[0]);
    const entries = (await readdir(directory)).filter(
        (name) => name.startsWith(id + ".") && name.endsWith(".json"),
    );
    const records = await Promise.all(
        entries.map(async (name) => {
            const { session } = JSON.parse(await readFile(join(directory, name), "utf8"));
            return session;
        }),
    );
    return records.sort((a, b) => a.version - b.version);
}

function pointer({ evaluate, send }) {
    const point = (element) =>
        evaluate(`(() => {
        const { x,y,width,height } = (${element}).getBoundingClientRect();
        return {x: x+width/2, y: y+height/2};
    })()`);
    const move = async (element, held = false) =>
        send("Input.dispatchMouseEvent", {
            type: "mouseMoved",
            ...(await point(element)),
            button: held ? "left" : "none",
            buttons: held ? 1 : 0,
        });
    const press = async (element, down) =>
        send("Input.dispatchMouseEvent", {
            type: down ? "mousePressed" : "mouseReleased",
            ...(await point(element)),
            button: "left",
            buttons: down ? 1 : 0,
            clickCount: 1,
        });
    async function tap(element) {
        await until(
            () => evaluate(`!!(${element})?.checkVisibility() && !(${element}).disabled`),
            element,
        );
        await move(element);
        await delay(180);
        await press(element, true);
        await press(element, false);
    }
    async function drag(from, to) {
        const start = await point(from);
        const end = await point(to);
        await move(from);
        await press(from, true);
        for (let i = 1; i <= 12; i++)
            await send("Input.dispatchMouseEvent", {
                type: "mouseMoved",
                button: "left",
                buttons: 1,
                x: start.x + ((end.x - start.x) * i) / 12,
                y: start.y + ((end.y - start.y) * i) / 12,
            });
        await move(to, true);
        await press(to, false);
    }
    return { move, tap, drag };
}

function controls(client, { board, ui, id }) {
    const { send, evaluate } = client;
    const { tap, move, drag } = pointer(client);
    const card = `${board}?.querySelector('.card[data-id="${id}"]')`;
    const action = (name) => `${card}?.querySelector('[data-action="${name}"]')`;
    const title = `${card}?.querySelector(".card-title")`;
    const sticky = action("edit-defer-reason");
    const note = action("edit-note");
    const editor = ui("editor");
    const reason = ui("defer-reason");
    const wait = (condition, label) => until(() => evaluate(`Boolean(${condition})`), label);
    const info = () =>
        evaluate(`({
        state:${card}?.closest(".column")?.dataset.state,
        sticky:${sticky}?.textContent,tone:${sticky}?.dataset.tone,
        note:${note}?.textContent,dialog:${editor}?.open
    })`);
    async function screenshot(name) {
        await delay(330);
        const { data } = await send("Page.captureScreenshot", { format: "png" });
        await writeFile(`/evidence/${name}.png`, Buffer.from(data, "base64"), { flag: "wx" });
    }
    async function put(field, text) {
        await evaluate(`${field}.focus();${field}.select();true`);
        await send("Input.insertText", { text });
        assert.equal(await evaluate(`${field}.value`), text);
    }
    async function finish(button = "save") {
        await tap(ui(button));
        await wait(`!${editor}?.open`, "return to board");
    }
    return {
        info,
        screenshot,
        finish,
        async defer(text) {
            await wait(`${card}?.draggable`, "completed card");
            assert.equal((await info()).state, "review");
            assert(!(await evaluate(`!!${action("adjust")}`)));
            await drag(title, `${board}.querySelector("#column-deferred .column-heading")`);
            await wait(`${editor}.open && ${board}.activeElement===${reason}`, "deferred drop");
            await put(reason, text);
            await finish();
            await wait(`${sticky} && !${sticky}.disabled`, "stored sticky");
            await screenshot("deferred");
        },
        async lift(tone) {
            await tap(sticky);
            await wait(
                `${editor}?.classList.contains("sticky-dialog") && ${board}.activeElement===${reason}`,
                "focus sticky",
            );
            assert.equal(
                await evaluate(`${editor}.querySelector(".sticky-sheet").dataset.tone`),
                tone,
            );
            await delay(300);
        },
        change: (text) => put(reason, text),
        async annotate(text) {
            await move(title);
            await tap(note);
            await wait(`${editor}.open && ${board}.activeElement===${ui("note")}`, "note focus");
            assert(!(await evaluate(`!!${reason}`)));
            await put(ui("note"), text);
            await finish();
        },
    };
}

export async function verifySticky(client, options) {
    const { id, refresh, readThread } = options;
    assert.equal(process.env.CODEX_HOME, "/home/tester/codex");
    const view = controls(client, options);
    await view.defer("等新版客户端发布后再测");
    const initial = await view.info();
    const before = await revisions(id);
    const { tone } = initial;
    assert.match(tone, /^[0-5]$/);
    const updated = { ...initial, sticky: "等深色模式复查通过" };
    await view.lift(tone);
    await view.screenshot("paper");
    await view.change(updated.sticky);
    await view.finish();
    await refresh(client);
    assert.deepEqual(await view.info(), updated);
    const noted = { ...updated, note: "只改普通备注" };
    await view.annotate(noted.note);
    await refresh(client);
    assert.deepEqual(await view.info(), noted);
    const saved = await revisions(id);
    assert.equal(saved.length, before.length + 2);
    await view.lift(tone);
    await view.change("放弃这次修改");
    await view.finish("cancel");
    await view.lift(tone);
    await view.finish();
    assert.deepEqual(await view.info(), noted);
    assert.deepEqual(await revisions(id), saved);
    for (const text of ["", "下周再跟进"]) {
        await view.lift(tone);
        await view.change(text || " ");
        await view.finish();
        await refresh(client);
        assert.deepEqual(await view.info(), { ...noted, sticky: text || "＋ 补写搁置原因" });
        await view.screenshot(text ? "replaced" : "empty");
    }
    const after = await revisions(id);
    assert.equal(after.length, before.length + 4);
    for (const row of after.slice(before.length)) {
        assert.deepEqual(row.decision, before.at(-1).decision);
        assert.equal(row.selectedAt, before.at(-1).selectedAt);
        assert.deepEqual(row.execution, before.at(-1).execution);
    }
    assert.equal((await readThread()).turns.length, 1);
    record("sticky", { initial, final: await view.info(), writes: after.length - before.length });
}
