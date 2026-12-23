import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "esbuild";
import { boardReader, prepare, reset, start } from "./cloud-completion.mjs";
import { close, grade, navigate, reply, rounds, scenarios, transport } from "./cloud-scenarios.mjs";
import {
    connect,
    model,
    seedIdentity,
    seedWindowPlatform,
    targets,
    until,
} from "./composer/native-composer-cdp.mjs";

function installLossFilter(scope, source) {
    const { atoms } = window.lab;
    const watch = scope.watch.bind(scope);
    const previous = Object.getOwnPropertyDescriptor(scope, "watch");
    let next = 0;
    window.dropped ??= {};
    function subscribe(notify) {
        const key = source + next++;
        let branches = false;
        return watch((reader) => {
            if (branches && window.dropUntilExit?.()) {
                window.dropped[key] = (window.dropped[key] ?? 0) + 1;
                reader.get(atoms.LT, window.lab.row.threadId);
                return;
            }
            notify({
                get(atom, ...args) {
                    if (atom === atoms.mD) branches = true;
                    return reader.get(atom, ...args);
                },
            });
        });
    }
    Object.defineProperty(scope, "watch", { configurable: true, value: subscribe });
    return () => {
        if (previous) Object.defineProperty(scope, "watch", previous);
        else Reflect.deleteProperty(scope, "watch");
    };
}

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

async function run(app, read, origin, mode) {
    const id = await app.call(reset, origin);
    const switchPage = mode.startsWith("switch");
    if (switchPage) assert.equal(await app.call(navigate, `/c/${id}`), `/c/${id}`);
    await read(id);
    for (let round = 0; round < rounds(mode); round++) {
        const offset = await app.evaluate("continuous.read().length");
        const first = await app.call(start, { mode, round });
        assert(first.bound && first.accepted);
        const attempt = await app.call(transport, mode);
        const running = await read(id);
        if (switchPage) assert.equal(await app.call(navigate, "/"), "/");
        const { answer } = await reply(app, read, id, mode);
        const before = await read(id);
        const closed = answer ? await app.call(close) : null;
        const early = await read(id);
        await sleep(1150);
        const after = await read(id);
        const trace = await app.call(
            ({ id, offset }) =>
                window.continuous
                    .read()
                    .slice(offset)
                    .filter((e) => e.id === id),
            { id, offset },
        );
        const drops = await app.evaluate("Object.values(window.dropped)");
        if (mode === "switchMissed")
            assert(
                drops.length >= 2 && drops.every((n) => n > 0),
                JSON.stringify({ drops, after, trace }),
            );
        const sample = {
            local: "continuous",
            origin,
            mode,
            round,
            first,
            attempt,
            drops,
            answer,
            closed,
            trace,
            running,
            before,
            early,
            after,
        };
        console.log(JSON.stringify({ ...sample, score: grade(sample) }));
    }
}
const app = connect(await until(async () => (await targets())[0], "renderer"));
try {
    const owner = await seedIdentity(app);
    await seedWindowPlatform(app);
    await prepare(app, owner);
    const read = boardReader(app, owner);
    const origin = "tpp";
    const initial = await app.call(reset, origin);
    const desktop = readFileSync("dist/extensions/desktop/world.browser.js", "utf8");
    await app.evaluate(`(()=>{${desktop}\n const shell=document.querySelector("[data-app-shell-workspace]");
    const key=Object.keys(shell).find(name=>name.startsWith("__reactFiber$"));
    const native=enhancerDesktopWorld.findAppScope(shell[key]);
    const dispose=[...new Set([lab.scope,native])].map((scope,i)=>(${installLossFilter})(scope,i+"/"));
    window.restoreWatch=()=>dispose.forEach(fn=>fn());})()`);
    await install(app);
    await read(initial);
    await app.evaluate("restoreWatch()");
    for (const mode of ["switchMissed", ...scenarios.filter((name) => name !== "switchMissed")])
        await run(app, read, origin, mode);
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
