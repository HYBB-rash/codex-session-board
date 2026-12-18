import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    closeSync,
    constants,
    fstatSync,
    lstatSync,
    openSync,
    readdirSync,
    readSync,
    realpathSync,
} from "node:fs";
import { join, normalize } from "node:path";
import { json } from "./evidence.mjs";
import { fileHash } from "./official.mjs";
import { sha256 } from "./workspace.mjs";

const prefix = "/usr/lib/chatgpt";
const roles = {
    binarySha256: "ChatGPT",
    launcherSha256: "codex-launcher",
    backendSha256: "resources/codex",
    archiveSha256: "resources/app.asar",
    rendererSha256: "resources/webview.asar",
};
const query =
    "%{FILEDIGESTALGO}\n[%{FILENAMES}\t%{FILEMODES}\t%{FILEUSERNAME}\t%{FILEGROUPNAME}\t%{FILEDIGESTS}\t%{FILELINKTOS}\t%{FILECAPS}\n]";

function row(line) {
    const [path, mode, user, group, digest, link, caps, ...extra] = line.split("\t");
    assert.equal(extra.length, 0);
    assert.equal(normalize(path), path);
    assert(path.startsWith("/") && !path.endsWith("/") && !/\p{Cc}/u.test(path));
    assert.equal(user, "root");
    assert.equal(group, "root");
    assert.equal(caps, "(none)");
    if (path === "/usr/bin/chatgpt") {
        assert.equal(link, "../lib/chatgpt/codex-launcher");
        assert.equal(mode, "41471");
        return { path, mode: Number(mode), digest };
    }
    assert.equal(link, "");
    assert(["16877", "33188", "33261"].includes(mode), `unsafe file mode: ${path}`);
    if (mode === "16877") assert.equal(digest, "");
    else assert.match(digest, /^[a-f0-9]{64}$/);
    return { path, mode: Number(mode), digest };
}

export function inventory(list, version) {
    const [algorithm, ...lines] = list.trimEnd().split("\n");
    assert.equal(algorithm, "8", "RPM must carry SHA-256 file digests");
    const items = lines.map(row);
    assert.equal(new Set(items.map((x) => x.path)).size, items.length, "duplicate RPM file");
    const files = new Map();
    for (const { path, mode, digest } of items) {
        if (path === prefix || path.startsWith(`${prefix}/`))
            files.set(path.slice(prefix.length + 1), { mode, digest });
        else
            assert(
                /^\/(?:etc\/(?:apparmor\.d|pki\/rpm-gpg|yum\.repos\.d)\/|usr\/(?:bin\/chatgpt$|share\/))/.test(
                    path,
                ),
                `unexpected system path: ${path}`,
            );
    }
    assert.equal(files.get("")?.mode, 0o40755);
    const expected = { version };
    for (const [key, name] of Object.entries(roles)) {
        const file = files.get(name);
        assert.equal(file?.mode, name.endsWith(".asar") ? 0o100644 : 0o100755, name);
        expected[key] = file.digest;
    }
    for (const name of [
        "resources/linux-package-metadata.json",
        "resources/owl-electron-app.json",
        "version",
    ])
        assert(files.get(name)?.digest, `missing packaged metadata: ${name}`);
    return { files, receipt: { expected, entries: files.size, inventorySha256: sha256(list) } };
}

export function signedInventory(pkg, identity) {
    assert.equal(fileHash(pkg), identity.rpmSha256);
    const text = execFileSync("/usr/bin/rpm", ["-qp", "--qf", query, pkg], {
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        encoding: "utf8",
        timeout: 30000,
        maxBuffer: 8 * 1024 * 1024,
    });
    const result = inventory(text, identity.version);
    assert.equal(fileHash(pkg), identity.rpmSha256);
    return result;
}

function regularDigest(file, info, buffer, native) {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        const stat = fstatSync(fd);
        assert(
            stat.isFile() && stat.nlink === 1 && stat.dev === info.dev && stat.ino === info.ino,
            file,
        );
        if (native) {
            assert.equal(readSync(fd, buffer, 0, 20, 0), 20);
            assert.equal(buffer.subarray(0, 7).toString("hex"), "7f454c46020101", "expected ELF64");
            assert.equal(buffer.readUInt16LE(18), 62, "expected x86_64");
        }
        const hash = createHash("sha256");
        for (;;) {
            const size = readSync(fd, buffer);
            if (!size) break;
            hash.update(buffer.subarray(0, size));
        }
        return hash.digest("hex");
    } finally {
        closeSync(fd);
    }
}

export function checkTree(app, { files, receipt }, uid = process.getuid()) {
    assert.equal(realpathSync(app), app);
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    const unseen = new Set(files.keys());
    function visit(name) {
        const file = join(app, name);
        assert(unseen.delete(name), `unexpected RPM resource: ${name}`);
        const { mode, digest } = files.get(name);
        const actual = lstatSync(file);
        assert.equal(actual.uid, uid, `foreign owner: ${name}`);
        assert.equal(actual.gid, uid === 0 ? 0 : process.getgid(), `foreign group: ${name}`);
        assert.equal(actual.mode, mode, `changed mode: ${name}`);
        if (actual.isDirectory()) {
            for (const child of readdirSync(file)) visit(join(name, child));
        } else
            assert.equal(
                regularDigest(
                    file,
                    actual,
                    buffer,
                    name === "ChatGPT" || name === "resources/codex",
                ),
                digest,
                `changed RPM file: ${name}`,
            );
    }
    visit("");
    assert.equal(unseen.size, 0, `missing RPM file: ${unseen.values().next().value}`);
    const meta = json(join(app, "resources/linux-package-metadata.json"));
    assert.equal(meta.codexAppBrand, "chatgpt");
    assert.equal(meta.codexBuildFlavor, "prod");
    assert.equal(meta.version, receipt.expected.version);
    const runtime = json(join(app, "resources/owl-electron-app.json"));
    assert.equal(runtime.runtimeName, "owl");
    assert.match(runtime.runtimeArchiveSha, /^[\da-f]{64}$/);
    return receipt;
}
