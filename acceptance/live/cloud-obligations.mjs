import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { cloudArchiveUndone } from "../../dist/extensions/desktop/cloud-archive.js";
import { cloudArchiveSelection } from "../../dist/extensions/desktop/cloud-mutation.js";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { heldQuestion } from "../../docs/research/chat-work-terminal-20261214/cases.mjs";
import { archiveRecovery } from "./cloud-archive-recovery.mjs";
import { boardReader, prepare, reset, start, supplyTime } from "./cloud-completion.mjs";
import { close } from "./cloud-scenarios.mjs";
import { probeSignals } from "./cloud-signals.mjs";
import { connect, model, seedIdentity, targets, until } from "./composer/native-composer-cdp.mjs";

function update({ mode, widget }) {
    const { lab } = window;
    const { get, message, event, input } = lab;
    const final = mode === "dated" || mode === "untimed";
    const output = message("assistant", input.id, final);
    if (get("Od") !== input.id) output.id = get("Od");
    if (mode === "dated") output.update_time = Date.now() / 1000;
    if (mode === "transfer") output.metadata.trigger_async_ux = true;
    if (mode === "ask") Object.assign(output.metadata, widget);
    if (mode === "clear") {
        const mapping = structuredClone(get("Jv"));
        mapping[output.id].message = output;
        lab.scope.set(lab.messages.wb, lab.row.threadId, mapping);
    } else event({ type: "message", message: output });
    if (final) event({ type: "complete" });
    const selected = get("Jv")[get("Od")].message;
    return {
        id: selected.id,
        dated: typeof selected.update_time === "number",
        completed: selected.status === "finished_successfully" && selected.end_turn === true,
        handoff: !!selected.metadata?.trigger_async_ux,
        question: !!selected.metadata?.codex_request_user_input,
        active: get("H"),
        request: get("LT"),
        attempt: lab.scope.get(lab.attempt, lab.row.threadId),
    };
}
function revise(widget) {
    const { get, scope, row, messages } = window.lab;
    const mapping = structuredClone(get("Jv"));
    const selected = mapping[get("Od")].message;
    if (widget) Object.assign(selected.metadata, widget);
    else {
        delete selected.metadata.codex_request_user_input;
        delete selected.metadata.content_references;
    }
    scope.set(messages.wb, row.threadId, mapping);
    return selected.id;
}
function answer(resuming = false) {
    const { get, message, event } = window.lab;
    const reply = message("user", get("Od"), null);
    reply.metadata.is_visually_hidden_from_conversation = true;
    reply.metadata.codex_request_user_input_response = { request_id: "q" };
    event({ type: "message", message: reply });
    if (resuming) return reply.id;
    const next = message("assistant", reply.id, true);
    next.update_time = Date.now() / 1000;
    event({ type: "message", message: next });
    event({ type: "complete" });
    return next.id;
}
function blocked(sample) {
    assert.equal(sample.state, "blocked");
    assert.equal(sample.execution, "blocked");
    assert.equal(sample.terminal, false);
    assert.equal(sample.archive, true);
    assert.equal(sample.dispatch, true);
    assert.equal(sample.requests, 1);
}
async function correction(app, read, send, trace) {
    const { id, mode } = trace;
    trace.output = await send(mode === "late" ? "dated" : "untimed");
    await app.call(close);
    trace.prior = await read(id, false);
    if (mode === "late") assert.equal(trace.prior.archive, true);
    else assert.match(trace.prior.caption, /正在核对/);
    await sleep(1100);
    await app.call((watch) => {
        window.changed = new Promise((resolve) => {
            window.addEventListener(watch, () => resolve(true), { once: true });
            setTimeout(() => resolve(false), 1600);
        });
    }, trace.watch);
    assert.equal(await app.call(revise, heldQuestion), trace.output.id);
    trace.notification = await app.evaluate("window.changed");
    assert.equal(trace.notification, true);
    trace.corrected = await read(id);
    blocked(trace.corrected);
    assert.equal(await app.call(revise, null), trace.output.id);
    await app.call(supplyTime, false);
    return read(id);
}

