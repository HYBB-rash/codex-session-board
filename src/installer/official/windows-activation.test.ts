import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { startWindows, windowsRunningMessage } from "./windows.js";
import { windowsFamily, windowsPackage } from "./windows-host.js";

test("Windows uses the registered application ID and ignores user-writable alias executables", (t) => {
    const env = process.env;
    process.env = { ...env, SystemRoot: "C:\\Windows" };
    t.after(() => {
        process.env = env;
    });
    const commands = createRequire(__filename)(
        "node:child_process",
    ) as typeof import("node:child_process");
    const activation = t.mock.method(commands, "execFileSync", () =>
        JSON.stringify({ pid: 42, created: "301234" }),
    );
    const installation = {
        appDir: `C:\\Program Files\\WindowsApps\\${windowsPackage}`,
        dataDir: "C:\\Users\\sample\\AppData\\Roaming\\Codex\\web\\chatgpt-desktop",
        binary: "C:\\Program Files\\WindowsApps\\ChatGPT.exe",
        alias: "C:\\Users\\sample\\malicious.exe",
        build: "fixture",
    };
    assert.deepEqual(startWindows(installation), { pid: 42, created: "301234" });
    const args = activation.mock.calls[0]?.arguments[1];
    assert.ok(Array.isArray(args));
    const script = Buffer.from(args.at(-1), "base64").toString("utf16le");
    assert.ok(script.includes(`${windowsFamily}!App`));
    assert.ok(script.includes("GetPackageFullName"));
    assert.ok(!script.includes(installation.alias));
    assert.ok(!script.includes("Start-Process"));
    activation.mock.mockImplementation(() => "null");
    assert.throws(() => startWindows(installation), { message: windowsRunningMessage });
});
