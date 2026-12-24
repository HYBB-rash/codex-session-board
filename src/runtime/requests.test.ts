import assert from "node:assert/strict";
import { test } from "node:test";
import { isRequestTimeout, pendingRequests, withTimeout } from "./requests.js";

test("closing one host rejects its pending request and keeps replies for other hosts", async () => {
    const requests = pendingRequests<number, string, string>();
    const closing = requests.request(1, "old", 1000, "timeout", () => undefined);
    const active = requests.request(2, "current", 1000, "timeout", () => undefined);
    requests.cancel("disconnected", (owner) => owner === "old");
    assert.equal(requests.take(1), undefined);
    const mismatched = requests.take(2, (owner) => owner === "old");
    assert.equal(mismatched, undefined);
    requests.take(2, (owner) => owner === "current")?.resolve("result");
    assert.equal(requests.take(2), undefined);
    await assert.rejects(closing, /disconnected/);
    assert.equal(await active, "result");
});

test("timed out and unsent requests discard late replies", async () => {
    const requests = pendingRequests<number, string>();
    const unsent = requests.request(1, undefined, 1000, "timeout", () => {
        throw new Error("send failed");
    });
    assert.equal(requests.take(1), undefined);
    await assert.rejects(unsent, /send failed/);
    await assert.rejects(
        requests.request(2, undefined, 0, "deadline", () => undefined),
        isRequestTimeout,
    );
    assert.equal(requests.take(2), undefined);
});

test("request errors preserve structured reasons and are created only on failure", async () => {
    const requests = pendingRequests<number, string>();
    let created = 0;
    const timeout = () => Object.assign(new Error("localized"), { id: ++created });
    const active = requests.request(1, undefined, 1000, timeout, () => {});
    requests.take(1)?.resolve("ok");
    assert.equal(await withTimeout(active, 1000, timeout), "ok");
    assert.equal(created, 0);
    const cancelled = requests.request(2, undefined, 1000, timeout, () => {});
    requests.cancel(timeout);
    await assert.rejects(cancelled, (error: unknown) => {
        assert.ok(!isRequestTimeout(error));
        assert.ok(error instanceof Error && "id" in error && error.id === 1);
        return true;
    });
    await assert.rejects(
        requests.request(3, undefined, 0, timeout, () => {}),
        { id: 2 },
    );
    await assert.rejects(withTimeout(new Promise(() => {}), 0, timeout), { id: 3 });
    await assert.rejects(withTimeout(new Promise(() => {}), 0, "deadline"), isRequestTimeout);
    assert.equal(isRequestTimeout(new Error("deadline")), false);
});
