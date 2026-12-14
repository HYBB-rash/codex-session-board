import assert from "node:assert/strict";
import test from "node:test";
import {
    supportedWindowsPackage,
    type WindowsRegistration,
    windowsBuild,
    windowsFamily,
    windowsPackage,
} from "./windows-host.js";

const registration: WindowsRegistration = {
    name: windowsPackage,
    family: windowsFamily,
    publisher: "CN=50BDFD77-8903-4850-9FFE-6E8522F64D5B",
    signature: "Store",
    status: "Ok",
    development: false,
    architecture: "X64",
    version: "26.1120.6357.0",
    appDir: `C:\\Program Files\\WindowsApps\\${windowsPackage}`,
    alias: null,
    dataDir: "C:\\Users\\sample\\AppData\\Roaming\\Codex\\web\\Codex",
};

test("Windows rejects unregistered, sideloaded, redirected and unknown MSIX builds before hashing", () => {
    assert.ok(supportedWindowsPackage(registration));
    assert.throws(() => windowsBuild(null), /注册/);
    for (const mismatch of [
        { name: "other" },
        { dataDir: "C:\\Users\\sample\\AppData\\Roaming\\Codex\\web\\chatgpt-desktop" },
        { appDir: `C:\\WindowsApps\\subdirectory\\${windowsPackage}` },
        { family: "other" },
        { publisher: "other" },
        { signature: "Developer" },
        { status: "Tampered" },
        { development: true },
        { architecture: "arm64" },
        { version: "26.1120.6358.0" },
        { appDir: `C:\\Users\\user\\${windowsPackage}` },
        { appDir: `C:\\WindowsApps\\..\\${windowsPackage}` },
    ]) {
        const other = { ...registration, ...mismatch };
        assert.ok(!supportedWindowsPackage(other));
        assert.throws(() => windowsBuild(other), /签名或版本/);
    }
});
