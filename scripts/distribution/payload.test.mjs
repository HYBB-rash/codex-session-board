import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
    appendFileSync,
    constants,
    copyFileSync,
    mkdirSync,
    mkdtempDisposableSync,
    realpathSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { packagedNode } from "../../dist/installer/desktop-layout.js";
import { sha256 } from "../../dist/installer/file-hash.js";
import {
    releaseManifestPath,
    releasePlatform,
    verifyRelease,
    versionManifest,
} from "../../dist/installer/release/manifest.js";
import { stageDesktopCode } from "./payload.mjs";

test("the installed board service authenticates the exact desktop payload independently of the engineering archive", async (t) => {
    const area = mkdtempDisposableSync(join(tmpdir(), "desktop-identity-"));
    t.after(() => area.remove());
    const root = join(realpathSync.native(area.path), "Contents/Resources/payload");
    const dist = await stageDesktopCode(root);
    const node = packagedNode(root);
    mkdirSync(dirname(node), { recursive: true });
    copyFileSync(process.execPath, node, constants.COPYFILE_FICLONE);
    const platform = releasePlatform();
    if (platform === "macos-arm64")
        writeFileSync(join(dist, "installer/official/mac-listener-arm64"), "layout test");
    const manifest = versionManifest(dist, "1.0.0", platform);
    const file = releaseManifestPath(root);
    writeFileSync(file, JSON.stringify(manifest));
    assert.throws(() => verifyRelease(root), /windows-shortcut/);
    assert.ok(
        !manifest.files.some(({ path }) =>
            /(?:\.test\.js|\.map|fixture|^bin\/installed)/.test(path),
        ),
    );
    const identify = () =>
        execFileSync(
            node,
            [
                "--no-global-search-paths",
                "-e",
                'try { console.log(require("./compat/service/identity.js").serviceBuild()) } catch (error) { if (error.issue === "desktopManifest") process.exit(74); throw error }',
            ],
            { cwd: dist, encoding: "utf8", stdio: "pipe" },
        ).trim();
    assert.equal(identify(), sha256(JSON.stringify(manifest)));
    for (const [locale, expected] of [
        ["en-US", "Cancel"],
        ["zh-CN", "取消"],
    ]) {
        const button = execFileSync(
            node,
            [
                "--no-global-search-paths",
                "-e",
                'require("./i18n/command/initialize.js"); console.log(require("./i18n/command/desktop.js").desktopText("cancel"))',
            ],
            {
                cwd: dist,
                encoding: "utf8",
                env: { ...process.env, CODEX_ENHANCER_LANGUAGE: locale },
            },
        );
        assert.equal(button.trim(), expected);
    }
    appendFileSync(join(dist, "official/inject.js"), "altered");
    assert.throws(identify, { status: 74, stdout: "" });
    unlinkSync(file);
    assert.throws(identify, /ENOENT/);
});
