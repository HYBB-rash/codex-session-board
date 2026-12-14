import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { officialApp, officialBinary } from "../official-rpm.js";
import { instanceLock, linuxCreated, linuxDataDir } from "./linux-host.js";
import { ownsLinuxLaunch } from "./linux-process.js";

test("Linux refuses a legacy receipt without a verified host build or boot identity", {
    skip: process.platform !== "linux",
}, () => {
    assert.match(linuxCreated("10"), /^[0-9a-f-]{36}:10$/);
    assert.ok(
        !ownsLinuxLaunch({
            pid: process.pid,
            group: process.pid,
            created: "10",
            startedAt: new Date().toISOString(),
            binary: officialBinary,
            appDir: officialApp,
            dataDir: linuxDataDir(),
        }),
    );
});

test("a Linux profile lock binds the exact computer as well as the launched PID", {
    skip: process.platform !== "linux",
}, (t) => {
    const root = mkdtempSync(join(tmpdir(), "enhancer-profile-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const file = join(root, "SingletonLock");
    assert.ok(!instanceLock(root, process.pid));
    symlinkSync(`other-${process.pid}`, file);
    assert.ok(!instanceLock(root, process.pid));
    rmSync(file);
    symlinkSync(`${hostname()}-${process.pid}`, file);
    assert.ok(instanceLock(root, process.pid));
    assert.ok(!instanceLock(root, process.pid + 1));
});
