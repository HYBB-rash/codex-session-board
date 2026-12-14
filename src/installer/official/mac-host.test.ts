import assert from "node:assert/strict";
import test from "node:test";
import { macArm64, ownsMacLaunch } from "./mac-host.js";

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
