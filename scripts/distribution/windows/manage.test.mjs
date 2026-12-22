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
