import assert from "node:assert/strict";
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { type TestContext } from "node:test";
import { sha256File } from "../asar.js";
import {
    inPlaceReleaseProtocol,
    officialRuntime,
    type ReleasePlatform,
    releaseManifestName,
    releasePlatform,
    verifyRelease,
    versionManifest,
} from "./manifest.js";
import { activeRelease, replaceCopyInstaller, selectRelease, stageCopyInstaller } from "./store.js";

const load = createRequire(__filename);

function fixture(
    directory: string,
    version: string,
    {
        platform = releasePlatform(),
        inPlaceProtocol,
    }: { platform?: ReleasePlatform; inPlaceProtocol?: number } = {},
): string {
    const root = path.join(directory, version);
    const dist = path.join(root, "dist");
    const files = [
        ...officialRuntime,
        "runtime/main.js",
        "installer/official/linux-command.js",
        "installer/official-rpm.js",
    ];
    for (const file of files) {
        const target = path.join(dist, file);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, `exports.version = "${version}";`);
    }
    const manifest = versionManifest(dist, version, platform);
    if (inPlaceProtocol !== undefined) manifest.inPlaceProtocol = inPlaceProtocol;
    writeFileSync(path.join(root, releaseManifestName), JSON.stringify(manifest));
    return root;
}

