import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { windowArchive } from "../../dist/runtime/window-archive.js";
import { windowRpcSource } from "../../dist/runtime/window-rpc.js";
import { cloudFixture } from "./cloud-fixture.mjs";
import { navigate } from "./cloud-scenarios.mjs";
import {
    connect,
    holdModelResponse,
    model,
    seedIdentity,
    seedWindowPlatform,
    targets,
    until,
} from "./composer/native-composer-cdp.mjs";

const app = connect(await until(async () => (await targets())[0], "renderer"));
const call = (request) =>
    app.evaluate(windowRpcSource(request, undefined, undefined, windowArchive));
const editor =
    '[...document.querySelectorAll(".ProseMirror[contenteditable=true]")].findLast(x => x.checkVisibility())';
async function enterDraft(threadId) {
    const path = `/local/${threadId}?hostId=local`;
    const text = `keep-${crypto.randomUUID()}`;
    const matching = () => app.evaluate(`${editor}?.textContent===${JSON.stringify(text)}`);
    assert.equal(await app.call(navigate, path), `/local/${threadId}`);
    await until(() => app.evaluate(`!!${editor}`), "native thread editor");
    await sleep(900);
    await app.evaluate(`${editor}.focus()`);
    await app.send("Input.insertText", { text });
    await until(matching, "new native draft");
    await sleep(850);
    return {
        async left() {
            await until(
                async () => (await app.call(navigate)) === "/",
                "native navigation after archive",
            );
            assert.equal(await matching(), false);
        },
        async reopen() {
            assert.equal(await app.call(navigate, path), `/local/${threadId}`);
            await until(matching, "native draft after undo");
        },
    };
}

async function automation(load, { threadId, create }) {
    const api = load("GaA7").appServices.localAutomations;
    if (create) {
        const { item } = await api.create({
            kind: "heartbeat",
            name: "Isolated archive sample",
            prompt: "Isolated archive test",
            targetThreadId: threadId,
            rrule: "FREQ=WEEKLY;BYDAY=SU;BYHOUR=1;BYMINUTE=19",
            status: create,
        });
        if (item.targetThreadId !== threadId || item.status !== create)
            throw Error("wrong test schedule");
        return { id: item.id, counted: load.countedSchedules };
    }
    return (await api.list()).items
        .filter((task) => task.targetThreadId === threadId)
        .map((task) => [task.id, task.status]);
}

async function undo() {
    await until(
        () =>
            app.call(() => {
                const buttons = [...document.querySelectorAll("button")].filter((b) =>
                    /^(Undo|撤销)$/.test(b.textContent),
                );
                if (buttons.length !== 1) return false;
                buttons[0].click();
                return true;
            }),
        "native Codex undo button",
    );
}

async function choice(cancel, count) {
    const button = "[data-archive-confirm-button]";
    await until(
        () => app.evaluate(`!!document.querySelector('${button}')`),
        "native archive confirmation",
    );
    if (count === 1)
        assert(await app.evaluate(`document.body.innerText.includes('Isolated archive sample')`));
    if (count === 2)
        assert(await app.evaluate(`document.body.innerText.includes('2 scheduled tasks')`));
    await app.evaluate(
        `document.querySelector('${button}')${cancel ? ".form.querySelector('button[type=button]')" : ""}.click()`,
    );
}

async function exercise(owner, host, { active, scheduled, paused = false }) {
    const rpc = (method, params) => call({ ...host, method, params, timeoutMs: 10000 });
    const {
        thread: { id: threadId },
    } = await rpc("thread/start", { cwd: process.env.HOME });
    const prompt = `archive-test-${crypto.randomUUID()}`;
    if (active) holdModelResponse(prompt);
    await rpc("turn/start", { threadId, input: [{ type: "text", text: prompt }] });
    const status = async () =>
        (await rpc("thread/read", { threadId, includeTurns: true })).thread.turns.at(-1)?.status;
    const initial = active ? "inProgress" : "completed";
    await until(async () => (await status()) === initial, "dedicated turn");
    const listed = async (archived) =>
        (await rpc("thread/list", { archived, limit: 100 })).data.some((t) => t.id === threadId);
    assert(await listed(false));
    const action = (options) => call({ ...owner, ...host, kind: "archive", threadId, ...options });
    const schedule = (create) =>
        app.evaluate(cloudFixture(automation, JSON.stringify({ threadId, create })));
    const scheduleStatus = paused ? "PAUSED" : "ACTIVE";
    const task = scheduled ? await schedule(scheduleStatus) : null;
    const expected = task ? [[task.id, scheduleStatus]] : [];
    const tasks = () => schedule();
    const direct = !active && !scheduled;
    const draft = direct ? await enterDraft(threadId) : null;
    async function confirm(cancel) {
        const response = action({ action: "prepare", active, interactive: true });
        if (!direct) await choice(cancel, expected.length);
        return response;
    }
    if (!direct) {
        const preflight = await action({ action: "prepare", active, interactive: false });
        assert.equal(preflight.status, "rejected");
        assert.match(preflight.message, /需要确认/);
        assert.equal((await confirm(true)).message, "已取消归档");
        assert(await listed(false));
        assert.equal(await status(), initial);
        if (scheduled) assert.deepEqual(await tasks(), expected);
    }
    async function approve() {
        const approved = await confirm(false);
        assert.equal(approved.status, "approved", JSON.stringify(approved));
        assert.equal(approved.impact.running, active);
        assert.deepEqual(
            approved.impact.tasks.map(({ id, status }) => [id, status]).sort(),
            expected,
        );
        return approved.impact;
    }
    const submit = (approved) => action({ action: "archive", approved, active, sideChat: false });
    async function currentApproval() {
        const approval = await approve();
        if (!paused || !task?.counted) return approval;
        const second = await schedule("ACTIVE");
        expected.push([second.id, "ACTIVE"]);
        expected.sort();
        const stale = await submit(approval);
        assert.equal(stale.status, "rejected");
        assert.match(stale.message, /重新确认/);
        assert(await listed(false));
        assert.deepEqual((await tasks()).sort(), expected);
        return approve();
    }
    const approval = await currentApproval();
    const result = await submit(approval);
    assert.equal(result.status, "done", JSON.stringify(result));
    await until(() => listed(true), "native archive directory");
    if (scheduled) await until(async () => !(await tasks()).length, "removed test heartbeat");
    await draft?.left();
    if (direct) {
        assert.ok(result.undoToken);
        await undo();
        const receipt = await action({ action: "read-undo", undoToken: result.undoToken });
        assert.equal(receipt.status, "undone");
    } else assert.equal((await action({ action: "restore" })).status, "done");
    await until(() => listed(false), "native active directory");
    assert.equal(await listed(true), false);
    await draft?.reopen();
    const end = await status();
    assert.equal(end, active ? "interrupted" : "completed");
    console.log(
        JSON.stringify({
            local: "native-codex-archive",
            active,
            scheduled,
            approval,
            staleApprovalRejected: expected.length === 2,
            cancelChecked: !direct,
            noninteractiveRejected: !direct,
            archived: true,
            restored: true,
            undo: direct,
            draftReopened: !!draft,
            status: end,
            ...(scheduled && { tasksAfterRestore: await tasks() }),
        }),
    );
}

try {
    const owner = await seedIdentity(app);
    await seedWindowPlatform(app);
    const host = await until(
        async () => (await call()).find((row) => row.hostId === "local"),
        "local connection",
    );
    for (const scheduled of [false, true])
        for (const active of [false, true]) await exercise(owner, host, { active, scheduled });
    await exercise(owner, host, { active: false, scheduled: true, paused: true });
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
