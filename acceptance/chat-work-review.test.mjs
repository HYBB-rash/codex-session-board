import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudActivity } from "../dist/extensions/cloud-activity.js";
import { answersRequests } from "../dist/extensions/cloud-requests.js";
import {
    waiting as blocked,
    complete,
    facts,
    frame,
    installation,
    live,
    next,
    prompt,
    reply,
    requests,
    response,
    running,
    session,
    transferred,
    turn,
} from "./cloud-obligations.mjs";

function progress(handoff = false) {
    return {
        ...reply({}, undefined, null),
        status: "in_progress",
        end_turn: false,
        metadata: handoff ? { trigger_async_ux: true } : {},
    };
}

for (const source of ["chat", "work"])
    for (const route of ["board", "sidebar"]) {
        const label = `${source} ${route}`;
        for (const who of ["restart", "peer"])
            for (const commit of [true, false]) {
                test(
                    [label, "handoff", who, commit ? "after-read" : "before-read"].join(" "),
                    async (t) => {
                        const { window, calls, feedback } = installation(t, source);
                        const view = window();
                        const peer = who === "peer" ? view.peer() : null;
                        await view.read(live());
                        view.present(live(progress(true)));
                        assert.equal(view.observer.handedOff(session, turn), true);
                        if (commit) {
                            const stored = await view.read(live(progress()));
                            assert.equal(stored.record.cloudHandoffTurn, turn);
                        }
                        const reader = peer ?? window();
                        const result = await reader.read(frame([reply()]), !!peer);
                        await reader.archive(route, result);
                        t.diagnostic(
                            JSON.stringify({
                                facts: facts(result),
                                q: feedback.length,
                                tx: calls.length,
                            }),
                        );
                        assert.equal(calls.length, 0, "未收到后台任务结束证据，不能发出归档");
                        assert.notEqual(result.card.cloudExecution, "review");
                    },
                );
            }
        for (const commit of [true, false]) {
            test([label, "question", commit ? "read" : "between-reads"].join(" "), async (t) => {
                const { window, calls, feedback } = installation(t, source);
                const view = window();
                await view.read(live());
                if (commit) {
                    const seen = await view.read(live(requests.question));
                    assert.equal(seen.card.cloudExecution, "blocked");
                } else {
                    // 只触发订阅，没有在提问字段消失前执行看板快照。
                    view.present(live(requests.question));
                }
                await view.read(live(progress()));
                const result = await view.read(frame([reply()]));
                await view.archive(route, result);
                t.diagnostic(
                    JSON.stringify({ facts: facts(result), q: feedback.length, tx: calls.length }),
                );
                assert.equal(calls.length, 0, "无回答回执，不能因提问字段消失而发出归档");
                assert.notEqual(result.card.cloudExecution, "review");
            });
        }
        for (const kind of ["async", "approval", "mcp"]) {
            test(`${label} ${kind} between-reads`, async (t) => {
                const { window, calls, feedback } = installation(t, source);
                const view = window();
                await view.read(live());
                view.present(live(requests[kind]));
                const active = await view.read(live(progress()));
                assert.deepEqual(feedback, []);
                assert.deepEqual(facts(active), blocked);
                assert.match(active.card.cloudStatus, /等待你回复|等待你批准/);
                const result = await view.read(frame([reply()]));
                assert.deepEqual(facts(result), blocked);
                assert.deepEqual(result.record.cloudRequests, active.record.cloudRequests);
                await view.archive(route, result);
                assert.equal(calls.length, 0);
            });
        }
        for (const kind of Object.keys(requests))
            for (const mode of ["none", "before", "together"]) {
                test([label, "resolved", kind, mode].join(" "), async (t) => {
                    const { window, calls, feedback } = installation(t, source);
                    const view = window();
                    await view.read(live());
                    if (mode === "before") await view.read(live(progress(true)));
                    const message = structuredClone(requests[kind]);
                    if (mode === "together") message.metadata.trigger_async_ux = true;
                    const waiting = await view.read(live(message));
                    assert.equal(waiting.card.cloudExecution, "blocked");
                    assert.deepEqual(facts(waiting), blocked);
                    assert.match(
                        waiting.card.cloudStatus,
                        kind === "approval" || kind === "mcp" ? /等待你批准/ : /等待你回复/,
                    );
                    const handoff = mode === "none" ? undefined : turn;
                    assert.equal(waiting.record.cloudHandoffTurn, handoff);
                    const path = [message, response(kind), reply({}, next, 26)];
                    const active = live(...path);
                    const raw = cloudActivity(
                        { mapping: active.Jv, current_node: active.Od },
                        true,
                    );
                    assert.equal(
                        answersRequests(waiting.record.cloudRequests, raw.responses),
                        true,
                    );
                    assert.equal(raw.phase.state, "in_progress");
                    const resumed = await view.read(active);
                    const result = await view.read(frame(path));
                    await view.archive(route, result);
                    t.diagnostic(
                        JSON.stringify({
                            resumed: facts(resumed),
                            label: resumed.card.cloudStatus,
                            final: facts(result),
                            q: feedback.length,
                            tx: calls.length,
                        }),
                    );
                    assert.deepEqual(facts(resumed), handoff ? transferred : running);
                    assert.equal(resumed.record.cloudHandoffTurn, handoff);
                    assert.equal(resumed.record.inputVersion, 1);
                    assert.doesNotMatch(result.card.cloudStatus ?? "", /等待你回复|等待你批准/);
                    if (mode === "none") {
                        assert.deepEqual(facts(result), complete);
                        assert.equal(result.card.cloudExecution, "review");
                        assert.equal(calls.length, 1);
                    } else {
                        assert.equal(calls.length, 0, "回答问题不能证明后台任务已结束");
                        assert.equal(result.record.cloudHandoffTurn, turn);
                        assert.deepEqual(facts(result), [
                            "in_progress",
                            null,
                            "in_progress",
                            false,
                            false,
                        ]);
                        assert.notEqual(result.card.cloudExecution, "review");
                    }
                    assert.doesNotMatch(resumed.card.cloudStatus ?? "", /等待你回复|等待你批准/);
                    assert.notEqual(
                        resumed.card.cloudExecution,
                        "blocked",
                        "匹配到处理回执且正在生成，旧等待应解除",
                    );
                });
            }
    }

