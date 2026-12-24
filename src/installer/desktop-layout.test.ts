import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { desktopStateRoot, packagedNode } from "./desktop-layout.js";

test("installed programs keep per-user state and logs outside the immutable release", () => {
    const home = path.resolve("owner");
    assert.equal(
        desktopStateRoot("linux", home, { XDG_DATA_HOME: "relative" }),
        path.join(home, ".local/share/codex-enhancer/official"),
    );
    const xdg = path.resolve("user data");
    assert.equal(
        desktopStateRoot("linux", home, { XDG_DATA_HOME: xdg }),
        path.join(xdg, "codex-enhancer/official"),
    );
    assert.equal(
        desktopStateRoot("darwin", home),
        path.join(home, "Library/Application Support/Codex Enhancer"),
    );
    assert.equal(
        desktopStateRoot("win32", home, { LOCALAPPDATA: "C:\\Local" }),
        "C:\\Local\\CodexEnhancer",
    );
    for (const value of [undefined, "C:relative", "\\\\server\\share"]) {
        assert.throws(() => desktopStateRoot("win32", home, { LOCALAPPDATA: value }), {
            issue: "privateData",
        });
    }
});

test("the bundled Node path follows the platform layout, never the search path", () => {
    const root = path.resolve("app/Contents/Resources/payload");
    assert.equal(packagedNode(root, "darwin"), path.resolve("app/Contents/MacOS/node"));
    assert.equal(packagedNode(root, "linux"), path.join(root, "runtime/node"));
    assert.equal(packagedNode(root, "win32"), path.join(root, "runtime/node.exe"));
});