async function inFlight(app, read, send, trace) {
    const { id, mode, first } = trace;
    const handoff = mode === "restart" || mode === "afterClose";
    const wait = !handoff && mode !== "control";
    trace.pending = await send(handoff ? "transfer" : wait ? "ask" : "partial");
    assert.equal(trace.pending.active, true);
    assert.equal(trace.pending.request, first.request);
    assert(trace.pending.attempt);
    assert.equal(trace.pending.handoff, handoff);
    assert.equal(trace.pending.question, wait);
    if (wait) blocked(await read(id));
    trace.cleared = await send("clear");
    assert.equal(trace.cleared.id, trace.pending.id);
    assert.equal(trace.cleared.attempt, trace.pending.attempt);
    assert(!trace.cleared.handoff && !trace.cleared.question && trace.cleared.active);
    trace.during = await read(id);
    if (wait) blocked(trace.during);
    if (handoff) assert.equal(trace.during.handoff, first.input);
    assert.equal(trace.during.archive, true);
    assert.equal(trace.during.dispatch, true);
}

async function complete(app, read, rebuild, send, trace) {
    const { id, mode, first } = trace;
    const restart = ["restart", "control", "reopenWait"].includes(mode);
    if (restart) {
        read = rebuild();
        trace.reopened = await read(id);
        assert.equal(trace.reopened.handoff, trace.during.handoff);
        assert.equal(trace.reopened.requests, trace.during.requests);
    }
    if (mode === "resume") trace.next = await app.call(answer);
    else {
        trace.output = await send("dated");
        const { id, completed, dated, handoff, question, attempt } = trace.output;
        assert.equal(id, trace.pending.id);
        assert.equal(attempt, trace.pending.attempt);
        assert(completed && dated && !handoff && !question, JSON.stringify(trace.output));
    }
    await app.call(close);
    if (mode === "afterClose") {
        assert.equal((await read(id)).handoff, first.input);
        read = rebuild();
        await read(id, false);
    }
    if (restart || mode === "afterClose") await app.call(supplyTime, true);
    return read(id);
}

function grade({ mode, final, first, next, output }) {
    const expected = mode === "resume" || mode === "control";
    assert.equal(final.turn, first.input);
    assert.equal(final.dispatch, true);
    assert.equal(final.archive, true);
    if (expected) {
        assert.equal(final.execution, "review");
        assert(final.terminal && final.key.includes(next ?? output.id));
    } else if (mode === "restart" || mode === "afterClose") {
        assert.equal(final.state, "in_progress");
        assert.equal(final.execution, undefined);
        assert.equal(final.handoff, first.input);
        assert.equal(final.terminal, false);
    } else blocked(final);
}

