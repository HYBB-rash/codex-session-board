import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { json } from "./evidence.mjs";
import { regular, sha256 } from "./workspace.mjs";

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

function desktopEntry(lines) {
    assert.equal(lines[0], "[Desktop Entry]");
    const seen = new Set();
    const allowed = [
        "X-CodexEnhancer-Managed",
        "Type",
        "Name",
        "Exec",
        "Icon",
        "Terminal",
        "StartupNotify",
        "StartupWMClass",
        "Categories",
    ];
    for (const line of lines.slice(1)) {
        if (!line) continue;
        const key = line.split("=")[0];
        assert(allowed.includes(key) && !seen.has(key), "unexpected desktop directive");
        seen.add(key);
    }
    assert(lines.includes("Type=Application") && lines.includes("X-CodexEnhancer-Managed=true"));
    assert(lines.some((line) => line.startsWith("Name=") && line.length > 5));
}

export function selectedFiles(installed, base) {
    const store = installationStore(base);
    const pointer = join(store, "active.json");
    const desktop = join(dataHome(base), "applications/codex-enhancer.desktop");
    if (installed.status === "not-installed") {
        assert(!existsSync(pointer) && !existsSync(desktop), "installation state changed");
        return { status: "not-installed" };
    }
    assert(["admitted", "launcher-blocked"].includes(installed.status));
    const pointerSha256 = hash(pointer);
    const desktopSha256 = hash(desktop);
    const { current } = json(pointer);
    assert.equal(current, installed.release, "selected release changed");
    assert.equal(verify(store, current), installed.version);
    const lines = readFileSync(desktop, "utf8").split("\n");
    desktopEntry(lines);
    const entries = lines.filter((line) => line.startsWith("Exec="));
    assert.equal(entries.length, 1);
    const entry =
        /\/releases\/([a-f0-9]{64})\/dist\/bin\/codex-enhancer\.js" official desktop start$/.exec(
            entries[0],
        )?.[1];
    const entryVersion = entry === current ? installed.version : verify(store, entry);
    assert.match(entryVersion, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
    const path = join(store, entry, "dist/bin/codex-enhancer.js");
    assert.equal(
        entries[0],
        `Exec="${process.execPath}" "${path}" official desktop start`,
        "desktop launcher changed",
    );
    assert.equal(hash(pointer), pointerSha256);
    assert.equal(hash(desktop), desktopSha256);
    return { pointerSha256, desktopSha256, entry, entryVersion };
}
