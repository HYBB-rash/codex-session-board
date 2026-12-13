import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import * as vm from "node:vm";
import {
    type AsarNode,
    integrityFor,
    patchEntries,
    readEntry,
    sha256ArchiveHeader,
    sha256File,
    withArchive,
} from "./asar.js";
import { loaderStub } from "./constants.js";
import { patchStartupArchive } from "./startup-archive.js";
import { createArchive } from "./test-support/archive.js";

function fileIntegrityHash(node: AsarNode, entryPath: string): string {
    if ("files" in node || node.integrity === undefined) {
        throw new Error(`asar entry has no integrity: ${entryPath}`);
    }
    return node.integrity.hash;
}

test("loader stub is valid JavaScript before the original program", () => {
    const script = new vm.Script(`${loaderStub()}(() => {})\n`);
    assert.equal(typeof script, "object");
});

test("archive round trip and patch keep the untouched file", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-enhancer-asar-"));
    const archivePath = path.join(directory, "app.asar");
    const entry = Buffer.from("(() => { globalThis.started = true; })();\n");
    const manifest = Buffer.from('{"main":"main.js"}\n');
    createArchive(archivePath, [
        { path: "package.json", data: manifest },
        { path: "main.js", data: entry },
    ]);
    const bytes = fs.readFileSync(archivePath);
    const headerSize = bytes.readUInt32LE(12);
    const expected = createHash("sha256")
        .update(bytes.subarray(16, 16 + headerSize))
        .digest("hex");
    assert.equal(sha256ArchiveHeader(archivePath), expected);

    withArchive(archivePath, (before) => {
        assert.deepEqual(readEntry(before, "package.json"), manifest);
        assert.deepEqual(readEntry(before, "main.js"), entry);
        const mainNode = before.header.files["main.js"];
        if (mainNode === undefined) throw new Error("main.js is missing from the archive header");
        assert.equal(integrityFor(entry).hash, fileIntegrityHash(mainNode, "main.js"));
    });

    const stub = Buffer.from("/*patched*/\n");
    const [result] = patchEntries(archivePath, [
        ["main.js", (current) => Buffer.concat([stub, current])],
    ]);
    assert.notEqual(result, undefined);

    withArchive(archivePath, (after) => {
        assert.deepEqual(readEntry(after, "package.json"), manifest);
        const patched = readEntry(after, "main.js");
        assert.deepEqual(patched.subarray(0, stub.length), stub);
        assert.deepEqual(patched.subarray(stub.length), entry);
        const mainNode = after.header.files["main.js"];
        if (mainNode === undefined) throw new Error("main.js is missing from the archive header");
        assert.equal(fileIntegrityHash(mainNode, "main.js"), integrityFor(patched).hash);
    });
    fs.rmSync(directory, { recursive: true, force: true });
});

test("renderer archive patches publish together after every transform succeeds", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-enhancer-asar-"));
    const archivePath = path.join(directory, "app.asar");
    const entries = [
        { path: "webview/first.js", data: "first" },
        { path: "webview/second.js", data: "second" },
    ];
    try {
        createArchive(archivePath, entries);
        const stock = fs.readFileSync(archivePath);
        const append = (current: Buffer) => Buffer.from(`${current};patched`);
        assert.throws(
            () =>
                patchEntries(archivePath, [
                    ["webview/first.js", append],
                    ["webview/missing.js", append],
                ]),
            /missing\.js/,
        );
        assert.deepEqual(fs.readFileSync(archivePath), stock);
        assert.deepEqual(
            patchEntries(
                archivePath,
                entries.map(({ path: entry }) => [entry, append] as const),
            ).map((result) => result !== undefined),
            [true, true],
        );
        withArchive(archivePath, (archive) => {
            for (const { path: entry, data } of entries)
                assert.equal(readEntry(archive, entry).toString(), `${data};patched`);
        });
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("the startup patch and added renderer assets are published in one archive", (context) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-enhancer-asar-"));
    context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const archivePath = path.join(directory, "app.asar");
    createArchive(archivePath, [{ path: "main.js", data: "start()" }]);
    const stock = fs.readFileSync(archivePath);
    const startup = Buffer.from("startPatched()");
    const change = [["main.js", () => startup]] as const;
    assert.throws(
        () =>
            patchEntries(archivePath, change, {
                name: "main.js",
                files: new Map([["boot.js", Buffer.from("boot()")]]),
            }),
        /cannot be added/,
    );
    assert.deepEqual(fs.readFileSync(archivePath), stock);

    const files = new Map([
        ["boot.js", Buffer.from("boot()")],
        ["composer.js", Buffer.from("composer()")],
    ]);
    patchEntries(archivePath, change, { name: "todo", files });
    withArchive(archivePath, (archive) => {
        assert.deepEqual(readEntry(archive, "main.js"), startup);
        for (const [file, bytes] of files)
            assert.deepEqual(readEntry(archive, `todo/${file}`), bytes);
    });
});

test("startup installation rejects a mismatched original or a duplicate loader", (context) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "codex-enhancer-asar-"));
    context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const archivePath = path.join(directory, "app.asar");
    createArchive(archivePath, [{ path: "main.js", data: "start()" }]);
    const stock = sha256File(archivePath);
    const loader = Buffer.from(loaderStub());
    const patch = (hash: string) => patchStartupArchive(archivePath, "main.js", loader, hash);
    assert.throws(() => patch("0".repeat(64)), /checksum/);
    assert.throws(
        () => patchStartupArchive(archivePath, "main.js", Buffer.from("bad"), stock),
        /sentinel/,
    );
    assert.equal(sha256File(archivePath), stock);
    assert.deepEqual(patch(stock), Buffer.concat([loader, Buffer.from("start()")]));
    const installed = sha256File(archivePath);
    assert.throws(() => patch(installed), /already contains/);
    assert.equal(sha256File(archivePath), installed);
});

test("the installed Codex archive header matches package.json", {
    skip: !fs.existsSync("/usr/lib/chatgpt/resources/app.asar"),
}, () => {
    withArchive("/usr/lib/chatgpt/resources/app.asar", (archive) => {
        const manifest: unknown = JSON.parse(readEntry(archive, "package.json").toString("utf8"));
        if (
            typeof manifest !== "object" ||
            manifest === null ||
            !("main" in manifest) ||
            typeof manifest.main !== "string"
        ) {
            throw new Error("package.json main is missing");
        }
        assert.equal(typeof manifest.main, "string");
        const entry = readEntry(archive, manifest.main);
        assert.equal(entry.length > 0, true);
    });
});
