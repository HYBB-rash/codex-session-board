import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { macArm64, macProfileOwned, matchesMacBuild, ownsMacLaunch } from "./mac-host.js";

test("a signed macOS candidate must contain an ARM64 slice", () => {
    const thin = Buffer.alloc(32);
    thin.writeUInt32LE(0xfeedfacf);
    thin.writeUInt32LE(0x01000007, 4);
    assert.ok(!macArm64(thin));
    thin.writeUInt32LE(0x0100000c, 4);
    assert.ok(macArm64(thin));
    for (const [magic, size] of [
        [0xcafebabe, 20],
        [0xcafebabf, 32],
    ] as const) {
        const universal = Buffer.alloc(8 + 2 * size);
        universal.writeUInt32BE(magic);
        universal.writeUInt32BE(2, 4);
        universal.writeUInt32BE(0x01000007, 8);
        assert.ok(!macArm64(universal));
        universal.writeUInt32BE(0x0100000c, 8 + size);
        assert.ok(macArm64(universal));
        assert.ok(!macArm64(universal.subarray(0, -1)));
    }
});

test("an old macOS PID-only receipt cannot authorize discovery", () => {
    assert.ok(
        !ownsMacLaunch({
            pid: process.pid,
            appDir: "/Applications/ChatGPT.app",
            binary: process.execPath,
            dataDir: "/tmp/profile",
            startedAt: new Date().toISOString(),
        }),
    );
});

test("Mac profile ownership requires a local lock symlink from the exact current process", {
    skip: !process.getuid?.(),
}, (t) => {
    const root = mkdtempSync(join(tmpdir(), "mac-profile-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const lock = join(root, "SingletonLock");
    const target = `${hostname()}-${process.pid}`;
    assert.equal(macProfileOwned(root, process.pid), false);
    writeFileSync(lock, target);
    assert.equal(macProfileOwned(root, process.pid), false);
    unlinkSync(lock);
    symlinkSync(target, lock);
    assert.ok(macProfileOwned(root, process.pid));
    assert.equal(macProfileOwned(root, process.pid + 1), false);
    unlinkSync(lock);
    symlinkSync(`wrong-${target}`, lock);
    assert.equal(macProfileOwned(root, process.pid), false);
});

test("the signed Mac releases cannot exchange any one of their digests", () => {
    const previous = {
        version: "26.1209.41427",
        code: "188b01c171d52d96a17b52921a8c208b680f1fb6",
        archive: "5263f5ab0f2f08a8648e47b3b80adeada62d7718b75d894d4cca9b9044e5e86e",
        renderer: "a2f3c118a012a47870f97351c6d2375cdceff0c477a45e439a3bca4814cb11e1",
    };
    const current = {
        version: "26.1212.21740",
        code: "78591d3955d9d131ca26909fa5d01d141abe3fc4",
        archive: "51a569e4bc9be31730acab40f443b1898481d5dce136a3897176fe953a738773",
        renderer: "1e1290b835735baed2759f63a8c9deaacf1d25755ce2c1a8babe89abecec3917",
    };
    for (const { version, code, archive, renderer } of [previous, current]) {
        assert.ok(matchesMacBuild(version, code, archive, renderer));
        assert.ok(!matchesMacBuild("future", code, archive, renderer));
    }
    for (const key of ["version", "code", "archive", "renderer"] as const) {
        const mixed = { ...previous };
        mixed[key] = current[key];
        const { version, code, archive, renderer } = mixed;
        assert.ok(!matchesMacBuild(version, code, archive, renderer));
    }
});
