import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cwd, home, log, sleep, tag, wait } from "./client.mjs";
import { close, live, observe, open, procs, relay, scenario } from "./lab.mjs";
import { scriptModelResponse } from "./native-composer-cdp.mjs";

const cli = process.cwd() + "/standalone/bin/codex";
const path = home + "/thread-writer-locks";
const address = process.env.XDG_RUNTIME_DIR + "/writers.sock";
const watchId = "lab-writers";
const kind = process.env.KIND;

function watchDirectory(reader) {
    let offset = reader.events.length;
    const identities = new Map();
    return async (phase, row) => {
        await sleep(360);
        const filename = row.id + ".lock";
        const full = path + "/" + filename;
        const { entries } = await reader.rpc("fs/readDirectory", { path });
        const present = entries.some((entry) => entry.fileName === filename && entry.isFile);
        const meta = present ? await reader.rpc("fs/getMetadata", { path: full }) : null;
        if (meta) assert(meta.isFile && !meta.isSymlink);
        const identity =
            meta && JSON.stringify([meta.createdAtMs, meta.modifiedAtMs, meta.sizeBytes]);
        const events = reader.events
            .slice(offset)
            .filter((event) => event.method === "fs/changed" && event.params.watchId === watchId);
        offset = reader.events.length;
        log("writer", {
            phase,
            thread: tag(row.id),
            turn: row.turn,
            present,
            unchanged: !!meta && identities.get(row.id) === identity,
            bytes: meta?.sizeBytes ?? null,
            notices: events.length,
            matching: events.filter((event) => event.params.changedPaths.includes(full)).length,
        });
        identities.set(row.id, identity);
        if (row.owner) await observe(row.owner, row, phase);
        await observe(reader, row, phase);
    };
}

await scenario(async (shared, ssh) => {
    const seed = await live(shared, kind);
    await seed.ask();
    await seed.answer();
    await seed.done();
    const watch = await ssh.rpc("fs/watch", { watchId, path });
    assert.equal(watch.path, path);
    const snap = watchDirectory(ssh);
    const child = spawn(cli, ["app-server", "--listen", "unix://" + address], {
        cwd,
        stdio: "ignore",
    });
    const exit = once(child, "exit");
    try {
        await wait(() => existsSync(address));
        const owner = await open("isolated", await relay(false, address));
        assert.equal(procs.get(owner.name), child.pid);
        assert.notEqual(procs.get(ssh.name), child.pid);

        const first = await live(owner, kind);
        await snap("running", first);
        await first.ask();
        await snap("waiting", first);
        await first.answer();
        await snap("resumed", first);
        await first.done();
        await snap("loaded-idle", first);

        owner.events.length = 0;
        const second = await live(owner, kind, first.id);
        assert.equal(first.id, second.id);
        assert.notEqual(first.raw, second.raw);
        await snap("new-turn", second);
        await second.ask();
        await snap("new-wait", second);
        assert(child.kill("SIGKILL"));
        const [, signal] = await exit;
        assert.equal(signal, "SIGKILL");
        log("child-exited", { signal });
        const orphan = { ...second, owner: null };
        await snap("crashed", orphan);
        await sleep(900);
        await snap("crashed-again", orphan);

        scriptModelResponse(`${owner.name}-fixture-${kind}-next`, []);
        const next = await live(shared, kind, first.id);
        assert.equal(first.id, next.id);
        assert.notEqual(second.raw, next.raw);
        await snap("shared-running", next);
        await next.ask();
        await snap("shared-wait", next);
        await next.answer();
        await next.done();
        await snap("shared-idle", next);
        close(shared);
        await sleep(2600);
        await snap("after-unload", { ...next, owner: null });
        await sleep(2300);
        await snap("settled", { ...next, owner: null });
        if (process.env.EXTRA_UNLOAD_SAMPLE === "1") {
            await sleep(10300);
            await snap("late", { ...next, owner: null });
        }
    } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await exit;
        await ssh.rpc("fs/unwatch", { watchId });
    }
});
