import assert from "node:assert/strict";
import { test } from "node:test";
import { validateGate, withCleanup } from "../../../scripts/compatibility/delivery.mjs";

function report() {
    const platforms = ["linux-x86_64", "windows-x64", "macos-arm64"];
    return {
        releaseReady: false,
        archives: Object.fromEntries(
            platforms.map((p) => [p, { deliveryChecks: { integrity: "" } }]),
        ),
        errors: [],
        archiveErrors: {},
        automated: { test: "pass" },
        checks: [{ status: "pending" }],
        installations: platforms.map((platform) => ({
            platform,
            mode: "official-window",
            status: "pending",
        })),
    };
}
test("a complete engineering gate remains a non-release", () => {
    assert.equal(validateGate(report()).releaseReady, false);
});
for (const [name, change] of Object.entries({
    missing: (g) => {
        delete g.archives["windows-x64"];
    },
    installation: (g) => {
        g.installations[0].mode = "other";
    },
    duplicate: (g) => {
        g.installations[0] = g.installations[1];
    },
    checksum: (g) => {
        g.archives["linux-x86_64"].deliveryChecks.integrity = "altered";
    },
    test: (g) => {
        g.automated.test = "skip";
    },
    empty: (g) => {
        g.automated = {};
    },
    release: (g) => {
        g.releaseReady = true;
    },
    stale: (g) => {
        g.checks[0].status = "pass";
    },
    archive: (g) => {
        g.archiveErrors.linux = "bad archive";
    },
}))
    test(`candidate gate rejects ${name}`, () => {
        const gate = report();
        change(gate);
        assert.throws(() => validateGate(gate));
    });

test("a failed installed window is not replaced by an uninstall exception", () => {
    const first = new Error("installed window failed");
    const second = new Error("uninstall failed");
    const fail = (e) => () => {
        throw e;
    };
    assert.throws(
        () => withCleanup(fail(first), fail(second)),
        (err) => {
            assert.deepEqual(err.errors, [first, second]);
            assert.equal(err.cause, first);
            assert.match(err.message, /installed window failed.*uninstall failed/);
            return true;
        },
    );
    assert.throws(
        () => withCleanup(() => true, fail(second)),
        (err) => err === second,
    );
});
