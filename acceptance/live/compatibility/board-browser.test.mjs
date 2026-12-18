import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { browserFixture, inspectBrowser } from "../../board-browser.mjs";

const current = browserFixture().waiting;
const tag = current.slice(0, current.indexOf(">") + 1);
const passed = current.replace("waiting", "passed");
const read = (overrides) =>
    inspectBrowser(
        {
            stdout: passed,
            exitCode: 0,
            signal: null,
            killed: false,
            elapsedMs: 300,
            requests: { "/": { started: 1, completed: 1, status: 200 } },
            ...overrides,
        },
        tag,
    );

test("a browser that exits zero on timeout cannot pass even after emitting the current DOM", () => {
    assert.equal(read().reason, undefined);
    for (const stdout of ["", passed]) {
        const receipt = read({ killed: true, elapsedMs: 20_001, stdout });
        assert.equal(receipt.reason, "timeout");
        assert.equal(receipt.output, stdout ? "passed" : "missing-output");
    }
    assert.equal(read({ elapsedMs: 20_000 }).reason, "timeout");
    for (const patch of [
        { killed: true },
        { errorCode: "ENOENT" },
        { signal: "SIGTERM" },
        { exitCode: 1 },
        { elapsedMs: undefined },
    ])
        assert.equal(read(patch).reason, "browser-error");
});

test("only a fresh unambiguous result from the served fixture is evidence", () => {
    assert.equal(read({ requests: {} }).reason, "not-served");
    assert.equal(read({ stdout: "" }).reason, "missing-output");
    assert.equal(read({ stdout: "<output>passed</output>" }).reason, "wrong-output");
    const stale = browserFixture().waiting.replace("waiting", "passed");
    assert.equal(read({ stdout: stale }).reason, "wrong-output");
    assert.equal(read({ stdout: passed + current }).reason, "ambiguous-output");
    assert.equal(read({ stdout: current }).reason, "pending");
    const failure = read({ stdout: current.replace("waiting", "missing preview request") });
    assert.equal(failure.reason, "assertion");
    assert.equal(failure.value, "missing preview request");
});

test("launch failure leaves a structured event without raw paths or the process environment", () => {
    const code = `
        import { browserFixture } from "./acceptance/board-browser.mjs";
        import { createServer } from "node:http";
        const cleanup = [];
        const fixture = browserFixture({ name: "preview", after: fn => cleanup.push(fn) });
        try { await fixture.run(createServer()); } catch { process.exitCode = 1; }
        finally { for (const fn of cleanup) await fn(); }
    `;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
        timeout: 5000,
        encoding: "utf8",
        env: { BOARD_TEST_BROWSER: "/no-such-directory/private-marker", HIDDEN: "private-value" },
    });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr, /private-marker|private-value/);
    const event = JSON.parse(result.stderr);
    assert.equal(event.phase, "board-browser");
    assert.equal(event.test, "preview");
    assert.equal(event.reason, "browser-error");
    assert.equal(event.errorCode, "ENOENT");
    assert.equal(event.stdout.bytes, 0);
});
