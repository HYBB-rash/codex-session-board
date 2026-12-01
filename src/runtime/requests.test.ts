import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingRequests } from "./requests.js";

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
        requests.request(2, undefined, 0, "timeout", () => undefined),
        /timeout/,
    );
    assert.equal(requests.take(2), undefined);
});