function scratch(context: TestContext): string {
    const directory = mkdtempSync(path.join(tmpdir(), "enhancer-release-test-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    return directory;
}

test("activation and rollback retain data and the previous immutable release", (context) => {
    const directory = scratch(context);
    const releases = path.join(directory, "state", "releases");
    const first = fixture(directory, "0.3.0");
    const second = fixture(directory, "0.3.1");
    assert.equal(selectRelease(first, releases).version, "0.3.0");
    assert.equal(selectRelease(second, releases).version, "0.3.1");
    rmSync(second, { recursive: true });
    assert.equal(activeRelease(releases)?.version, "0.3.1");
    assert.equal(selectRelease(null, releases).version, "0.3.0");
    assert.equal(activeRelease(releases)?.version, "0.3.0");
    assert.equal(selectRelease(null, releases).version, "0.3.1");
});

test("invalid candidate leaves selection available for the next attempt", (context) => {
    const directory = scratch(context);
    const releases = path.join(directory, "releases");
    const first = fixture(directory, "0.3.0");
    const second = fixture(directory, "0.3.1");
    const corrupt = path.join(directory, "corrupt");
    cpSync(second, corrupt, { recursive: true });
    writeFileSync(path.join(corrupt, "dist", "runtime", "main.js"), "tampered");
    selectRelease(first, releases);
    assert.throws(() => selectRelease(corrupt, releases), { issue: "digest" });
    assert.equal(activeRelease(releases)?.version, "0.3.0");
    assert.equal(selectRelease(second, releases).version, "0.3.1");
});

test("release identity is rechecked before reusing an already staged release", (context) => {
    const directory = scratch(context);
    const releases = path.join(directory, "releases");
    const first = fixture(directory, "0.3.0");
    const second = fixture(directory, "0.3.1");
    selectRelease(first, releases);
    selectRelease(second, releases);
    selectRelease(null, releases);
    const id = sha256File(path.join(second, releaseManifestName));
    const staged = path.join(releases, id, releaseManifestName);
    writeFileSync(staged, `${readFileSync(staged, "utf8")}\n`);
    assert.throws(() => selectRelease(second, releases), { issue: "identity" });
    assert.throws(() => selectRelease(null, releases), { issue: "identity" });
    assert.equal(activeRelease(releases)?.version, "0.3.0");
});

test("platform mismatch and symlink entries are rejected", (context) => {
    const directory = scratch(context);
    const root = fixture(directory, "0.3.0");
    const opposite = releasePlatform() === "linux-x86_64" ? "macos-arm64" : "linux-x86_64";
    assert.throws(() => verifyRelease(root, opposite), { issue: "target" });
    symlinkSync(path.join(root, "release.json"), path.join(root, "dist", "foreign"));
    assert.throws(() => verifyRelease(root), { issue: "invalidFile" });
});

test("in-place verification requires a supported Linux protocol", (context) => {
    const directory = scratch(context);
    const linux = { platform: "linux-x86_64" } as const;
    const legacy = fixture(directory, "0.3.23", linux);
    const supported = fixture(directory, "0.3.24", {
        ...linux,
        inPlaceProtocol: inPlaceReleaseProtocol,
    });
    const future = fixture(directory, "0.3.25", {
        ...linux,
        inPlaceProtocol: inPlaceReleaseProtocol + 1,
    });
    const mac = fixture(directory, "0.3.26", {
        platform: "macos-arm64",
        inPlaceProtocol: inPlaceReleaseProtocol,
    });
    assert.equal(verifyRelease(legacy, linux.platform).version, "0.3.23");
    assert.equal(verifyRelease(future, linux.platform).version, "0.3.25");
    assert.equal(verifyRelease(supported, "in-place").version, "0.3.24");
    assert.throws(() => verifyRelease(legacy, "in-place"), { issue: "inPlace" });
    assert.throws(() => verifyRelease(future, "in-place"), { issue: "inPlace" });
    assert.throws(() => verifyRelease(mac, "in-place"), { issue: "target" });
    writeFileSync(path.join(supported, "dist/runtime/main.js"), "tampered");
    assert.throws(() => verifyRelease(supported, "in-place"), { issue: "digest" });
});

test("in-place activation and rollback reject copy-only releases before switching", (context) => {
    const directory = scratch(context);
    const store = path.join(directory, "releases");
    const paths = load("../paths.js") as typeof import("../paths.js");
    const target = load("../in-place/target.js") as typeof import("../in-place/target.js");
    context.mock.method(paths, "inPlaceReleaseStore", () => store);
    const stageCheck = context.mock.method(target, "assertSystemPath", () => {});
    const legacy = fixture(directory, "0.3.23", { platform: "linux-x86_64" });
    const inPlace = { platform: "linux-x86_64", inPlaceProtocol: inPlaceReleaseProtocol } as const;
    const first = fixture(directory, "0.3.24", inPlace);
    const second = fixture(directory, "0.3.25", inPlace);
    const seed = (packageRoot: string) => {
        const id = sha256File(path.join(packageRoot, releaseManifestName));
        cpSync(packageRoot, path.join(store, id), { recursive: true });
        return id;
    };
    const previous = seed(legacy);
    const current = seed(first);
    seed(second);
    const pointerFile = path.join(store, "active.json");
    const pointer = `${JSON.stringify({ current, previous })}\n`;
    writeFileSync(pointerFile, pointer);

    assert.equal(activeRelease(store)?.version, "0.3.24");
    assert.throws(() => selectRelease(legacy, store), { issue: "inPlace" });
    assert.equal(readFileSync(pointerFile, "utf8"), pointer);
    assert.throws(() => selectRelease(null, store), { issue: "inPlace" });
    assert.equal(readFileSync(pointerFile, "utf8"), pointer);
    assert.equal(stageCheck.mock.callCount(), 0);

    assert.equal(selectRelease(second, store).version, "0.3.25");
    assert.equal(activeRelease(store)?.version, "0.3.25");
    assert.equal(selectRelease(null, store).version, "0.3.24");
    assert.equal(activeRelease(store)?.version, "0.3.24");

    writeFileSync(pointerFile, JSON.stringify({ current: previous, previous: null }));
    assert.throws(() => activeRelease(store), { issue: "inPlace" });
    assert.equal(selectRelease(first, store).version, "0.3.24");
    assert.equal(activeRelease(store)?.version, "0.3.24");
});

test("a live update owner prevents concurrent changes and a departed owner can be replaced", (context) => {
    const directory = scratch(context);
    const releases = path.join(directory, "releases");
    const lock = path.join(releases, ".activating");
    const candidate = fixture(directory, "0.3.0");
    mkdirSync(lock, { recursive: true });
    const present = path.join(lock, `${process.pid}-1234`);
    writeFileSync(present, "");
    assert.throws(() => selectRelease(candidate, releases), { issue: "switchRelease" });
    rmSync(present);
    writeFileSync(path.join(lock, "2147483647-1234"), "");
    assert.equal(selectRelease(candidate, releases).version, "0.3.0");
});

test("updates and rollback never select a runtime predating session-only management", (context) => {
    const directory = scratch(context);
    const store = path.join(directory, "releases");
    const stable = fixture(directory, "1.0.0");
    const previous = fixture(directory, "0.9.26");
    const raw = path.join(previous, releaseManifestName);
    const legacy = JSON.parse(readFileSync(raw, "utf8"));
    delete legacy.sessionProtocol;
    writeFileSync(raw, JSON.stringify(legacy));
    const id = sha256File(raw);
    const active = path.join(store, "active.json");
    selectRelease(stable, store);
    cpSync(previous, path.join(store, id), { recursive: true });
    const selected = JSON.parse(readFileSync(active, "utf8"));
    const pointer = JSON.stringify({ current: selected.current, previous: id });
    writeFileSync(active, pointer);
    assert.throws(() => selectRelease(previous, store), { issue: "session" });
    assert.throws(() => selectRelease(null, store), { issue: "session" });
    assert.equal(readFileSync(active, "utf8"), pointer);
    assert.equal(activeRelease(store)?.version, "1.0.0");
    assert.equal(sha256File(path.join(store, id, releaseManifestName)), id);
});

test("a retired native bridge cannot be included in a newly generated package manifest", (context) => {
    const root = fixture(scratch(context), "1.0.0");
    const dist = path.join(root, "dist");
    writeFileSync(path.join(dist, "installer/todo-native-bridge.js"), "obsolete");
    assert.throws(() => versionManifest(dist, "1.0.0", releasePlatform()), { issue: "session" });
});

test("staging resumes a copy interrupted after the directory exchange only with exact release bytes", (context) => {
    const root = scratch(context);
    const deployment = fixture(root, "0.9.26");
    const candidate = fixture(root, "1.0.0");
    const store = path.join(deployment, "state/releases");
    const manifest = path.join(deployment, releaseManifestName);
    const original = sha256File(manifest);
    const staged = stageCopyInstaller(candidate, deployment);
    selectRelease(staged, store);
    const pending = path.join(store, `copy-${original}.json`);
    cpSync(path.join(candidate, releaseManifestName), pending);
    const deployed = path.join(deployment, "dist");
    writeFileSync(path.join(deployed, "runtime/main.js"), "unknown");
    assert.throws(() => stageCopyInstaller(candidate, deployment), { issue: "digest" });
    assert.equal(sha256File(manifest), original);
    cpSync(path.join(candidate, "dist"), deployed, { recursive: true });
    assert.equal(stageCopyInstaller(candidate, deployment), staged);
    assert.equal(sha256File(manifest), sha256File(path.join(staged, releaseManifestName)));
    assert.equal(verifyRelease(deployment).version, "1.0.0");
    assert.equal(stageCopyInstaller(candidate, deployment), staged);
});

test("the Linux copy installer promotes the selected files and retains the immutable release", {
    skip: process.platform !== "linux",
}, (context) => {
    const root = scratch(context);
    const deployment = fixture(root, "0.9.26");
    const candidate = fixture(root, "1.0.0");
    const store = path.join(deployment, "state/releases");
    const staged = stageCopyInstaller(candidate, deployment);
    assert.throws(() => replaceCopyInstaller(deployment), { issue: "noActive" });
    selectRelease(staged, store);
    rmSync(candidate, { recursive: true });
    replaceCopyInstaller(deployment);
    assert.equal(verifyRelease(deployment).version, "1.0.0");
    assert.equal(verifyRelease(staged).version, "1.0.0");
    replaceCopyInstaller(deployment);
    assert.equal(activeRelease(store)?.version, "1.0.0");
});

test("a session-only marker cannot bless a repackaged retired runtime", (context) => {
    const root = fixture(scratch(context), "1.0.0");
    const dist = path.join(root, "dist");
    for (const name of [
        "composer/contract.js",
        "extensions/todo/core.js",
        "extensions/session-authority/todo-store.js",
        "runtime/board/todo-composer.js",
        "runtime/board/composer-example.js",
        "runtime/board/composer-access.js",
        "ui/todo-run-settings.js",
    ]) {
        const file = path.join(dist, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, "obsolete");
        assert.throws(
            () => versionManifest(dist, "1.0.0", releasePlatform()),
            { issue: "session" },
            name,
        );
        rmSync(file);
    }
});

test("even a matching manifest cannot activate an incomplete window runtime", (context) => {
    const directory = scratch(context);
    for (const [index, file] of officialRuntime.entries()) {
        const version = `1.0.${index}`;
        const root = fixture(directory, version);
        const dist = path.join(root, "dist");
        rmSync(path.join(dist, file));
        writeFileSync(
            path.join(root, releaseManifestName),
            JSON.stringify(versionManifest(dist, version, releasePlatform())),
        );
        assert.throws(() => selectRelease(root, path.join(directory, "releases")), {
            issue: "missing",
        });
    }
    const root = fixture(directory, "2.0.0");
    const dist = path.join(root, "dist");
    rmSync(path.join(dist, "runtime/main.js"));
    writeFileSync(
        path.join(root, releaseManifestName),
        JSON.stringify(versionManifest(dist, "2.0.0", releasePlatform())),
    );
    assert.equal(verifyRelease(root).version, "2.0.0");
});

test("a session-only release cannot roll back the window controller or ledger protocol", (t) => {
    const root = scratch(t);
    const store = path.join(root, "releases");
    const selected = fixture(root, "2.0.0");
    selectRelease(selected, store);
    const old = fixture(root, "1.0.0");
    const file = path.join(old, releaseManifestName);
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    delete manifest.windowProtocol;
    writeFileSync(file, JSON.stringify(manifest));
    const before = readFileSync(path.join(store, "active.json"));
    assert.throws(() => selectRelease(old, store), { issue: "windowProtocol" });
    assert.deepEqual(readFileSync(path.join(store, "active.json")), before);
});
