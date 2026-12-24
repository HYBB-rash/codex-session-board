import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { desktopAssets, verifyDesktopFiles, verifyPrivateNode } from "./desktop.js";
import { officialRuntime, releaseManifestPath, versionManifest } from "./manifest.js";

function payload(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "installed-payload-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dist = join(root, "dist");
    for (const name of [
        ...officialRuntime.filter((file) => !file.endsWith("windows-shortcut.js")),
        ...desktopAssets.map((file) => `board-assets/${file}`),
        "bin/window-controller.js",
    ]) {
        const file = join(dist, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, name);
    }
    const manifest = versionManifest(dist, "1.0.0", "linux-x86_64");
    const publish = (change = {}) =>
        writeFileSync(releaseManifestPath(root), JSON.stringify({ ...manifest, ...change }));
    publish();
    return { root, dist, publish };
}

test("consumer installation verifies the platform, protocols, runtime and installed assets", (t) => {
    const { root, dist, publish } = payload(t);
    const verify = () => verifyDesktopFiles(root, "linux-x86_64");
    assert.equal(verify().version, "1.0.0");
    assert.throws(() => verifyPrivateNode(join(dist, "bin/codex-enhancer.js")), {
        issue: "runtime",
    });
    assert.throws(() => verifyDesktopFiles(root, "windows-x64"), { issue: "desktopPlatform" });
    publish({ windowProtocol: 1 });
    assert.throws(verify, { issue: "desktopManifest" });
    publish({ platform: "macos-arm64" });
    assert.throws(() => verifyDesktopFiles(root, "macos-arm64"), { issue: "desktopIncomplete" });
    publish();
    writeFileSync(join(dist, "official/inject.js"), "altered");
    assert.throws(verify, { issue: "desktopManifest" });
});
