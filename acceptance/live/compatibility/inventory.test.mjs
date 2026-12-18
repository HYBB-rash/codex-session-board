import assert from "node:assert/strict";
import {
    chmodSync,
    linkSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkTree, inventory } from "../../../scripts/compatibility/inventory.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const version = "26.1.2";
function manifest(t) {
    const dir = mkdtempSync(join(tmpdir(), "rpm-record-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, "resources"));
    const executable = Buffer.from("7f454c4602010100000000000000000003003e00", "hex");
    const meta = { version, codexAppBrand: "chatgpt", codexBuildFlavor: "prod" };
    const runtime = { runtimeArchiveSha: "a".repeat(64), runtimeName: "owl" };
    const rows = ["8"];
    for (const [name, bytes, mode] of [
        ["", null, 16877],
        ["resources", null, 16877],
        ["version", "engine"],
        ["ChatGPT", executable, 33261],
        ["codex-launcher", "launch", 33261],
        ["resources/codex", executable, 33261],
        ["resources/app.asar", "app"],
        ["resources/webview.asar", "view"],
        ["resources/extra", "other"],
        ["resources/linux-package-metadata.json", JSON.stringify(meta)],
        ["resources/owl-electron-app.json", JSON.stringify(runtime)],
    ]) {
        const f = join(dir, name);
        if (bytes !== null) writeFileSync(f, bytes);
        chmodSync(f, (mode ?? 33188) & 0o777);
        rows.push(
            [
                join("/usr/lib/chatgpt", name),
                mode ?? 33188,
                "root",
                "root",
                bytes === null ? "" : sha256(bytes),
                "",
                "(none)",
            ].join("\t"),
        );
    }
    return { dir, list: rows.join("\n"), extra: join(dir, "resources/extra") };
}

test("signed inventory rejects mixed ownership, noncanonical paths, special files and missing anchors", (t) => {
    const { dir, list } = manifest(t);
    assert.equal(checkTree(dir, inventory(list, version)).entries, 11);
    for (const changed of [
        list.replace("root", "other"),
        list.replace("33261", "33279"),
        list.replace("extra", "../other"),
        list.replace("(none)", "cap_sys_admin"),
        list.replace("resources/webview.asar", "other"),
        list.replace("extra", "app.asar"),
        list.replace("resources/extra", "resources/./extra"),
        list.replace(/^8/, "1"),
    ])
        assert.throws(() => inventory(changed, version));
    assert.throws(() => checkTree(dir, inventory(list, "26.1.3")));
});

for (const [name, mutate] of Object.entries({
    extra: ({ dir }) => writeFileSync(join(dir, "new"), ""),
    changed: ({ extra }) => writeFileSync(extra, "changed"),
    missing: ({ extra }) => rmSync(extra),
    writable: ({ extra }) => chmodSync(extra, 0o666),
    symlink: ({ extra }) => {
        rmSync(extra);
        symlinkSync("app.asar", extra);
    },
    hardlink: ({ extra }) => {
        rmSync(extra);
        linkSync(join(extra, "../app.asar"), extra);
    },
}))
    test(`non-entry resource: ${name} blocks the trial`, (t) => {
        const run = manifest(t),
            expected = inventory(run.list, version);
        checkTree(run.dir, expected);
        mutate(run);
        assert.throws(() => checkTree(run.dir, expected));
    });

test("matching file digests cannot hide a different executable architecture", (t) => {
    const { dir, list } = manifest(t);
    const wrong = Buffer.from("7f454c460201010000000000000000000300b700", "hex");
    const { expected } = inventory(list, version).receipt;
    writeFileSync(join(dir, "ChatGPT"), wrong);
    const record = list.replace(expected.binarySha256, sha256(wrong));
    assert.throws(() => checkTree(dir, inventory(record, version)), /x86_64/);
});
