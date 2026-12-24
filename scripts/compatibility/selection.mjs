import assert from "node:assert/strict";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { json } from "./evidence.mjs";
import { regular, sha256 } from "./workspace.mjs";

const { linuxDesktopEntry, previousLinuxDesktopEntry } = createRequire(import.meta.url)(
    "../../src/installer/official/linux-entry.ts",
);

function hash(file) {
    const { uid, mode } = regular(file);
    assert.equal(uid, process.getuid());
    assert(!(mode & 0o022));
    return sha256(readFileSync(file));
}

function tree(root, relative = "") {
    const dir = join(root, relative);
    assert.equal(realpathSync(dir), dir);
    return readdirSync(dir).flatMap((name) => {
        const path = join(relative, name);
        const item = join(root, path);
        return lstatSync(item).isDirectory() ? tree(root, path) : [{ path, sha256: hash(item) }];
    });
}

function verify(store, id) {
    assert.match(id, /^[0-9a-f]{64}$/);
    const dir = join(store, id);
    const file = join(dir, "release.json");
    assert.equal(hash(file), id);
    const { version, platform, files } = json(file);
    assert.equal(platform, "linux-x86_64");
    const required = ["bin/codex-enhancer.js", "installer/official/linux-command.js"];
    assert(
        required.every((file) => files.some((item) => item.path === file)),
        "missing launcher runtime",
    );
    const sort = (a, b) => a.path.localeCompare(b.path);
    assert.deepEqual(
        tree(join(dir, "dist")).sort(sort),
        files.sort(sort),
        "selected files changed",
    );
    assert.equal(hash(file), id);
    return version;
}

function dataHome(base) {
    return (
        base ||
        (isAbsolute(process.env.XDG_DATA_HOME ?? "")
            ? process.env.XDG_DATA_HOME
            : join(homedir(), ".local/share"))
    );
}

export function installationStore(base) {
    const data = dataHome(base);
    return join(data, "codex-enhancer/official/state/releases");
}

export function selectedFiles(installed, base) {
    const store = installationStore(base);
    const pointer = join(store, "active.json");
    const desktop = join(dataHome(base), "applications/codex-enhancer.desktop");
    if (installed.status === "not-installed") {
        for (const file of [pointer, desktop])
            assert(!lstatSync(file, { throwIfNoEntry: false }), "installation state changed");
        return { status: "not-installed" };
    }
    assert(["admitted", "launcher-blocked"].includes(installed.status));
    const pointerSha256 = hash(pointer);
    const desktopSha256 = hash(desktop);
    const { current } = json(pointer);
    assert.equal(current, installed.release, "selected release changed");
    assert.equal(verify(store, current), installed.version);
    const lines = readFileSync(desktop, "utf8").split("\n");
    const entries = lines.filter((line) => line.startsWith("Exec="));
    assert.equal(entries.length, 1);
    const entry =
        /\/releases\/([a-f0-9]{64})\/dist\/bin\/codex-enhancer\.js" official desktop start$/.exec(
            entries[0],
        )?.[1];
    const entryVersion = entry === current ? installed.version : verify(store, entry);
    assert.match(entryVersion, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
    const path = join(store, entry, "dist/bin/codex-enhancer.js");
    const contents = lines.join("\n");
    assert(
        contents === linuxDesktopEntry(path) || contents === previousLinuxDesktopEntry(path),
        "desktop launcher changed",
    );
    assert.equal(hash(pointer), pointerSha256);
    assert.equal(hash(desktop), desktopSha256);
    return { pointerSha256, desktopSha256, entry, entryVersion };
}
