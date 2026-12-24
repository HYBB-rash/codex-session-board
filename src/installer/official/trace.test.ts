import assert from "node:assert/strict";
import test from "node:test";
import { launcherFault, type PortCheck, safeFault } from "./proof.js";
import { boardTrace, controllerPort } from "./trace.js";

test("the first termination check wins even if ownership has recovered before cleanup", () => {
    const events: object[] = [];
    const trace = boardTrace("controller", "test", (event, data) =>
        events.push({ event, ...data }),
    );
    let reads = 0;
    const port = controllerPort(trace, (): PortCheck => {
        if (++reads === 2)
            return {
                port: null,
                fault: { reason: "probe-error", stage: "owner", error: "ETIMEDOUT" },
            };
        return { port: 12345 };
    });
    assert.equal(port("before-targets"), 12345);
    assert.equal(port("after-targets"), null);
    trace.stop("parent-disconnected");
    trace.stop("signal");
    assert.equal(trace.reason, "probe-error");
    assert.equal(reads, 2);
    assert.equal(events.length, 2);
    assert.ok(JSON.stringify(events[1]).includes("ETIMEDOUT"));
    assert.ok(JSON.stringify(events[1]).includes("after-targets"));
    trace.failure("cleanup", new Error("sensitive file, account and token"));
    assert.ok(!JSON.stringify(events).includes("sensitive"));
});

test("a valid but changed port does not replace a running binding", () => {
    let next = 22220;
    const trace = boardTrace("controller", "test", () => {});
    const port = controllerPort(trace, () => ({ port: ++next }));
    assert.equal(port("before-targets"), 22221);
    assert.equal(port("after-targets"), null);
    assert.equal(trace.reason, "port-changed");
});

test("only the launcher classifies its own connection failures", () => {
    for (const reason of ["timeout", "document", "ownership", "disconnected"] as const) {
        for (const message of ["主文档已断开", "Connection timed out", "进程归属已变更", "超时"]) {
            assert.equal(safeFault(launcherFault(reason, message)), reason);
            assert.equal(safeFault(new Error(message)), "other");
        }
    }
});
