import assert from "node:assert/strict";
import test from "node:test";
import {
    supportedWindowsPackage,
    type WindowsRegistration,
    windowsBuild,
    windowsFamily,
} from "./windows-host.js";

const windowsPackage = "OpenAI.Codex_26.1120.6357.0_x64__2p2nqsd0c76g0";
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
    assert.throws(() => windowsBuild(null), { reason: "package", version: "" });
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
        assert.throws(() => windowsBuild(other), { reason: "package" });
    }
});

test("a Store upgrade requires the complete matching registration and a pinned build", () => {
    const name = "OpenAI.Codex_26.1212.2500.0_x64__2p2nqsd0c76g0";
    const updated = {
        ...registration,
        name,
        version: "26.1212.2500.0",
        appDir: `C:\\Program Files\\WindowsApps\\${name}`,
    };
    assert.ok(supportedWindowsPackage(updated));
    for (const mismatch of [
        { version: registration.version },
        { name: registration.name },
        { appDir: registration.appDir },
        { signature: "Developer" },
        { publisher: "other" },
        {
            name: name.replace("2500", "2501"),
            version: "26.1212.2501.0",
            appDir: updated.appDir.replace("2500", "2501"),
        },
    ]) {
        assert.throws(() => windowsBuild({ ...updated, ...mismatch }), { reason: "package" });
    }
});
