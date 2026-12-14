import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
    begin,
    client,
    disk,
    home,
    launch,
    log,
    peek,
    plan,
    sleep,
    tag,
    toolRequest,
    wait,
} from "./client.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { makeBoard } from "./service.mjs";

log("clock", { utc: new Date().toISOString() });
mkdirSync(`${home}-other`, { mode: 0o700 });
for (const f of ["config.toml", "auth.json"]) copyFileSync(`${home}/${f}`, `${home}-other/${f}`);
const A = await client("owner", "stdio"),
    B = await client("same", "ssh"),
    C = await client("separate", "other");
C.root = `${home}-other`;
const finish = (t) =>
    wait(() => A.events.some((e) => e.params?.turn?.id === t.id && e.method === "turn/completed"));

let offset = 0;
async function interval(label, id) {
    await sleep(720);
    const chunk = B.events.slice(offset);
    offset = B.events.length;
    const watched = chunk
        .filter((e) => e.method === "fs/changed" && e.params.watchId.startsWith("lab-"))
        .map((e) => [
            e.params.watchId,
            e.params.changedPaths.map((x) => x.endsWith(`${id}.jsonl`)),
        ]);

    log("signals", {
        label,
        thread: tag(id),
        watched,
        other: chunk.filter((e) => e.method !== "fs/changed").map((e) => e.method),
    });
    disk(id, label);
    await peek(A, id, label);
    await peek(B, id, label);
}
try {
    const { id } = await launch(A);
    await finish(await begin(A, id, "seed-watch"));
    await sleep(550);
    const {
        thread: { path },
    } = await B.rpc("thread/read", { threadId: id });
    assert.ok(path.startsWith(`${home}/sessions/`));
    for (const [name, file] of [
        ["root", `${home}/sessions`],
        ["day", dirname(path)],
        ["file", path],
    ])
        await B.rpc("fs/watch", { watchId: `lab-${name}`, path: file });
    await interval("unchanged", id);
    const gate = Promise.withResolvers(),
        answer = Promise.withResolvers();
    let seen = false,
        again = false;
    scriptModelResponse("watch-input", [
        async () => {
            seen = true;
            await gate.promise;
            return toolRequest(true, "watch");
        },
        async () => {
            again = true;
            await answer.promise;
            return {
                type: "message",
                role: "assistant",
                id: "lab-reply",
                content: [{ type: "output_text", text: "yes" }],
            };
        },
    ]);
    const t = await begin(A, id, "watch-input", plan);
    await wait(() => seen);
    await interval("running", id);
    gate.resolve();
    const q = await wait(() => A.events.find((e) => e.method === "item/tool/requestUserInput"));
    await interval("question", id);
    A.answer(q.id, { answers: { test: { answers: ["Yes"] } } });
    await wait(() => again);
    await interval("answered", id);
    answer.resolve();
    await finish(t);
    await interval("completed", id);
    await A.rpc("thread/name/set", { threadId: id, name: "changed" });
    await interval("name", id);
    const id2 = (await launch(A)).id;
    await finish(await begin(A, id2, "second"));
    await interval("new-neighbour", id2);
    for (const name of ["file", "day", "root"])
        await B.rpc("fs/unwatch", { watchId: `lab-${name}` });
    const independent = (await launch(C)).id;
    const cTurn = await begin(C, independent, "independent");
    await wait(() =>
        C.events.some((e) => e.params.turn?.id === cTurn.id && e.method === "turn/completed"),
    );
    await sleep(300);
    for (const [reader, foreign] of [
        [C, id],
        [A, independent],
    ]) {
        const found = await reader.rpc("thread/read", { threadId: foreign }).then(
            () => true,
            (e) => e.code,
        );
        log("foreign", { who: reader.name, thread: tag(foreign), found });
    }
    const b = makeBoard({ local: A, "remote-ssh:separate": C });
    await b.service.refresh();
    const s = b.service.snapshot();
    log("independent", {
        rows: s.sessions.map((t) => [tag(t.threadId), t.hostId, t.state]),
        recovery: s.recoveringSessions.length,
        issues: b.issues,
    });
    assert.equal(s.sessions.length, 3);
    log("end");
} finally {
    for (const c of [A, B, C]) c.close();
    model.closeAllConnections();
    model.close();
}
