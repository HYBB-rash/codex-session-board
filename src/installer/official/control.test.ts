import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { getLocale, setLocale } from "../../i18n/core.js";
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
    assert.throws(() => requireTrustedDevice(root), { issue: "consent" });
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
                { issue: "busy" },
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
        assert.throws(() => requireIsolatedState(current), { issue: "legacy" });
    }
});

test("language changes neither replace a consent receipt nor authorize an untrusted device", (t) => {
    const root = directory(t);
    const locale = getLocale();
    t.after(() => setLocale(locale));
    setLocale("zh-CN");
    const warning = acknowledgeLocalDebug(true, root).warning;
    assert.match(warning, /本机其他进程/);
    const receipt = join(root, "local-debug.json");
    const first = readFileSync(receipt);
    setLocale("en-US");
    requireTrustedDevice(root);
    assert.deepEqual(readFileSync(receipt), first);
    assert.match(acknowledgeLocalDebug(false, root).warning, /debugging port/);
    setLocale("zh-CN");
    assert.throws(() => requireTrustedDevice(root), { issue: "consent" });
});
