import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { apply } from "./manage.mjs";

test("an unregistered start menu item is never replaced or removed", (t) => {
    const area = fs.mkdtempDisposableSync(join(tmpdir(), "installer-"));
    t.after(() => area.remove());
    const base = fs.realpathSync.native(area.path);
    const menu = join(base, "Programs");
    fs.mkdirSync(menu);
    const link = join(menu, "Codex 增强版.lnk");
    fs.writeFileSync(link, "other");
    const registry = { read: () => undefined };
    for (const action of ["install", "remove"]) {
        assert.throws(
            () => apply(action, "1.0.0", base, menu, registry, base),
            assert.AssertionError,
        );
        assert.equal(fs.readFileSync(link, "utf8"), "other");
        assert.deepEqual(fs.readdirSync(base), ["Programs"]);
    }
});

for (const [locale, other, expected, title] of [
    [
        "1033",
        "2052",
        ["Codex Enhancer.lnk", "Disable Codex Enhancer.lnk"],
        "Codex Enhancer (internal trial)",
    ],
    ["2052", "1033", ["Codex 增强版.lnk", "停用 Codex 增强版.lnk"], "Codex 增强版（内部试用）"],
])
    test(`the registered menu survives changes to the installer language (${locale})`, (t) => {
        const area = fs.mkdtempDisposableSync(join(tmpdir(), "installer-"));
        t.after(() => area.remove());
        const base = fs.realpathSync.native(area.path);
        const menu = join(base, "Programs");
        fs.mkdirSync(menu);
        const payload = join(base, "payload");
        fs.mkdirSync(join(payload, "runtime"), { recursive: true });
        fs.mkdirSync(join(payload, "dist/bin"), { recursive: true });
        for (const name of [
            "Start.exe",
            "Disable.exe",
            "Uninstall.exe",
            "runtime/node.exe",
            "dist/bin/codex-enhancer.js",
        ])
            fs.writeFileSync(join(payload, name), name);
        fs.writeFileSync(
            join(payload, "release.json"),
            JSON.stringify({ platform: "windows-x64", version: "1.0.0" }),
        );
        for (const name of ["start.lnk", "disable.lnk"]) fs.writeFileSync(join(base, name), name);
        let registered;
        const registry = {
            read: () => registered,
            write(_path, _version, owner, name) {
                assert.equal(name, title);
                registered = owner;
            },
            remove() {
                registered = undefined;
            },
        };
        const run = (action, language) =>
            apply(action, "1.0.0", base, menu, registry, base, language);
        run("install", locale);
        assert.deepEqual(fs.readdirSync(menu).sort(), expected);
        const files = expected.map((file) => fs.statSync(join(menu, file)).ino);
        run("install", other);
        assert.deepEqual(fs.readdirSync(menu).sort(), expected);
        assert.deepEqual(
            expected.map((file) => fs.statSync(join(menu, file)).ino),
            files,
        );
        run("remove", other);
        assert.deepEqual(fs.readdirSync(menu), []);
        assert.equal(registered, undefined);
        run("install", locale);
        fs.writeFileSync(join(base, "CodexEnhancer.Trial/start-menu.locale"), other);
        assert.throws(() => run("remove", other));
        assert.deepEqual(fs.readdirSync(menu).sort(), expected);
        assert.ok(registered);
    });
