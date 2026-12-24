import assert from "node:assert/strict";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { getLocale, setLocale } from "../../i18n/core.js";
import { outputDir } from "../paths.js";
import { inPlaceReleaseProtocol, verifyRelease, versionManifest } from "../release/manifest.js";
import { installInPlace } from "./index.js";

test("administrator requirements reject both languages before inspecting any installation", {
    skip: process.platform !== "linux" || process.arch !== "x64" || !process.getuid?.(),
}, (context) => {
    const previous = getLocale();
    context.after(() => setLocale(previous));
    context.mock.method(
        require("./target.js") as typeof import("./target.js"),
        "assertSystemPath",
        () => assert.fail("touched a system path"),
    );
    for (const language of ["en-US", "zh-CN"] as const) {
        setLocale(language);
        assert.throws(() => installInPlace("fixture"), { issue: "admin" });
    }
});

function stage(directory: string, legacy: boolean) {
    const dist = join(directory, "dist");
    for (const file of ["bin/codex-enhancer.js", "runtime/main.js", "runtime/preload.js"]) {
        const path = join(dist, file);
        mkdirSync(join(path, ".."), { recursive: true });
        writeFileSync(path, legacy ? "old()" : "current()");
    }
    const manifest = versionManifest(dist, legacy ? "0.9.26" : "1.0.0", "linux-x86_64");
    manifest.inPlaceProtocol = inPlaceReleaseProtocol;
    if (legacy) delete manifest.sessionProtocol;
    writeFileSync(join(directory, "release.json"), JSON.stringify(manifest));
}

function fixture(context: TestContext) {
    const directory = mkdtempSync(join(tmpdir(), "installer-control-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const dist = join(directory, "dist");
    cpSync(outputDir, dist, { recursive: true });
    const load = createRequire(join(dist, "installer/in-place/registration.js"));
    const constants = load("../constants.js") as { IN_PLACE_ROOT: string };
    constants.IN_PLACE_ROOT = directory;
    const target = load("./target.js") as typeof import("./target.js");
    const files = load("../system-files.js") as typeof import("../system-files.js");
    const control = join(directory, "control");
    context.mock.method(target, "assertSystemPath", (file: string) => assert.equal(file, control));
    const permissions = context.mock.method(files, "setSystemReleasePermissions", (path: string) =>
        assert.ok(path.startsWith(directory)),
    );
    const registration = load("./registration.js") as typeof import("./registration.js");
    const candidate = join(directory, "candidate");
    stage(control, true);
    stage(candidate, false);
    return { control, candidate, permissions, ...registration };
}

test("a verified legacy Fedora control is exchanged once and unknown contents block replacement", {
    skip: process.platform !== "linux",
}, (context) => {
    const { control, candidate, permissions, installControl, needsControlUpgrade } =
        fixture(context);
    assert.equal(needsControlUpgrade(), true);
    const unexpected = join(control, "unrecognized");
    writeFileSync(unexpected, "retain");
    assert.throws(() => installControl(candidate), { issue: "unknownFiles" });
    assert.equal(readFileSync(unexpected, "utf8"), "retain");
    rmSync(unexpected);
    const program = join(control, "dist/runtime/main.js");
    writeFileSync(program, "changed");
    assert.throws(() => installControl(candidate), { issue: "digest" });
    assert.equal(readFileSync(program, "utf8"), "changed");
    writeFileSync(program, "old()");
    installControl(candidate);
    assert.equal(needsControlUpgrade(), false);
    assert.equal(verifyRelease(control, "in-place").version, "1.0.0");
    assert.equal(readFileSync(program, "utf8"), "current()");
    installControl(candidate);
    assert.equal(permissions.mock.callCount(), 1);
    assert.equal(existsSync(join(control, "../.control-stage")), false);
});