async function sample(app, owner, origin, mode) {
    const id = await app.call(reset, origin);
    const ledger = mkdtempSync(join(process.env.HOME, "obligations-"));
    const watch = crypto.randomUUID();
    const rebuild = () => boardReader(app, owner, { ledger });
    const read = boardReader(app, owner, { ledger, watch });
    await read(id, false);
    const first = await app.call(start, { mode, round: 0 });
    assert(first.bound && first.accepted);
    const active = await read(id, false);
    assert.equal(active.execution, "in_progress");
    const send = (action) => app.call(update, { mode: action, widget: heldQuestion });
    const trace = { local: "obligations", mode, origin, id, first, active, watch };
    if (mode.startsWith("late")) trace.final = await correction(app, read, send, trace);
    else {
        await inFlight(app, read, send, trace);
        trace.final = await complete(app, read, rebuild, send, trace);
    }
    console.log(JSON.stringify(trace));
    grade(trace);
}
async function probeRename(app, owner, origin) {
    const id = await app.call(reset, origin);
    const boardRoute = crypto.randomUUID();
    const generation = crypto.randomUUID();
    const target = { kind: "cloud", ...owner, id, expectedOrigin: origin };
    const read = () => app.evaluate(desktopWorldSource({ ...target, action: "read" }));
    const { title: previousTitle } = await read();
    const title = "Revised fixture";
    await app.call(
        ({ boardRoute, generation }) => {
            const { lab } = window;
            const panel = document.createElement("div");
            panel.setAttribute("data-codex-enhancer-cloud-generation", generation);
            panel.setAttribute("data-codex-enhancer-cloud-page", boardRoute);
            document.body.append(panel);
            const api = lab.load("Kwur").Request;
            lab.writes = [];
            Object.defineProperty(api, "safePost", {
                configurable: true,
                value: async (path, input) => {
                    lab.writes.push({
                        path,
                        id: input.parameters.path.conversation_id,
                        body: input.requestBody,
                        owner: input.expectedIdentity,
                    });
                    lab.row.displayTitle = input.requestBody.title;
                    lab.revision++;
                    return { success: true };
                },
            });
            lab.removeRenameFixture = () => {
                panel.remove();
                delete api.safePost;
            };
        },
        { boardRoute, generation },
    );
    try {
        const rename = (previousTitle) =>
            app.evaluate(
                desktopWorldSource({
                    ...target,
                    action: "change",
                    boardRoute,
                    generation,
                    change: { kind: "rename", previousTitle, title },
                }),
            );
        assert.equal((await rename("stale")).status, "rejected");
        assert.deepEqual(await app.evaluate("window.lab.writes"), []);
        const result = await rename(previousTitle);
        assert.equal(result.status, "confirmed", JSON.stringify(result));
        assert.equal((await read()).title, title);
        assert.deepEqual(await app.evaluate("window.lab.writes"), [
            {
                path: "/conversation/id/{conversation_id}/rename",
                id,
                body: { title },
                owner,
            },
        ]);
        console.log(
            JSON.stringify({ local: "native-rename", origin, readBack: true, staleRejected: true }),
        );
    } finally {
        await app.evaluate("window.lab.removeRenameFixture()");
    }
}

async function archiveInput(app, mode) {
    if (["summary", "lost", "sync", "failed", "restore"].includes(mode)) return;
    const first = await app.call(start, { mode, round: 0 });
    assert(first.bound && first.accepted);
    const pending =
        mode === "running" ? undefined : await app.call(update, { mode, widget: heldQuestion });
    if (mode === "ask") assert(pending.question);
    if (mode === "transfer") assert(pending.handoff);
    assert(await app.evaluate('!!window.lab.get("LT")'));
    return pending;
}

async function checkSeparateRecovery(app, recovery, mode, origin) {
    await recovery.verify();
    const writes = await app.evaluate("window.lab.writes");
    const expected = [{ is_archived: true }];
    if (mode === "restore") expected.push({ is_archived: false });
    assert.deepEqual(writes, expected);
    console.log(
        JSON.stringify({
            local: "native-archive",
            origin,
            mode,
            writes,
            droppedReply: true,
            pendingAfterReopen: 0,
            verifiedEdit: true,
        }),
    );
}

