import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { begin, client, disk, home, launch, log, peek, sleep, tag, wait } from "./client.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { makeBoard } from "./service.mjs";

const A = await client("A", "stdio"),
    B = await client("B", "stdio"),
    S = await client("S", "ssh");
const owner = makeBoard({ local: A }),
    other = makeBoard({ local: B });
const answers = new Map();
async function infer(prompt, hold, ready, started, release) {
    const processModel = spawn(
        "/usr/bin/python3",
        ["-I", "infer.py", prompt, ...(hold ? ["--pause"] : [])],
        {
            env: { ...process.env, OMP_NUM_THREADS: "2", OPENBLAS_NUM_THREADS: "2" },
            stdio: ["pipe", "pipe", "inherit"],
        },
    );
    const exit = new Promise((resolve) => processModel.on("exit", resolve));
    log("model-start", { prompt, hold });
    started.resolve();
    let answer;
    const tokens = [];
    for await (const line of createInterface({ input: processModel.stdout })) {
        const message = JSON.parse(line);
        if (message.answer) {
            assert.equal(message.eos, true);
            answer = message.answer;
            break;
        }
        tokens.push(message.token);
        if (tokens.length === 1) {
            log("first-token", { hold, token: message.token });
            ready.resolve();
            if (hold) {
                await release.promise;
                processModel.stdin.end("continue\n");
            }
        }
    }
    assert.equal(await exit, 0);
    assert.ok(answer);
    answers.set(prompt, answer);
    log("eos", { hold, tokens, answer });
    return {
        id: "cpu-output",
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: answer }],
    };
}
const watchId = "lab-rollout";
function changes(c) {
    return c.events.filter((m) => m.method === "fs/changed" && m.params.watchId === watchId).length;
}
async function experiment() {
    log("clock", { utc: new Date().toISOString() });
    const id = (await launch(A, { historyMode: "paginated" })).id;
    for (const [hold, prompt] of [
        [true, "What is the capital of France?"],
        [false, "What is the capital of Italy?"],
    ]) {
        const ready = Promise.withResolvers(),
            started = Promise.withResolvers(),
            release = Promise.withResolvers();
        scriptModelResponse("What is the capital of", [
            async (body) => {
                const supplied = body.input
                    .flatMap((x) => (x.role === "user" ? x.content : []))
                    .find((i) => i.text?.includes(prompt));
                assert.ok(supplied);
                return infer(prompt, hold, ready, started, release);
            },
        ]);
        const t = await begin(A, id, prompt);
        await started.promise;
        if (hold) {
            await ready.promise;
            const {
                thread: { path },
            } = await B.rpc("thread/read", { threadId: id });
            assert.ok(path.startsWith(`${home}/sessions/`));
            for (const c of [B, S]) await c.rpc("fs/watch", { path, watchId });
            log("watch", { who: ["B", "S"], type: "one-rollout" });
        }
        disk(id, "decoding");
        for (const c of [A, B, S, A]) await peek(c, id, hold ? "paused" : "unpaused");
        if (hold) {
            await owner.sample("A", "paused", id);
            await other.sample("B", "paused", id);
            await owner.sample("A", "still-paused", id);
            log("release");
            release.resolve();
        }
        await confirmOutput(t, id, prompt);
    }
    for (const c of [B, S]) await c.rpc("fs/unwatch", { watchId });
    log("end");
}
async function confirmOutput(t, id, prompt) {
    await wait(
        () => A.events.some((m) => m.method === "turn/completed" && m.params.turn.id === t.id),
        30000,
    );
    await sleep(500);
    disk(id, "output");
    for (const c of [A, B, S]) {
        const head = (
            await c.rpc("thread/turns/list", { threadId: id, itemsView: "full", limit: 1 })
        ).data[0];
        const result = head.items.find((i) => i.type === "agentMessage");
        assert.equal(result?.text, answers.get(prompt));
        assert.equal(head.id, t.id);
        log("answer-checked", {
            turn: tag(head.id, "r"),
            who: c.name,
            matched: true,
            watchHits: changes(c),
        });
        await peek(c, id, "output");
    }
    for (const [board, name] of [
        [owner, "A"],
        [other, "B"],
    ]) {
        board.service.notice("local", id);
        await board.sample(name, "output", id);
    }
}
try {
    await experiment();
} finally {
    for (const c of [A, B, S]) c.close();
    model.closeAllConnections();
    model.close();
}
