import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
    acknowledgeLocalDebug,
    exclusiveControl,
    requireIsolatedState,
    requireTrustedDevice,
} from "./control.js";

function directory(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "official-control-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

test("the launcher requires explicit local risk acceptance and refuses links", (t) => {
    const root = directory(t);
    assert.throws(() => requireTrustedDevice(root), /其他本机进程/);
    acknowledgeLocalDebug(true, root);
    requireTrustedDevice(root);
    if (process.platform !== "win32") {
        const alias = join(root, "alias");
        symlinkSync(root, alias);
        assert.throws(() => requireTrustedDevice(alias));
    }
    acknowledgeLocalDebug(false, root);
    assert.throws(() => requireTrustedDevice(root));
});

test("two independent entry processes cannot acquire the same controller and a crash releases the lock", async (t) => {
    const root = directory(t);
    const script = `require(${JSON.stringify(join(__dirname, "control.js"))}).exclusiveControl("controller", async () => process.exit(19), ${JSON.stringify(root)}).catch(() => process.exit(23))`;
    const attempt = () => spawnSync(process.execPath, ["-e", script]).status;
    await exclusiveControl(
        "controller",
        async () => {
            assert.equal(attempt(), 23);
            await assert.rejects(
                exclusiveControl("controller", async () => {}, root),
                /其他增强入口/,
            );
        },
        root,
    );
    assert.equal(attempt(), 19);
    assert.equal(await exclusiveControl("controller", async () => 42, root), 42);
});

test("a pre-existing installation is isolated before any official start or ledger access", (t) => {
    for (const previous of [
        "session-board",
        "install.json",
        "official",
        ".mac-copy",
        "test-app",
        "Codex Enhancer.app",
    ]) {
        const root = directory(t);
        const current = join(root, "window-v2");
        requireIsolatedState(current);
        mkdirSync(join(root, previous));
        assert.throws(() => requireIsolatedState(current), /旧写入端/);
    }
});
