import assert from "node:assert/strict";
import {
    chmodSync,
    mkdtempSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
    buildVerifier,
    checkDebugProfile,
    debugArguments,
    defaultDebugArguments,
    environmentProxyEnabled,
    officialEnvironment,
} from "./host-integrity.js";

test("build verification does not reuse a digest across file replacement or mixed updates", (t) => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "enhancer-build-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const file = join(root, "host");
    const next = join(root, "update");
    writeFileSync(file, "stock");
    const build = buildVerifier();
    const verify = t.mock.fn(() => "N");
    const identity = build([file], verify);
    assert.equal(build([file], verify), identity);
    assert.equal(verify.mock.callCount(), 1);
    writeFileSync(next, "stock");
    renameSync(next, file);
    assert.notEqual(build([file], verify), identity);
    assert.equal(verify.mock.callCount(), 2);
    writeFileSync(file, "updating");
    assert.throws(
        () =>
            build([file], () => {
                writeFileSync(file, "next");
                return "N+1";
            }),
        { reason: "package" },
    );
    assert.throws(
        () =>
            build([file], () => {
                throw new Error("unknown version");
            }),
        /unknown/,
    );
    assert.match(
        build([file], () => "N+1"),
        /^N\+1:/,
    );
});

test("the host keeps the display environment without profile, loader or sandbox overrides", (t) => {
    const env = process.env;
    t.after(() => {
        process.env = env;
    });
    process.env = {
        CODEX_ELECTRON_USER_DATA_PATH: "/legacy",
        CODEX_HOME: "/legacy",
        ELECTRON_DISABLE_SANDBOX: "1",
        NODE_OPTIONS: "--inspect",
        LD_PRELOAD: "wrong",
        WAYLAND_DISPLAY: "wayland-0",
    };
    assert.deepEqual(officialEnvironment(), { WAYLAND_DISPLAY: "wayland-0" });
    assert.ok(defaultDebugArguments(debugArguments));
    assert.ok(!defaultDebugArguments([]));
    for (const flag of [
        "--no-sandbox",
        "--user-data-dir=legacy",
        "--remote-debugging-port=1111",
        "--remote-allow-origins=*",
    ])
        assert.ok(!defaultDebugArguments([...debugArguments, flag]));
});

test("an official profile may be new but cannot be redirected or writable by other users", {
    skip: process.platform === "win32",
}, (t) => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "enhancer-profile-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const profile = join(root, "Codex");
    assert.doesNotThrow(() => checkDebugProfile(profile));
    symlinkSync(root, profile);
    assert.throws(() => checkDebugProfile(profile), { issue: "profile" });
    assert.throws(() => checkDebugProfile(join(profile, "subdir")), { issue: "profile" });
    chmodSync(root, 0o777);
    assert.throws(() => checkDebugProfile(root), { issue: "profile" });
});

test("environment proxy selection prevents local discovery", (t) => {
    const before = process.env;
    t.after(() => {
        process.env = before;
    });
    for (const flag of [{ NODE_USE_ENV_PROXY: "1" }, { NODE_OPTIONS: "--use-env-proxy" }]) {
        process.env = { ...before, ...flag };
        assert.ok(environmentProxyEnabled());
    }
});
