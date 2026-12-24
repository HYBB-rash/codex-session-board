import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { patchEntries, readEntry, sha256File, withArchive } from "./asar.js";
import { LINK_NAME, loaderStub, PATCH_VERSION } from "./constants.js";
import { releaseManifestPath, releasePlatform, versionManifest } from "./release/manifest.js";
import {
    activeRelease,
    releasePointer,
    selectRelease,
    stageCopyInstaller,
} from "./release/store.js";
import { createArchive } from "./test-support/archive.js";

const load = createRequire(__filename);
const fsModule = load("node:fs") as typeof fs;

function mockMacSigning(context: TestContext, compiled: string): void {
    const copies = load(path.join(compiled, "copy.js")) as typeof import("./copy.js");
    context.mock.method(copies, "backupMacMetadata", () => {});
    context.mock.method(copies, "assertMacMetadataAvailable", () => {});
    const applyCopyIdentifier: typeof copies.signPatchedCopy = (copy) => {
        if (copy.platform === "darwin") copies.setIsolatedMacBundleIdentifier(copy.appDir);
    };
    context.mock.method(copies, "signPatchedCopy", applyCopyIdentifier);
    context.mock.method(copies, "restoreMacMetadata", () => {});
}

function mockStockBuild(context: TestContext, compiled: string, archive: string) {
    if (process.platform === "darwin") {
        const signing = load(path.join(compiled, "mac/signing.js"));
        return context.mock.method(signing, "verifyOfficialCopy", () => "official");
    }
    const rpm = load(path.join(compiled, "official-rpm.js"));
    const empty = sha256File(path.join(path.dirname(archive), "codex"));
    const archiveSha256 = sha256File(archive);
    const rendererSha256 = sha256File(path.join(path.dirname(archive), "webview.asar"));
    return context.mock.method(rpm, "requireCompatibleBuild", () => ({
        archiveSha256,
        rendererSha256,
        binarySha256: empty,
        backendSha256: empty,
        launcherSha256: empty,
    }));
}

function fixture(context: TestContext) {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), "enhancer-install-"));
    const mac = process.platform === "darwin";
    const source = path.join(root, mac ? "Stock.app" : "stock");
    const resources = path.join(source, mac ? "Contents/Resources" : "resources");
    const state = path.join(root, "state");
    const copy = path.join(state, mac ? "Codex Enhancer.app" : "test-app");
    const archive = path.join(resources, "app.asar");
    const target = path.join(copy, path.relative(source, archive));
    const link = path.join(copy, mac ? "Contents/Resources" : "", LINK_NAME);
    const receipt = path.join(state, "install.json");
    const savedSource = process.env.CODEX_ENHANCER_SOURCE;
    process.env.CODEX_ENHANCER_SOURCE = source;
    context.after(() => {
        if (savedSource === undefined) delete process.env.CODEX_ENHANCER_SOURCE;
        else process.env.CODEX_ENHANCER_SOURCE = savedSource;
        fs.rmSync(root, { recursive: true, force: true });
    });
    fs.mkdirSync(resources, { recursive: true });
    if (mac) {
        fs.mkdirSync(path.join(source, "Contents/Frameworks"));
        fs.mkdirSync(path.join(source, "Contents/MacOS"));
        fs.writeFileSync(path.join(source, "Contents/MacOS/Synthetic"), "");
        fs.writeFileSync(
            path.join(source, "Contents/Info.plist"),
            '<?xml version="1.0"?><plist version="1.0"><dict>' +
                "<key>CFBundleExecutable</key><string>Synthetic</string>" +
                "<key>CFBundleIdentifier</key><string>local.enhancer-install-fixture</string>" +
                "<key>CFBundleShortVersionString</key><string>1.0</string></dict></plist>",
        );
    } else {
        fs.writeFileSync(path.join(source, "ChatGPT"), "");
        fs.writeFileSync(path.join(source, "codex-launcher"), "");
        fs.writeFileSync(path.join(resources, "codex"), "");
        createArchive(path.join(resources, "webview.asar"), []);
        fs.writeFileSync(path.join(source, "version"), "1.0");
        fs.writeFileSync(path.join(resources, "linux-package-metadata.json"), '{"version":"1.0"}');
        fs.writeFileSync(path.join(resources, "owl-electron-app.json"), "{}");
    }
    createArchive(archive, [
        { path: "package.json", data: Buffer.from('{"main":"main.js"}') },
        { path: "main.js", data: "globalThis.launches++;\n" },
        {
            path: "webview/assets/composer.js",
            data: "native.input();native.attach();native.send()",
        },
    ]);
    const compiled = path.join(root, "dist", "installer");
    fs.cpSync(path.dirname(__dirname), path.dirname(compiled), { recursive: true });
    const installer = load(path.join(compiled, "install.js")) as typeof import("./install.js");
    const uninstaller = load(path.join(compiled, "restore.js")) as typeof import("./restore.js");
    mockMacSigning(context, compiled);
    const stock = mockStockBuild(context, compiled, archive);
    return { ...installer, ...uninstaller, archive, link, receipt, state, target, stock };
}

