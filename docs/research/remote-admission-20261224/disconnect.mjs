import assert from "node:assert/strict";
import { once } from "node:events";
import { readlinkSync } from "node:fs";
import { log, sleep, wait } from "./client.mjs";
import {
    close,
    daemon,
    host,
    live,
    observe,
    open,
    procs,
    relay,
    restart,
    scenario,
    snapshot,
    socket,
} from "./lab.mjs";
import { makeBoard } from "./service.mjs";

await scenario(async (owner, reader, board, proxy) => {
    const task = await live(owner, process.env.KIND);
    await task.ask();
    await sleep(150);
    await observe(reader, task, "before-close");
    await snapshot(board, "ssh", "before-close", [task]);
    close(owner);
    await sleep(3200);
    await observe(reader, task, "owner-gone");
    await snapshot(board, "ssh", "owner-gone", [task]);
    const reconnected = await open("reconnected", proxy);
    assert.equal(procs.get("ssh"), procs.get("reconnected"));
    await observe(reconnected, task, "cold");
    const needsAnswer = () =>
        reconnected.events.find((m) => m.id != null && m.params?.threadId === task.id);
    assert(!needsAnswer());
    assert(!reader.events.some((m) => m.id != null && m.params?.threadId === task.id));
    await reconnected.rpc("thread/resume", { threadId: task.id, excludeTurns: true });
    const request = await wait(needsAnswer);
    log("replay", {
        observerRequests: reader.events.filter(
            (m) => m.id != null && m.params?.threadId === task.id,
        ).length,
        method: request?.method ?? null,
        turnMatches: request?.params?.turnId === task.raw,
    });

    assert.equal(request.params.turnId, task.raw);
    reconnected.answer(
        request.id,
        process.env.KIND === "input"
            ? { answers: { test: { answers: ["Yes"] } } }
            : { decision: "decline" },
    );
    await sleep(200);
    await observe(reader, task, "after-replay");
    task.release();
    const done = await wait(
        async () =>
            (
                await reader.rpc("thread/turns/list", {
                    threadId: task.id,
                    limit: 1,
                    sortDirection: "desc",
                    itemsView: "summary",
                })
            ).data[0]?.status === "completed",
    );
    assert(done);
    await snapshot(board, "ssh", "replayed-done", [task]);
    const interrupted = await live(
        reconnected,
        process.env.KIND === "input" ? "approval" : "input",
    );
    await interrupted.ask();
    await sleep(200);
    await observe(reader, interrupted, "before-restart");
    await snapshot(board, "ssh", "before-restart", [interrupted]);
    assert.equal(daemon.pid, procs.get("ssh"));
    const oldPath = readlinkSync(socket);
    const exit = once(daemon, "exit");
    daemon.kill("SIGTERM");
    await Promise.race([exit, sleep(4000)]);
    if (daemon.exitCode === null && daemon.signalCode === null) {
        log("draining", { pid: daemon.pid });
        await observe(reader, interrupted, "draining");
        await interrupted.answer();
        interrupted.release();
        await wait(() => daemon.exitCode !== null || daemon.signalCode !== null);
    }
    await sleep(250);
    const delivered = reconnected.events.some(
        (m) => m.method === "turn/completed" && m.params.turn.id === interrupted.raw,
    );
    log("exited", { code: daemon.exitCode, signal: daemon.signalCode, delivered });
    const fresh = await restart("restarted", proxy);
    log("restarted", { samePath: oldPath === readlinkSync(socket) });
    const rebooted = makeBoard({ [host]: fresh });
    await sleep(300);
    await observe(fresh, interrupted, "after-restart");
    await snapshot(rebooted, "restarted", "after-restart", [interrupted]);
    await snapshot(rebooted, "restarted", "prior-completion", [task]);
    const claimant = await open("testOwner", await relay(false));
    const pending = await live(claimant, process.env.KIND);
    await pending.ask();
    await sleep(200);
    await observe(fresh, pending, "before-loss");
    await snapshot(rebooted, "restarted", "before-loss", [pending]);
    const stopped = once(daemon, "exit");
    assert.equal(daemon.pid, procs.get("restarted"));
    daemon.kill("SIGKILL");
    await stopped;
    assert.equal(daemon.signalCode, "SIGKILL");
    const recovered = await restart("recovered", proxy);
    await sleep(300);
    await observe(recovered, pending, "after-loss");
    const final = makeBoard({ [host]: recovered });
    await snapshot(final, "recovered", "after-loss", [pending]);
});
