import assert from "node:assert/strict";
import { test } from "node:test";
import { desktopAdapterIssue } from "../../i18n/wire/desktopAdapter.js";
import { nativeConnectionIssue } from "../../i18n/wire/nativeConnection.js";
import { createDesktopConnection, localHostId } from "./connection.js";
import { hostPath, ledgerPath } from "./host-path.js";

function dataHome(value: unknown) {
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        async sidebar() {
            return value;
        },
        async send() {
            assert.fail("path parsing must not perform filesystem or command requests");
        },
    });
    desktop.knownHosts();
    return desktop.dataHome(desktop.capture(localHostId), { accountId: "a", userId: "u" });
}

test("execution host paths retain native roots, separators, spaces and Unicode", async () => {
    assert.equal(hostPath("C:/"), "C:\\");
    assert.equal(hostPath("/"), "/");
    for (const [value, expected] of [
        ["/home/test/.codex/", "/home/test/.codex"],
        ["D:/公司 资料/.codex/", "D:\\公司 资料\\.codex"],
        ["C:\\Users\\tester\\.codex", "C:\\Users\\tester\\.codex"],
        ["\\\\server\\share\\.codex\\", "\\\\server\\share\\.codex"],
        ["//server/share", "\\\\server\\share"],
    ] as const) {
        const home = await dataHome(value);
        assert.equal(home, expected);
        assert.equal(
            ledgerPath(home, "identity"),
            `${home}${home[0] === "/" ? "/" : "\\"}identity`,
        );
    }
});

test("home rejects relative, device, stream, ambiguous and traversal names", async () => {
    for (const path of [
        undefined,
        0,
        "",
        "/",
        "C:\\",
        "C:relative",
        "\\current",
        "\\\\server",
        "\\\\?\\C:\\Users",
        "\\\\.\\pipe\\ledger",
        "C:\\x:stream",
        "C:\\dir.\\x",
        "C:\\Users\\NUL.txt",
        "C:\\user\\..\\.codex",
        "C:\\x\0",
        "/tmp/../test",
    ])
        await assert.rejects(dataHome(path), { message: nativeConnectionIssue.home });
    for (const path of [".", "..", "a/b", "a\\b", "x:stream"])
        assert.throws(() => ledgerPath("C:\\home", path), { message: desktopAdapterIssue.ledger });
});
