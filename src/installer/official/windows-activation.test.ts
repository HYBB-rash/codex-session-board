import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { startWindows, windowsRunningMessage } from "./windows.js";
import { windowsFamily } from "./windows-host.js";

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
    const windowsPackage = "OpenAI.Codex_26.1212.2500.0_x64__2p2nqsd0c76g0";
    const installation = {
        packageName: windowsPackage,
        appDir: `C:\\Program Files\\WindowsApps\\${windowsPackage}`,
        dataDir: "C:\\Users\\sample\\AppData\\Roaming\\Codex\\web\\Codex",
        binary: "C:\\Program Files\\WindowsApps\\ChatGPT.exe",
        alias: "C:\\Users\\sample\\malicious.exe",
        build: "fixture",
    } as const;
    assert.deepEqual(startWindows(installation), { pid: 42, created: "301234" });
    const args = activation.mock.calls[0]?.arguments[1];
    assert.ok(Array.isArray(args));
    const script = Buffer.from(args.at(-1), "base64").toString("utf16le");
    assert.ok(script.includes(`${windowsFamily}!App`));
    assert.ok(script.includes("GetPackageFullName"));
    assert.ok(script.includes(`$registration.name -cne '${windowsPackage}'`));
    assert.ok(script.includes("[OfficialActivation]::Launch($registration.name)"));
    assert.ok(script.includes("name.ToString() != expectedPackage"));
    assert.ok(!script.includes(installation.alias));
    assert.ok(!script.includes("Start-Process"));
    activation.mock.mockImplementation(() => JSON.stringify("unverified"));
    assert.throws(() => startWindows(installation), /完全退出 Codex/);
    activation.mock.mockImplementation(() => "null");
    assert.throws(() => startWindows(installation), { message: windowsRunningMessage });
});
