import assert from "node:assert/strict";
import { test } from "node:test";
import { createCloudCatalogRefresh } from "./cloud-catalog-refresh.js";
import { cloudReadCooldownMs } from "./cloud-read-cooldown.js";

const scope = "workspace";
const current = () => {};
const verify = async () => {};
const page = { rows: [], nextOffset: null };

test("an active first page can be reused briefly and is discarded on an edit", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    let reads = 0;
    let verified = 0;
    const app = async () => {
        reads++;
        return page;
    };
    const window = async () => {
        verified++;
    };
    await refresh.head(scope, app, current, window);
    await refresh.head(scope, app, current, window);
    assert.equal(reads, 1);
    assert.equal(verified, 1);
    clock += 3000;
    await refresh.head(scope, app, current, window);
    assert.equal(reads, 2);
    refresh.invalidate(scope);
    await refresh.head(scope, app, current, window);
    assert.equal(reads, 3);
});

test("a limit on the active first page pauses both further windows and directory scans", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    let reads = 0;
    const throttled = async () => {
        reads++;
        throw new Error("HTTP 429");
    };
    const first = refresh.head(scope, throttled, current, verify);
    const second = refresh.head(scope, throttled, current, verify);
    await Promise.all([assert.rejects(first, /429/), assert.rejects(second, /429/)]);
    await assert.rejects(refresh.head(scope, throttled, current, verify), /rate limited/);
    assert.equal(reads, 1);
    const paused = await refresh.read(
        scope,
        true,
        { cloud: async () => assert.fail("App directory read during cooldown") },
        { accountId: "workspace", userId: "user" },
        current,
    );
    assert.equal(paused.catalog.complete, false);
    assert.equal(paused.pausedUntil, clock + cloudReadCooldownMs);
    clock += cloudReadCooldownMs;
    const recovered = await refresh.head(scope, async () => page, current, verify);
    assert.deepEqual(recovered, page);
});