async function probeNativeArchive(app, owner, origin, mode) {
    const id = await app.call(reset, origin);
    const pending = await archiveInput(app, mode);
    const boardRoute = crypto.randomUUID();
    const recovery = ["lost", "sync", "failed", "restore"].includes(mode)
        ? archiveRecovery(app, owner, id, mode)
        : undefined;
    const generation = recovery?.generation ?? crypto.randomUUID();
    const target = { kind: "cloud", ...owner, id, expectedOrigin: origin };
    const read = () => app.evaluate(desktopWorldSource({ ...target, action: "read" }));
    const row = await read();
    await app.call(
        ({ id, boardRoute, generation, undo, mode }) => {
            const { lab } = window;
            const panel = document.createElement("div");
            panel.setAttribute("data-codex-enhancer-cloud-generation", generation);
            panel.setAttribute("data-codex-enhancer-cloud-page", boardRoute);
            document.body.append(panel);
            const api = lab.load("Kwur").Request;
            lab.writes = [];
            lab.archived = false;
            lab.undo = null;
            const observed = (event) => {
                lab.undo = event.detail;
            };
            window.addEventListener(undo, observed);
            Object.defineProperty(api, "safePatch", {
                configurable: true,
                value: async (path, input) => {
                    if (
                        path !== "/conversation/{conversation_id}" ||
                        input.parameters.path.conversation_id !== id
                    )
                        throw Error("unexpected target");
                    lab.writes.push(input.requestBody);
                    if (mode === "failed")
                        throw Object.assign(Error("mock denial"), { status: 403 });
                    lab.archived = input.requestBody.is_archived;
                    lab.revision++;
                    return { success: true };
                },
            });
            lab.removeArchiveFixture = () => {
                window.removeEventListener(undo, observed);
                panel.remove();
                delete api.safePatch;
                delete api.safeGet;
            };
        },
        { id, boardRoute, generation, undo: cloudArchiveUndone, mode },
    );
    try {
        const change = {
            kind: "archive",
            archived: true,
            updatedAt: row.updatedAt ?? 0,
            turn: cloudArchiveSelection(row, 0),
        };
        const archiveReceipt = crypto.randomUUID();
        if (recovery) await recovery.submit(boardRoute);
        else {
            const result = await app.evaluate(
                desktopWorldSource({
                    ...target,
                    action: "change",
                    boardRoute,
                    generation,
                    change,
                    archiveReceipt,
                }),
            );
            assert.equal(result.status, "confirmed", JSON.stringify(result));
        }
        if (mode === "restore" || mode === "failed")
            return await checkSeparateRecovery(app, recovery, mode, origin);
        assert.deepEqual(await app.evaluate("window.lab.writes"), [{ is_archived: true }]);
        await until(
            () =>
                app.evaluate(`(() => {
            const buttons = [...document.querySelectorAll("button")].filter(b => /^(Undo|撤销)$/.test(b.textContent));
            if (buttons.length !== 1) return false;
            buttons[0].click();
            return true;
        })()`),
            "native undo button",
        );
        const undo = await until(() => app.evaluate("window.lab.undo"), "native undo receipt");
        assert.deepEqual(undo, { id, generation });
        const verify = (archiveVisit) =>
            app.evaluate(desktopWorldSource({ ...target, action: "read", archiveVisit }));
        assert.equal((await verify(crypto.randomUUID())).undoReceipt, undefined);
        const active = await verify(generation);
        assert.equal(active.archived, false);
        if (recovery) await recovery.verify(undo);
        else assert.equal(active.undoReceipt, archiveReceipt);
        assert.deepEqual(await app.evaluate("window.lab.writes"), [
            { is_archived: true },
            { is_archived: false },
        ]);
        console.log(
            JSON.stringify({
                local: "native-archive",
                undo: true,
                undoReceiptVerified: true,
                origin,
                mode,
                dispatch: 1,
                confirmed: true,
                ...(recovery && { droppedReply: true, pendingAfterReopen: 0, verifiedEdit: true }),
                waiting: pending?.question,
                active: !["summary", "lost", "sync", "failed", "restore"].includes(mode),
                handoff: pending?.handoff,
            }),
        );
    } finally {
        await app.evaluate("window.lab.removeArchiveFixture()");
    }
}
const app = connect(await until(async () => (await targets())[0], "renderer"));
try {
    const owner = await seedIdentity(app);
    await app.call(prepare, owner);
    for (const origin of [null, "tpp"]) await probeRename(app, owner, origin);
    for (const origin of [null, "tpp"])
        for (const mode of [
            "control",
            "restart",
            "afterClose",
            "wait",
            "reopenWait",
            "late",
            "lateChecking",
            "resume",
        ])
            await sample(app, owner, origin, mode);
    await probeSignals(app, owner, { update, answer, blocked });
    for (const origin of ["tpp", null])
        for (const mode of ["summary", "running", "ask", "transfer", "lost", "sync"])
            await probeNativeArchive(app, owner, origin, mode);
    for (const origin of ["tpp", null])
        for (const mode of ["failed", "restore"])
            await probeNativeArchive(app, owner, origin, mode);
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
