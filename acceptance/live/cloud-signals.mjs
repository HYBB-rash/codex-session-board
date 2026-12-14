import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { heldQuestion } from "../../docs/research/chat-work-terminal-20261214/cases.mjs";
import { boardReader, reset, start, supplyTime } from "./cloud-completion.mjs";
import { close } from "./cloud-scenarios.mjs";

const binding = "__cloudBlockerRead";
function pulse({ mode, widget }) {
    const { get, scope, row, messages } = window.lab;
    const tree = get("Jv");
    const id = get("Od");
    const mapping = structuredClone(tree);
    const selected = mapping[id].message;
    const data = selected.metadata;
    if (mode === "handoff" || mode === "together") data.trigger_async_ux = true;
    if (mode === "question" || mode === "together") Object.assign(data, widget);
    if (mode === "async")
        data.codex_request_user_input_async = { item_id: "item", questions: [{ title: "Which?" }] };
    if (mode === "mcp" || mode === "approval") {
        selected.author = { role: "tool", name: "api_tool.call_tool" };
        const body =
            mode === "mcp"
                ? { codex_mcp_elicitation: { status: "pending" } }
                : { actions: [{ type: "allow" }] };
        data.jit_plugin_data = { from_server: { type: "confirm_action", body } };
    }
    const active = () => ({
        id: get("Od"),
        request: get("LT"),
        active: get("H"),
        metadata: Object.keys(get("Jv")[id].message.metadata),
    });
    scope.set(messages.wb, row.threadId, mapping);
    const during = active();
    scope.set(messages.wb, row.threadId, structuredClone(tree));
    return { during, after: active() };
}

async function observePulse(app, trace, observer) {
    const reads = [];
    const stop = app.onEvent((method, params) => {
        if (method === "Runtime.bindingCalled" && params.name === binding)
            reads.push(observer.blocker(params.payload));
    });
    try {
        await app.call(
            ({ watch, binding }) => {
                window.addEventListener(
                    `${watch}:blocker`,
                    (event) => window[binding](event.detail),
                    { once: true },
                );
            },
            { watch: observer.watch, binding },
        );
        const { mode, id, first, output } = trace;
        trace.pulse = await app.call(pulse, { mode, widget: heldQuestion });
        for (const phase of Object.values(trace.pulse)) {
            assert.equal(phase.id, output.id);
            assert.equal(phase.request, first.request);
            assert.equal(phase.active, true);
        }
        const { during, after } = trace.pulse;
        assert.ok(during.metadata.length > after.metadata.length);
        assert.deepEqual(after.metadata, ["parent_id"]);
        await Promise.all(reads);
        trace.notifications = reads.length;
        const saved = await observer.saved(id);
        trace.persisted = {
            handoff: saved.cloudHandoffTurn,
            requests: saved.cloudRequests?.length,
            state: saved.execution?.state,
            terminal: saved.execution?.terminal,
        };
        assert.equal(reads.length, 1, JSON.stringify(trace));
        assert.equal(
            trace.persisted.handoff,
            mode === "handoff" || mode === "together" ? first.input : undefined,
        );
        assert.equal(trace.persisted.state, mode === "handoff" ? "in_progress" : "blocked");
        assert.equal(trace.persisted.requests, mode === "handoff" ? undefined : 1);
        assert.equal(trace.persisted.terminal, false);
    } finally {
        stop();
    }
}

async function sample(app, owner, origin, mode, { update, answer, blocked }) {
    const id = await app.call(reset, origin);
    const ledger = mkdtempSync(join(process.env.HOME, "signal-"));
    let observer;
    const read = boardReader(app, owner, {
        ledger,
        onWatch(value) {
            observer = value;
        },
    });
    await read(id, false);
    const first = await app.call(start, { mode, round: 0 });
    assert(first.accepted && first.bound);
    assert.equal((await read(id, false)).execution, "in_progress");
    const output = await app.call(update, { mode: "partial" });
    const trace = { local: "signals", origin, mode, id, first, output };
    await observePulse(app, trace, observer);
    if (mode === "together") {
        await app.call(answer, true);
        trace.resumed = await read(id);
        assert.equal(trace.resumed.execution, "in_progress", JSON.stringify(trace));
        assert.equal(trace.resumed.handoff, first.input);
        assert.equal(trace.resumed.dispatch, false);
        assert.doesNotMatch(trace.resumed.caption, /等待你/);
        await app.call(() => {
            const { event, get, message } = window.lab;
            const final = message("assistant", get("Od"), true);
            final.update_time = Date.now() / 1000;
            event({ type: "message", message: final });
            event({ type: "complete" });
        });
    } else await app.call(update, { mode: "dated" });
    await app.call(close);
    const reopened = boardReader(app, owner, { ledger });
    await reopened(id, false);
    await app.call(supplyTime, true);
    trace.final = await reopened(id);
    console.log(JSON.stringify(trace));
    assert.equal(trace.final.dispatch, false);
    assert.equal(trace.final.archive, false);
    if (mode === "handoff" || mode === "together") {
        assert.equal(trace.final.handoff, first.input);
        assert.equal(trace.final.state, "in_progress");
        assert.doesNotMatch(trace.final.caption, /等待你/);
    } else blocked(trace.final);
}

export async function probeSignals(app, owner, checks) {
    await app.send("Runtime.enable");
    await app.send("Runtime.addBinding", { name: binding });
    for (const origin of [null, "tpp"])
        for (const mode of ["handoff", "question", "async", "approval", "mcp", "together"])
            await sample(app, owner, origin, mode, checks);
}
