import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

assert.equal(process.cwd(), "/tmp/test-home/runtime");
assert.ok(
    Object.values(networkInterfaces())
        .flat()
        .every((entry) => entry.internal),
);
const require = createRequire(import.meta.url);
const { linuxAppPids } = require("./dist/installer/system-files.js");
const copy = resolve("state/test-app");
const copyPids = () => linuxAppPids(copy, "copy");

function signalCopy(signal) {
    for (const pid of copyPids()) {
        try {
            process.kill(Number(pid), signal);
        } catch (error) {
            if (error.code !== "ESRCH") throw error;
        }
    }
}

signalCopy("SIGTERM");
for (let attempt = 0; attempt < 20 && copyPids().length > 0; attempt++) await wait(100);
if (copyPids().length > 0) signalCopy("SIGKILL");
for (let attempt = 0; attempt < 30 && copyPids().length > 0; attempt++) await wait(100);
assert.deepEqual(copyPids(), []);
