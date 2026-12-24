import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { sha256File } from "../file-hash.js";
import { verifiedDaemonSocket } from "./linux-daemon.js";

const skip = process.platform !== "linux" || !process.getuid?.();

test("only the pinned live listener on a private local socket is selectable", {
    skip,
}, async (t) => {
    const root = mkdtempSync("/tmp/daemon-");
    const target = join(root, "a".repeat(64));
    const pin = join(root, "local-daemon.sha256");
    const socket = createServer();
    t.after(() => {
        socket.close();
        rmSync(root, { recursive: true, force: true });
    });
    socket.listen(target);
    await once(socket, "listening");
    chmodSync(target, 0o600);
    symlinkSync(target, join(root, "app-server-control.sock"));
    const check = () => verifiedDaemonSocket(root, root, pin);
    writeFileSync(pin, "0".repeat(64), { mode: 0o600 });
    assert.equal(check(), undefined);
    writeFileSync(pin, sha256File(process.execPath));
    assert.equal(check(), target);
    chmodSync(target, 0o666);
    assert.equal(check(), undefined);
    chmodSync(target, 0o600);
    chmodSync(pin, 0o644);
    assert.equal(check(), undefined);
    chmodSync(pin, 0o600);
    chmodSync(root, 0o755);
    assert.equal(check(), undefined);
});

test("Fedora accepts only the fixed daemon option on start and drops inherited addresses", {
    skip,
}, () => {
    const script = readFileSync("scripts/distribution/fedora/launcher", "utf8").split(
        'exec "$base/runtime/node"',
    )[0];
    const run = (...args: string[]) =>
        spawnSync(
            "/usr/bin/bash",
            [
                "-p",
                "-c",
                script + 'printf "%s" "${CODEX_APP_SERVER_WS_URL-unset} $*"',
                "launcher",
                ...args,
            ],
            {
                encoding: "utf8",
                env: { CODEX_APP_SERVER_WS_URL: "ws://invalid" },
            },
        );
    const flag = "--prefer-local-daemon";
    assert.equal(run("start", flag).stdout, `unset start ${flag}`);
    for (const action of ["start", "disable", "status"]) {
        assert.equal(run(action).stdout, `unset ${action}`);
        assert.equal(run(action, flag, flag).status, 1);
        if (action !== "start") assert.equal(run(action, flag).status, 1);
    }
    assert.equal(run("start", "--prefer-local-daemon=ws://invalid").status, 1);
});
