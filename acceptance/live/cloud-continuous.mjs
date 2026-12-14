import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "esbuild";
import { boardReader, prepare, reset, start } from "./cloud-completion.mjs";
import { connect, model, seedIdentity, targets, until } from "./composer/native-composer-cdp.mjs";

async function install(app) {
    const bundle = await build({
        entryPoints: ["acceptance/live/cloud-candidate.mjs"],
        bundle: true,
        write: false,
        platform: "browser",
        format: "iife",
        globalName: "Candidate",
    });
    await app.evaluate(
        `(async()=>{${bundle.outputFiles[0].text}\nwindow.continuous = await Candidate.observe()})()`,
    );
}

function finish(mode) {
    const { get, message, event, stream } = window.lab;
    const reply = message("assistant", get("Od"), true);
    if (mode === "work") {
        delete reply.metadata.is_complete;
        delete reply.metadata.finish_details;
    }
    if (mode === "missing") delete reply.update_time;
    if (mode === "partial") reply.metadata.is_complete = false;
    event({ type: "message", message: reply });
    event({ type: "complete" });
    const closed = performance.now();
    stream.options.onComplete({ requestId: stream.requestId, reason: "done" });
    return { closed, reply: reply.id };
}

async function run(app, read, origin, mode) {
    const id = await app.call(reset, origin);
    await read(id);
    const first = await app.call(start, { mode, round: 0 });
    assert(first.bound && first.accepted);
    const running = await read(id);
    const end = await app.call(finish, mode);
    const early = await read(id);
    await sleep(1150);
    const after = await read(id);
    const trace = await app.call((id) => window.continuous.read().filter((e) => e.id === id), id);
    const final = trace.at(-1);
    assert.equal(final?.turn, first.input);
    assert.equal(final?.request, first.request);
    assert.equal(final?.execution, mode === "partial" ? null : "review");
    for (const verified of trace.filter((e) => e.execution === "review")) {
        assert.equal(verified.reply, end.reply);
        assert.equal(verified.time, null);
        assert(verified.at >= end.closed);
    }
    assert.equal(after.execution, mode === "normal" ? "review" : undefined);
    assert(!after.dispatch && !early.dispatch);
    console.log(
        JSON.stringify({
            local: "continuous",
            origin,
            mode,
            first,
            end,
            running,
            early,
            after,
            trace,
        }),
    );
}

const app = connect(await until(async () => (await targets())[0], "renderer"));
try {
    const owner = await seedIdentity(app);
    await app.call(prepare, owner);
    await install(app);
    const read = boardReader(app, owner);
    for (const origin of [null, "tpp"])
        for (const mode of ["normal", "work", "missing", "partial"])
            await run(app, read, origin, mode);
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
