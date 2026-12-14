// More controls for the continuous cases. Repeated chunks either share an ID or branch.
function patch({ phase, mode }) {
    const { lab } = window,
        { message, input, get, event, snap, stream } = lab;
    if (phase === "echo") {
        const old = lab.old;
        if (old) old.stream.options.onComplete({ requestId: old.stream.requestId, reason: "done" });
        const state = snap(phase);
        return {
            own: state.own,
            active: state.H,
            old: old
                ? {
                      samePrompt: old.user === input.id,
                      sameAttempt: old.attempt === lab.attempt,
                      sameStream: old.stream.requestId === stream.requestId,
                      previousSelected: get("Od") === old.leaf,
                  }
                : null,
        };
    }
    if (phase === "delta") {
        const previous = lab.partial;
        const p =
            ["sameId", "singleChild"].includes(mode) && previous
                ? { ...previous }
                : message("assistant", input.id, false);
        if (mode === "clearedHandoff") p.metadata.trigger_async_ux = true;
        lab.partial = p;
        event({ type: "message", message: p });
        return snap(phase);
    }
    const same = mode === "sameId",
        a = message("assistant", same ? input.id : get("Od"), true);
    if (same) a.id = lab.partial.id;
    if (mode === "noFlag") delete a.metadata.is_complete;
    if (mode === "noStop") delete a.metadata.finish_details;
    if (mode === "noProperty") delete a.update_time;
    if (mode === "partial") a.metadata.is_complete = false;
    lab.answer = a;
    event({ type: "message", message: a });
    return snap(phase);
}
const app = connect(await until(async () => (await targets())[0], "renderer"));
try {
    const owner = await seedIdentity(app);
    await app.call(prepare, owner);
    await app.evaluate(`(async()=>{if(!lab.load.m.qoBe)await lab.load.e(599675)})()`);
    const read = boardReader(app, owner);
    for (const origin of [null, "tpp"])
        for (const mode of [
            "noStop",
            "noFlag",
            "noProperty",
            "partial",
            "sameId",
            "singleChild",
            "siblings",
            "clearedHandoff",
            "two",
            "retry",
            "regenerate",
        ]) {
            const id = await app.call(reset, origin);
            await read(id);
            await app.evaluate("lab.old=null");
            for (
                let round = 0;
                round < (["two", "retry", "regenerate"].includes(mode) ? 2 : 1);
                round++
            ) {
                await app.call(watch);
                await app.evaluate("lab.partial=null;lab.input=lab.old?.message??null");
                const first = await app.call(start, { mode, round });
                assert(first.bound && first.accepted);
                const step = (phase) => app.call(patch, { mode, phase }),
                    echo = await step("echo");
                const running = await read(id);
                if (["sameId", "singleChild", "siblings"].includes(mode))
                    for (let j = 0; j < 3; j++) {
                        await step("delta");
                        await sleep(740);
                    }
                if (mode === "clearedHandoff") await step("delta");
                await step("final");
                for (const phase of ["main", "marker", "close", "verify"])
                    await app.call(stimulus, { mode, phase });
                const early = await read(id);
                await sleep(1075);
                const late = await read(id);
                const facts = await app.evaluate(
                    `(()=>{const s=lab.snap('reread');lab.old={message:lab.input,user:lab.input.id,attempt:lab.attempt,stream:lab.stream,leaf:lab.answer.id};return {children:lab.get('Jv')[lab.input.id].children.length,bound:s.bind,marked:s.receipt,X:s.X,preview:s.preview,verified:s.verified,selected:s.selected,blocking:s.blocking,handoff:lab.handedOff,trace:lab.events.map(e=>[e.stage,e.ms,e.X,e.H,e.verified])}})()`,
                );
                console.log(
                    JSON.stringify({
                        local: "controlled-edges",
                        source: origin ? "work" : "chat",
                        mode,
                        round,
                        echo,
                        facts,
                        board: [running, early, late].map((r) => [r.execution ?? null, r.dispatch]),
                    }),
                );
            }
        }
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
