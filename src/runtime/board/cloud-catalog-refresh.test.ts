import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import { createCloudCatalogRefresh } from "./cloud-catalog-refresh.js";
import { cloudReadCooldownMs } from "./cloud-read-cooldown.js";

const scope = "workspace";
const current = () => {};
const verify = async () => {};
const page = { rows: [], nextOffset: null };
const activeHead = { archived: false, offset: 0 };

test("a cloud write retires an in-flight observation and its waiting receivers", async () => {
    const refresh = createCloudCatalogRefresh(() => null);
    const old = cloudConversation({
        id: "00000000-0000-4000-8000-000000000028",
        is_archived: false,
        title: "Before",
    });
    const next = { ...old, title: "After" };
    let finish!: (row: typeof old) => void;
    const pending = new Promise<typeof old>((resolve) => {
        finish = resolve;
    });
    const observe = (read: () => Promise<typeof old>) =>
        refresh.observeDetail(scope, old.id, {}, read, current, verify);
    const first = assert.rejects(
        observe(() => pending),
        /目录已变更/,
    );
    const shared = assert.rejects(
        observe(async () => assert.fail("second window must wait for the first read")),
        /目录已变更/,
    );
    refresh.invalidate(scope);
    assert.deepEqual(await observe(async () => next), next);
    finish(old);
    await Promise.all([first, shared]);
});

test("an observation can dispatch again from a remaining window when its sender closes", async () => {
    const refresh = createCloudCatalogRefresh(() => null);
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000029",
        is_archived: false,
    });
    let close!: (error: Error) => void;
    const pending = new Promise<typeof row>((_resolve, reject) => {
        close = reject;
    });
    const observe = (read: () => Promise<typeof row>) =>
        refresh.observeDetail(scope, row.id, {}, read, current, verify);
    const first = assert.rejects(
        observe(() => pending),
        /closed/,
    );
    const second = observe(async () => row);
    close(new Error("Window closed"));
    await first;
    assert.deepEqual(await second, row);
});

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
    await refresh.history(scope, app, current, window, activeHead);
    await refresh.history(scope, app, current, window, activeHead);
    assert.equal(reads, 1);
    assert.equal(verified, 1);
    clock += 3000;
    await refresh.history(scope, app, current, window, activeHead);
    assert.equal(reads, 2);
    refresh.invalidate(scope);
    await refresh.history(scope, app, current, window, activeHead);
    assert.equal(reads, 3);
});

test("staggered observers share the active head without extending the interactive cache", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    const starts: number[] = [];
    let checkedWindow = 0;
    const app = async () => {
        starts.push(clock);
        return page;
    };
    const window = async () => {
        checkedWindow++;
    };
    const observed = { ...activeHead, observe: true as const };
    const history = (query = observed) => refresh.history(scope, app, current, window, query);

    const first = await history();
    clock += 2000;
    assert.equal(await history(), first);
    clock += 2000;
    assert.equal(await history(), first);
    await assert.rejects(
        refresh.history(
            scope,
            app,
            current,
            async () => {
                throw new Error("foreign window");
            },
            observed,
        ),
        /foreign window/,
    );
    clock += 4000;
    const next = await history();
    assert.notEqual(next, first);
    assert.equal(checkedWindow, 2);
    assert.deepEqual(starts, [1000, 9000]);
    clock += 3100;
    await refresh.history(scope, app, current, window, activeHead);
    assert.deepEqual(starts, [1000, 9000, 12100]);
    refresh.invalidate(scope);
    await history();
    assert.deepEqual(starts, [1000, 9000, 12100, 12100]);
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
    const first = refresh.history(scope, throttled, current, verify, activeHead);
    const second = refresh.history(scope, throttled, current, verify, activeHead);
    await Promise.all([assert.rejects(first, /429/), assert.rejects(second, /429/)]);
    await assert.rejects(
        refresh.history(scope, throttled, current, verify, activeHead),
        /rate limited/,
    );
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
    const recovered = await refresh.history(scope, async () => page, current, verify, activeHead);
    assert.deepEqual(recovered, page);
});

test("windows share one in-flight project list independently of the activity page", async () => {
    const refresh = createCloudCatalogRefresh(() => null);
    const project = { id: "g-p-first", title: "First" };
    let resolve!: (entries: (typeof project)[]) => void;
    const pending = new Promise<(typeof project)[]>((done) => {
        resolve = done;
    });
    let reads = 0;
    const app = () => {
        reads++;
        return pending;
    };
    const first = refresh.projects(scope, app, current, verify);
    const second = refresh.projects(scope, app, current, async () => {
        throw new Error("foreign window");
    });
    const head = await refresh.history(scope, async () => page, current, verify, activeHead);
    assert.deepEqual(head, page);
    assert.equal(reads, 1);
    resolve([project]);
    assert.deepEqual(await first, [project]);
    await assert.rejects(second, /foreign window/);
    assert.deepEqual(await refresh.projects(scope, app, current, verify), [project]);
    assert.equal(reads, 1);
    refresh.retire(scope);
    assert.deepEqual(await refresh.projects(scope, async () => [], current, verify), []);
});
