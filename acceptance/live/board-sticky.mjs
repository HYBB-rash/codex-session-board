import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { record } from "./compatibility/trial.mjs";
import { openDrawer, until } from "./composer/native-composer-cdp.mjs";

async function revisions(id) {
    const home = "/home/tester/codex";
    const ledgers = (await readdir(home)).filter((name) =>
        /^enhancer-tasks-v2-[a-f0-9]{64}$/.test(name),
    );
    assert.equal(ledgers.length, 1);
    const directory = join(home, ledgers[0]);
    const entries = (await readdir(directory)).filter(
        (name) => name.startsWith(`${id}.`) && name.endsWith(".json"),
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
        const visible = `(${element})?.checkVisibility({opacityProperty:true,visibilityProperty:true})`;
        await until(() => evaluate(`!!${visible} && !(${element}).disabled`), element);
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

function controls(client, { board, ui, id, refresh }) {
    const { send, evaluate } = client;
    const { tap, move, drag } = pointer(client);
    const card = `${board}?.querySelector('.card[data-id="${id}"]')`;
    const action = (name) => `${card}?.querySelector('[data-action="${name}"]')`;
    const title = `${card}?.querySelector(".card-title")`;
    const sticky = action("edit-defer-reason");
    const note = action("edit-note");
    const addNote = `${card}?.querySelector('.dropdown-panel:popover-open [data-command="edit-note"]')`;
    const editor = ui("editor");
    const reason = ui("defer-reason");
    const wait = (condition, label) => until(() => evaluate(`Boolean(${condition})`), label);
    const info = () =>
        evaluate(`({
        state:${card}?.closest(".column")?.dataset.state,
        sticky:${sticky}?.textContent,tone:${sticky}?.closest(".sticky-paper")?.dataset.tone,
        note:${note}?.textContent ?? null,dialog:${editor}?.open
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
        refresh: () => refresh(client),
        revisions: () => revisions(id),
        screenshot,
        finish,
        async defer() {
            await wait(`${card}?.draggable`, "completed card");
            assert.equal((await info()).state, "review");
            assert(!(await evaluate(`!!${action("adjust")}`)));
            await drag(title, `${board}.querySelector("#column-deferred .column-heading")`);
            await wait(`${editor}?.open || (${sticky} && !${sticky}.disabled)`, "deferred drop");
            assert.equal((await info()).dialog, false, "dropping a card must not open an editor");
            await screenshot("deferred");
        },
        async blank() {
            const card = await info();
            assert.equal(card.state, "deferred");
            assert.ok(
                await evaluate(`${sticky}.title && ${sticky}.ariaLabel.includes(${sticky}.title)`),
            );
            assert.equal(await evaluate(`${sticky}.classList.contains("sticky-empty")`), true);
            assert.ok(card.sticky.trim());
            assert.equal(
                await evaluate(`${sticky}.matches(".card > .sticky-strip:first-child .sticky-note") &&
                ${sticky}.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})`),
                true,
            );
            return card;
        },
        async lift(tone) {
            await move(title);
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
            return evaluate(`({ value:${reason}.value, placeholder:${reason}.placeholder })`);
        },
        change: (text) => put(reason, text),
        async annotate(text) {
            await move(title);
            assert.equal(await evaluate(`!!${note}`), false);
            await tap(action("card-more"));
            await tap(addNote);
            await wait(`${editor}.open && ${board}.activeElement===${ui("note")}`, "note focus");
            assert(!(await evaluate(`!!${reason}`)));
            await put(ui("note"), text);
            await finish();
        },
    };
}

async function liftBlank(view, tone) {
    const { value, placeholder } = await view.lift(tone);
    assert.equal(value, "");
    assert.ok(placeholder.trim());
    assert.notEqual(placeholder, "＋ 补写搁置原因");
    return placeholder;
}

async function verifyDrop(view) {
    await view.defer();
    const initial = await view.blank();
    const before = await view.revisions();
    assert.equal(before.at(-1).decision, "defer");
    assert.equal(before.at(-1).deferred, undefined);
    assert.equal(before.at(-1).note, "");
    const { tone } = initial;
    assert.match(tone, /^[0-5]$/);
    const hint = await liftBlank(view, tone);
    assert.equal(hint, initial.sticky);
    await view.screenshot("placeholder");
    await view.finish();
    assert.deepEqual(await view.revisions(), before);
    await view.refresh();
    assert.deepEqual(await view.blank(), initial);
    assert.equal(await liftBlank(view, tone), hint);
    const first = "等新版客户端发布后再测";
    await view.change(first);
    await view.finish();
    await view.refresh();
    assert.deepEqual(await view.info(), { ...initial, sticky: first });
    return { initial, before, hint };
}

async function verifyEdit(view, { initial, before }) {
    const { tone } = initial;
    const updated = { ...initial, sticky: "等深色模式复查通过" };
    await view.lift(tone);
    await view.screenshot("paper");
    await view.change(updated.sticky);
    await view.finish();
    await view.refresh();
    assert.deepEqual(await view.info(), updated);
    const noted = { ...updated, note: "只改普通备注" };
    await view.annotate(noted.note);
    await view.refresh();
    assert.deepEqual(await view.info(), noted);
    const saved = await view.revisions();
    assert.equal(saved.length, before.length + 3);
    await view.lift(tone);
    await view.change("放弃这次修改");
    await view.finish("cancel");
    await view.lift(tone);
    await view.finish();
    assert.deepEqual(await view.info(), noted);
    assert.deepEqual(await view.revisions(), saved);
    return noted;
}

async function verifyClear(view, noted, hint) {
    const { tone } = noted;
    await view.lift(tone);
    await view.change(" ");
    await view.finish();
    await view.refresh();
    const empty = await view.blank();
    assert.deepEqual(empty, { ...noted, sticky: hint });
    assert.equal((await view.revisions()).at(-1).deferred, undefined);
    await view.screenshot("empty");
    assert.equal(await liftBlank(view, tone), hint);
    const replacement = "下周再跟进";
    await view.change(replacement);
    await view.finish();
    await view.refresh();
    assert.deepEqual(await view.info(), { ...noted, sticky: replacement });
    await view.screenshot("replaced");
}

async function verifySidebarDrop(client, { id, ui, board }, view, { initial, hint }, version) {
    const sidebar = 'document.querySelector("[data-codex-enhancer-tasks]")?.shadowRoot';
    const group = (state) => `${sidebar}?.querySelector('[data-task-state="${state}"]')`;
    const row = (state) => `${group(state)}?.querySelector('[data-task-id="${id}"]')`;
    const { tap, drag } = pointer(client);
    await tap(ui("board-collapse"));
    await until(
        () => client.evaluate(`!${board} && !!${row("deferred")}?.draggable`),
        "sidebar ready",
    );
    for (const [from, to] of [
        ["deferred", "review"],
        ["review", "deferred"],
    ]) {
        await client.evaluate(`${row(from)}.scrollIntoView({block:"nearest"})`);
        await delay(320);
        await drag(row(from), `${group(to)}.querySelector("summary")`);
        await until(() => client.evaluate(`!!${row(to)}?.draggable`), `sidebar drop into ${to}`);
        assert.equal(await client.evaluate(`!!${sidebar}.querySelector("dialog[open]")`), false);
    }
    await view.screenshot("sidebar");
    await openDrawer(client);
    await view.refresh();
    const next = await view.blank();
    assert.equal(next.dialog, false);
    assert.equal(next.tone, initial.tone);
    assert.equal(next.note, "只改普通备注");
    const nextHint = await liftBlank(view, next.tone);
    assert.equal(nextHint, next.sticky);
    assert.notEqual(nextHint, hint);
    await view.finish("cancel");
    const last = (await view.revisions()).at(-1);
    assert.equal(last.version, version + 2);
    assert.equal(last.note, "只改普通备注");
    assert.equal(last.deferred, undefined);
    assert.equal(last.decision, "defer");
    await view.screenshot("second-drop");
    record("sidebar-drop", { ...next, hint: nextHint });
}

async function verifyMenuPlacement(client, { id, board }, view) {
    const { move, tap } = pointer(client);
    const card = `${board}?.querySelector('.card[data-id="${id}"]')`;
    const before = (await view.revisions()).at(-1);
    let version = before.version;
    for (const [to, label] of [
        ["review", "取消搁置"],
        ["deferred", "移到待处理"],
    ]) {
        const command = `${card}?.querySelector(':popover-open [data-command="move-${to}"]')`;
        await move(`${card}.querySelector(".card-title")`);
        await tap(`${card}.querySelector(".card-more")`);
        await until(() => client.evaluate(`${command}?.textContent === "${label}"`), label);
        await view.screenshot(`menu-${to}`);
        await tap(command);
        await until(
            () =>
                client.evaluate(
                    `${card}?.draggable && ${card}.closest(".column").dataset.state === "${to}"`,
                ),
            `menu move into ${to}`,
        );
        await view.refresh();
        const latest = (await view.revisions()).at(-1);
        assert.equal(latest.version, ++version);
        assert.equal(latest.note, before.note);
        assert.deepEqual(latest.execution, before.execution);
        const current = await view.info();
        assert.equal(current.state, to);
        assert.equal(current.dialog, false);
        record("menu-placement", { label, state: current.state, version });
    }
}

export async function verifySticky(client, options) {
    const { readThread } = options;
    assert.equal(process.env.CODEX_HOME, "/home/tester/codex");
    const view = controls(client, options);
    const drop = await verifyDrop(view);
    const { initial, before } = drop;
    const noted = await verifyEdit(view, drop);
    await verifyClear(view, noted, drop.hint);
    const after = await view.revisions();
    assert.equal(after.length, before.length + 5);
    for (const row of after.slice(before.length)) {
        assert.deepEqual(row.decision, before.at(-1).decision);
        assert.equal(row.selectedAt, before.at(-1).selectedAt);
        assert.deepEqual(row.execution, before.at(-1).execution);
    }
    assert.equal((await readThread()).turns.length, 1);
    record("sticky", {
        initial,
        hint: drop.hint,
        final: await view.info(),
        writes: after.length - before.length,
    });
    await verifySidebarDrop(client, options, view, drop, after.at(-1).version);
    await verifyMenuPlacement(client, options, view);
    assert.equal((await readThread()).turns.length, 1);
}