function failReceiptRename(context: TestContext, receipt: string) {
    const rename = fsModule.renameSync;
    const failure = Object.assign(new Error("simulated receipt rename failure"), {
        code: "EACCES",
    });
    const failRename: typeof rename = (from, to) => {
        if (to === receipt) throw failure;
        rename(from, to);
    };
    const mock = context.mock.method(fsModule, "renameSync", failRename);
    return { failure, restore: () => mock.mock.restore() };
}

test("a failed first install restores the original archive and can be retried", (context) => {
    const app = fixture(context);
    const original = sha256File(app.archive);
    const fault = failReceiptRename(context, app.receipt);
    assert.throws(app.install, (error) => error === fault.failure);
    fault.restore();

    assert.equal(sha256File(app.archive), original);
    assert.equal(sha256File(app.target), original);
    assert.equal(fs.existsSync(app.link), false);
    assert.equal(app.readState(), null);
    assert.ok(fs.readdirSync(app.state).every((file) => !file.endsWith(".next")));

    const result = app.install();
    assert.equal(result.action, "patched");
    assert.equal(app.readState()?.status, "installed");
    assert.notEqual(sha256File(app.target), original);
    assert.equal(app.restore().archiveHash, original);
    assert.equal(app.install().action, "patched");
});

test("a failed loader upgrade restores the prior patched archive, link and receipt", (context) => {
    const app = fixture(context);
    const original = sha256File(app.archive);
    const initial = app.install().state;
    patchEntries(app.target, [
        ["main.js", (entry) => Buffer.concat([entry, Buffer.from("/* previous loader */\n")])],
    ]);
    const oldHash = sha256File(app.target);
    const link = JSON.parse(fs.readFileSync(app.link, "utf8")) as { patchVersion: string };
    link.patchVersion = "0.2.0";
    const oldLink = Buffer.from(JSON.stringify(link));
    fs.writeFileSync(app.link, oldLink);
    app.writeState({
        ...initial,
        patchVersion: link.patchVersion,
        files: { archive: { ...initial.files.archive, patchedSha256: oldHash } },
    });
    const oldReceipt = fs.readFileSync(app.receipt);

    const fault = failReceiptRename(context, app.receipt);
    assert.throws(app.install, (error) => error === fault.failure);
    fault.restore();
    assert.equal(sha256File(app.archive), original);
    assert.equal(sha256File(app.target), oldHash);
    assert.deepEqual(fs.readFileSync(app.link), oldLink);
    assert.deepEqual(fs.readFileSync(app.receipt), oldReceipt);

    assert.equal(app.install().state.patchVersion, PATCH_VERSION);
    assert.notEqual(sha256File(app.target), oldHash);
    assert.equal(app.install().action, "unchanged");
    assert.equal(app.restore().archiveHash, original);
});

test("copy receipts normalize optional fields and report the first invalid field", (context) => {
    const app = fixture(context);
    const installed = app.install().state;
    const mac = { originalCodeHash: "original", patchedCodeHash: "patched" };
    const removed = { ...installed, status: "removed", removedAt: "fixture", mac };
    const write = (receipt: unknown) => fs.writeFileSync(app.receipt, JSON.stringify(receipt));
    write({ ...removed, extra: true, source: { ...removed.source, extra: false } });
    assert.deepEqual(app.readState(), removed);

    write({ ...installed, patchVersion: 1, source: null, files: null });
    assert.throws(app.readState, { issue: "object", field: "files" });

    const badMac = { ...mac, bootedAt: false };
    write({ ...installed, loader: { ...installed.loader, runtime: 0 }, mac: badMac });
    assert.throws(app.readState, { issue: "string", field: "loader.runtime" });

    write({ ...installed, target: { ...installed.target, path: "/wrong" }, mac: badMac });
    assert.throws(app.readState, { issue: "string", field: "mac.bootedAt" });
});

test("a fresh copy starts the stock program once and preserves the native composer", (context) => {
    const app = fixture(context);
    const original = sha256File(app.archive);
    const startup = (file: string) =>
        withArchive(file, (archive) => readEntry(archive, "main.js").toString());
    const composer = (file: string) =>
        withArchive(file, (archive) => readEntry(archive, "webview/assets/composer.js"));
    assert.equal(app.install().action, "patched");
    assert.equal(app.install().action, "unchanged");
    assert.equal(startup(app.target), loaderStub() + startup(app.archive));
    assert.deepEqual(composer(app.target), composer(app.archive));
    const runtime = app.readState()?.loader.runtime;
    assert.ok(runtime);
    const loaded: string[] = [];
    const sandbox = {
        launches: 0,
        process: { platform: process.platform, resourcesPath: path.dirname(app.target) },
        require: (name: string) =>
            name === "path" ? path : name === "fs" ? fs : loaded.push(name),
    };
    runInNewContext(startup(app.archive), sandbox);
    assert.deepEqual(loaded, []);
    assert.equal(sandbox.launches, 1);
    runInNewContext(startup(app.target), sandbox);
    assert.deepEqual(loaded, [runtime]);
    assert.equal(sandbox.launches, 2);
    assert.equal(app.restore().archiveHash, original);
    assert.equal(sha256File(app.archive), original);
});

