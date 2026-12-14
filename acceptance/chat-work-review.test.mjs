import assert from "node:assert/strict";
import { test } from "node:test";
import {
    facts,
    frame,
    installation,
    live,
    reply,
    requests,
    session,
    turn,
    waiting,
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
                        const { window, calls } = installation(t, source);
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
                        t.diagnostic(JSON.stringify({ facts: facts(result), tx: calls.length }));
                        assert.equal(calls.length, 0, "未收到后台任务结束证据，不能发出归档");
                        assert.notEqual(result.card.cloudExecution, "review");
                    },
                );
            }
        for (const commit of [true, false]) {
            test([label, "question", commit ? "read" : "between-reads"].join(" "), async (t) => {
                const { window, calls } = installation(t, source);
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
                t.diagnostic(JSON.stringify({ facts: facts(result), tx: calls.length }));
                assert.equal(calls.length, 0, "无回答回执，不能因提问字段消失而发出归档");
                assert.notEqual(result.card.cloudExecution, "review");
            });
        }
        for (const kind of ["async", "approval", "mcp"]) {
            test(`${label} ${kind} between-reads`, async (t) => {
                const { window, calls } = installation(t, source);
                const view = window();
                await view.read(live());
                view.present(live(requests[kind]));
                const active = await view.read(live(progress()));
                assert.deepEqual(facts(active), waiting);
                assert.match(active.card.cloudStatus, /等待你回复|等待你批准/);
                const result = await view.read(frame([reply()]));
                assert.deepEqual(facts(result), waiting);
                assert.deepEqual(result.record.cloudRequests, active.record.cloudRequests);
                await view.archive(route, result);
                assert.equal(calls.length, 0);
            });
        }
    }