for (const source of ["chat", "work"]) {
    for (const kind of Object.keys(requests)) {
        test(`${source} preserves handoff but independently resolves ${kind} in a rebuilt window`, async (t) => {
            const { window, calls } = installation(t, source);
            const view = window();
            await view.read(live());
            view.present(live(progress(true)));
            view.present(live(requests[kind]));
            await view.committed();
            const other = window();
            const held = await other.read(live(progress()));
            assert.deepEqual(facts(held), blocked);
            assert.equal(held.record.cloudHandoffTurn, turn);
            for (const action of kind === "async"
                ? ["wrong", "partial", "partial"]
                : ["wrong", "wrong"]) {
                const wrong = await other.read(live(progress(), response(kind, action)));
                assert.deepEqual(facts(wrong), blocked);
                assert.deepEqual(wrong.record, held.record);
                await other.archive("sidebar", wrong);
            }
            const path = [progress(), response(kind), reply({}, next, 26)];
            const resumed = await other.read(live(...path));
            assert.deepEqual(facts(resumed), transferred);
            assert.equal(resumed.record.cloudHandoffTurn, turn);
            assert.deepEqual((await other.read(live(...path))).record, resumed.record);
            const peer = other.peer();
            for (const replay of [live(requests[kind]), frame(path)]) {
                const stale = await peer.read(replay);
                assert.deepEqual(stale.record, resumed.record);
                assert.doesNotMatch(stale.card.cloudStatus ?? "", /等待你回复|等待你批准/);
                assert.equal(stale.card.canArchive, false);
                await peer.archive("board", stale);
            }
            assert.deepEqual(calls, []);
        });
    }
    test(`${source} manual decision and note survive independently resolved input until a verified later turn`, async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 100000 });
        const { window, calls } = installation(t, source);
        const view = window();
        const first = await view.read(live());
        await view.defer(first);
        const input = structuredClone(requests.question);
        input.metadata.trigger_async_ux = true;
        view.present(live(input));
        await view.committed();
        const path = [input, response("question"), reply({}, next, 25)];
        const peer = view.peer();
        const resumed = await peer.read(live(...path));
        assert.deepEqual(facts(resumed), ["deferred", "in_progress", "in_progress", false, false]);
        assert.equal(resumed.record.note, "retain");
        assert.equal(resumed.record.cloudHandoffTurn, turn);
        const closed = await peer.read(frame(path));
        assert.deepEqual(closed.record, resumed.record);
        await peer.archive("sidebar", closed);
        assert.deepEqual(calls, []);
        const following = { ...prompt, id: crypto.randomUUID(), create_time: 115 };
        const later = {
            input: following.id,
            stream: crypto.randomUUID(),
            epoch: crypto.randomUUID(),
        };
        const start = await peer.read(frame([...path, following], { ...later, active: true }));
        assert.deepEqual(facts(start), running);
        assert.equal(start.record.cloudHandoffTurn, undefined);
        assert.equal(start.record.cloudRequests, undefined);
        assert.equal(start.record.note, "retain");
        const final = [
            ...path,
            following,
            { ...reply({}, crypto.randomUUID(), 120), create_time: 116 },
        ];
        peer.present(frame(final, { ...later, active: true }));
        const done = await peer.read(frame(final, later));
        assert.deepEqual(facts(done), complete);
        await peer.archive("board", done);
        assert.deepEqual(calls, [session]);
    });
}