test("a 0.4.3 copy drops the legacy renderer by rebuilding only from the verified backup", (context) => {
    const app = fixture(context);
    const { state } = app.install();
    const fresh = sha256File(app.target);
    createArchive(app.target, [
        { path: "package.json", data: '{"main":"main.js"}' },
        { path: "main.js", data: loaderStub() + "legacy();" },
        { path: "codex-enhancer-todo/boot.js", data: "legacy()" },
    ]);
    const patchedSha256 = sha256File(app.target);
    const old = {
        ...state,
        patchVersion: "0.4.3",
        files: { archive: { ...state.files.archive, patchedSha256 } },
    };
    app.writeState(old);
    const backup = state.backup.archive;
    fs.renameSync(backup, `${backup}.absent`);
    assert.throws(app.install, { code: "ENOENT" });
    assert.equal(sha256File(app.target), patchedSha256);
    fs.writeFileSync(backup, "changed");
    assert.throws(app.install, { issue: "checksum" });
    assert.deepEqual(app.readState(), old);
    assert.equal(sha256File(app.target), patchedSha256);
    fs.renameSync(`${backup}.absent`, backup);
    assert.equal(app.install().action, "patched");
    assert.equal(sha256File(app.target), fresh);
    assert.equal(app.install().action, "unchanged");
    assert.equal(app.restore().archiveHash, sha256File(app.archive));
});

test("an unverified original or replaced installation cannot be patched over", (context) => {
    const app = fixture(context);
    const { state } = app.install();
    app.writeState({ ...state, patchVersion: "0.4.3" });
    const unknown = new Error("unknown build");
    app.stock.mock.mockImplementation(() => {
        throw unknown;
    });
    assert.throws(app.install, (error) => error === unknown);
    assert.equal(sha256File(app.target), state.files.archive.patchedSha256);
    fs.copyFileSync(app.archive, app.target);
    assert.throws(app.install, { issue: "changed" });
    assert.equal(sha256File(app.target), state.files.archive.originalSha256);
});

test("a staged installer replaces a legacy copy without running its old updater", (context) => {
    const app = fixture(context);
    const installed = app.install().state;
    app.writeState({ ...installed, patchVersion: "0.4.3" });
    const home = path.dirname(app.state);
    const previous = versionManifest(path.join(home, "dist"), "0.9.26", releasePlatform());
    delete previous.sessionProtocol;
    fs.writeFileSync(releaseManifestPath(home), JSON.stringify(previous));
    const candidate = path.join(home, "candidate");
    fs.cpSync(path.join(home, "dist"), path.join(candidate, "dist"), { recursive: true });
    const manifest = versionManifest(path.join(candidate, "dist"), "1.0.0", releasePlatform());
    fs.writeFileSync(releaseManifestPath(candidate), JSON.stringify(manifest));
    const store = path.join(home, "state/releases");
    const current = sha256File(releaseManifestPath(home));
    const prior = path.join(store, current);
    fs.cpSync(path.join(home, "dist"), path.join(prior, "dist"), { recursive: true });
    fs.copyFileSync(releaseManifestPath(home), releaseManifestPath(prior));
    fs.writeFileSync(path.join(store, "active.json"), JSON.stringify({ current, previous: null }));
    const stage = stageCopyInstaller(candidate, home);
    assert.equal(releasePointer(store)?.current, current);
    const compiled = path.join(stage, "dist/installer");
    mockMacSigning(context, compiled);
    mockStockBuild(context, compiled, app.archive);
    const installer = load(path.join(compiled, "install.js")) as typeof import("./install.js");
    assert.equal(installer.install().action, "patched");
    assert.equal(activeRelease(store)?.version, "1.0.0");
    assert.equal(selectRelease(stage, store).version, "1.0.0");
    assert.equal(releasePointer(store)?.previous, current);
    assert.throws(() => selectRelease(null, store), { issue: "session" });
    assert.equal(app.restore().archiveHash, sha256File(app.archive));
});

test("a changed Linux renderer blocks first installation before any startup alteration", {
    skip: process.platform !== "linux",
}, (context) => {
    const app = fixture(context);
    const original = sha256File(app.archive);
    const renderer = path.join(path.dirname(app.archive), "webview.asar");
    createArchive(renderer, [{ path: "other.js", data: "changed()" }]);
    assert.throws(app.install, { issue: "rpm" });
    assert.equal(sha256File(app.target), original);
    assert.equal(sha256File(app.archive), original);
    assert.equal(app.readState(), null);
    assert.equal(fs.existsSync(app.link), false);
});
