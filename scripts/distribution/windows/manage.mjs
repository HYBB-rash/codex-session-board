import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { join, resolve } from "node:path";

const menuEntries = ["Codex 增强版.lnk", "停用 Codex 增强版.lnk"];
const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\CodexEnhancer.Trial";

function registrations(system) {
    const run = (...args) =>
        execFileSync(join(system, "reg.exe"), args, {
            windowsHide: true,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        });
    const drop = (name) => run("delete", key, "/v", name, "/f");
    const fields = (root = "", version, owner) => ({
        Owner: owner,
        DisplayName: "Codex 增强版（内部试用）",
        InstallLocation: root,
        UninstallString: `"${join(root, "Uninstall.exe")}"`,
        DisplayVersion: version,
    });
    return {
        read() {
            try {
                const data = run("query", key).replaceAll("\0", "");
                const owner = /(?:^|[\r\n])\s*Owner\s+REG_SZ\s+([a-f0-9]{64})\s/.exec(data);
                assert(owner);
                return owner[1];
            } catch (error) {
                if (error.status !== 1) throw error;
                return undefined;
            }
        },
        write(root, version, owner) {
            const written = [];
            try {
                for (const [name, value] of Object.entries(fields(root, version, owner))) {
                    run("add", key, "/v", name, "/d", value, "/f");
                    written.push(name);
                }
            } catch (error) {
                for (const name of written.reverse()) drop(name);
                throw error;
            }
        },
        remove() {
            for (const name of Object.keys(fields()).reverse()) drop(name);
        },
    };
}

function inspect(file, directory) {
    const info = fs.lstatSync(file, { bigint: true });
    assert(directory ? info.isDirectory() : info.isFile() && info.nlink === 1n);
    assert.equal(fs.realpathSync.native(file), file);
    return [info.dev, info.ino, directory ? "dir" : info.birthtimeNs].join(":");
}

function digest(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

function fileIdentity(path) {
    const identity = inspect(path, false);
    const hash = digest(fs.readFileSync(path));
    assert.equal(inspect(path, false), identity);
    return [identity, hash];
}

function inventory(root, directory = "") {
    const path = join(root, directory);
    const identity = inspect(path, true);
    const entries = [];
    for (const name of fs.readdirSync(path).sort()) {
        const relative = join(directory, name);
        const file = join(root, relative);
        if (fs.lstatSync(file).isDirectory()) entries.push(...inventory(root, relative));
        else entries.push([relative, ...fileIdentity(file)]);
    }
    entries.push([directory, identity]);
    return entries;
}

function discard(root, entries) {
    assert.deepEqual(inventory(root), entries);
    for (const [relative, identity, hash] of entries) {
        const path = join(root, relative);
        if (hash) {
            assert.deepEqual(fileIdentity(path), [identity, hash]);
            fs.unlinkSync(path);
        } else {
            assert.equal(inspect(path, true), identity);
            fs.rmdirSync(path);
        }
    }
}

function fingerprint(entries, links) {
    return digest(JSON.stringify([entries, links.map(fileIdentity)]));
}

function release(root) {
    const info = JSON.parse(fs.readFileSync(join(root, "release.json"), "utf8"));
    assert.equal(info.platform, "windows-x64");
    assert.match(info.version, /^\d+\.\d+\.\d+$/);
    return info.version;
}

function checkCurrent(root, links, owner, version, install) {
    if (!owner) {
        assert(install);
        for (const file of [root, ...links]) assert(!fs.lstatSync(file, { throwIfNoEntry: false }));
        return;
    }
    const entries = inventory(root);
    assert.equal(fingerprint(entries, links), owner);
    const prior = release(root);
    if (install) assert(prior.localeCompare(version, "en", { numeric: true }) <= 0);
    else assert.equal(prior, version);
    fs.closeSync(fs.openSync(join(root, "runtime", "node.exe"), fs.constants.O_WRONLY));
    return { entries, prior };
}

function stage(bundle, next, version) {
    fs.cpSync(join(bundle, "payload"), next, { recursive: true, force: false, errorOnExist: true });
    assert.equal(release(next), version);
    for (const file of [
        "Start.exe",
        "Disable.exe",
        "Uninstall.exe",
        "runtime/node.exe",
        "dist/bin/codex-enhancer.js",
    ])
        inspect(join(next, file), false);
    return inventory(next);
}

function dispose(retired, previous, hiddenLinks, owner) {
    if (previous) discard(retired, previous.entries);
    if (hiddenLinks) {
        assert.equal(fingerprint(previous.entries, hiddenLinks), owner);
        for (const file of hiddenLinks) fs.unlinkSync(file);
    }
}

function publishLinks(bundle, links, undo) {
    for (const [index, name] of ["start.lnk", "disable.lnk"].entries()) {
        const file = links[index];
        fs.copyFileSync(join(bundle, name), file, fs.constants.COPYFILE_EXCL);
        const key = fileIdentity(file);
        undo.push(() => {
            assert.deepEqual(fileIdentity(file), key);
            fs.unlinkSync(file);
        });
    }
}

export function apply(action, version, local, menu, registry, bundle) {
    assert(action === "install" || action === "remove");
    const install = action === "install";
    inspect(local, true);
    inspect(menu, true);
    const root = join(local, "CodexEnhancer.Trial");
    const links = menuEntries.map((name) => join(menu, name));
    const owner = registry.read();
    const previous = checkCurrent(root, links, owner, version, install);
    const work = fs.mkdtempSync(join(local, "CodexEnhancer.change-"));
    const retired = join(work, "previous");
    const next = join(work, "next");
    const undo = [];
    const hiddenLinks = [join(work, "start"), join(work, "disable")];
    function move(from, to) {
        assert(!fs.lstatSync(to, { throwIfNoEntry: false }));
        fs.renameSync(from, to);
        undo.push(() => {
            assert(!fs.lstatSync(from, { throwIfNoEntry: false }));
            fs.renameSync(to, from);
        });
    }
    const pending = install ? stage(bundle, next, version) : undefined;
    function publish() {
        move(next, root);
        if (!previous) publishLinks(bundle, links, undo);
        assert.deepEqual(inventory(root), pending);
        if (previous) assert.equal(fingerprint(previous.entries, links), owner);
        registry.write(root, version, fingerprint(pending, links));
    }
    try {
        if (previous) move(root, retired);
        if (install) publish();
        else {
            for (const [i, file] of links.entries()) move(file, hiddenLinks[i]);
            assert.equal(fingerprint(previous.entries, hiddenLinks), owner);
            registry.remove();
        }
    } catch (error) {
        for (const recover of undo.reverse()) recover();
        if (previous) registry.write(root, previous.prior, owner);
        if (pending) discard(next, pending);
        fs.rmdirSync(work);
        throw error;
    }
    dispose(retired, previous, install ? undefined : hiddenLinks, owner);
    fs.rmdirSync(work);
}

if (import.meta.main) {
    const [action, version, local, menu, system] = process.argv.slice(2);
    for (const path of [local, menu, system]) {
        assert.match(path, /^[a-z]:\\/i);
        assert.equal(resolve(path), path);
    }
    apply(action, version, local, menu, registrations(system), import.meta.dirname);
}
