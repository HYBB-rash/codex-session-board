import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import { createCloudCatalogRefresh } from "./cloud-catalog-refresh.js";
import { cloudReadCooldownMs, cloudReadPauseError } from "./cloud-read-cooldown.js";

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

test("staggered windows share older page reads without extending the manual lookup cache", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    const requests: string[] = [];
    const history = (archived: boolean, observe?: true, window = verify) =>
        refresh.history(
            scope,
            async () => {
                requests.push(`${archived ? "archive" : "active"}:${clock}`);
                return { ...page };
            },
            current,
            window,
            { archived, offset: 100, ...(observe && { observe }) },
        );
    const firstArchive = await history(true, true);
    const firstActive = await history(false, true);
    clock = 5000;
    assert.equal(await history(true, true), firstArchive);
    assert.equal(await history(false, true), firstActive);
    await assert.rejects(
        history(true, true, async () => {
            throw new Error("foreign window");
        }),
        /foreign window/,
    );
    assert.deepEqual(requests, ["archive:1000", "active:1000"]);

    const manual = await history(true);
    assert.notEqual(manual, firstArchive);
    clock = 13000;
    assert.equal(await history(true, true), manual);
    assert.notEqual(await history(false, true), firstActive);
    refresh.invalidate(scope);
    assert.notEqual(await history(true, true), manual);
    assert.deepEqual(requests, [
        "archive:1000",
        "active:1000",
        "archive:5000",
        "active:13000",
        "archive:13000",
    ]);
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

test("a workspace proves recovery on its active head before restarting the full directory scan", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    const owner = { accountId: "workspace", userId: "user" };
    const catalog = { conversations: [], projects: [], issues: [], conflicts: [] };
    const dispatched: string[] = [];
    let throttled = true;
    const app = {
        async cloud(command: { action: string }) {
            dispatched.push(command.action);
            if (throttled) throw new Error("HTTP 429");
            return (command.action === "history" ? page : catalog) as never;
        },
    } satisfies Pick<DesktopConnection, "cloud">;
    await assert.rejects(
        refresh.history(scope, () => app.cloud({ action: "history" }), current, verify, activeHead),
        /429/,
    );
    dispatched.length = 0;
    clock += cloudReadCooldownMs;
    const stillLimited = await refresh.read(scope, false, app, owner, current);
    assert.deepEqual(dispatched, ["history"]);
    assert.equal(stillLimited.pausedUntil, clock + cloudReadCooldownMs);
    assert.equal(stillLimited.catalog.complete, false);

    dispatched.length = 0;
    clock += cloudReadCooldownMs;
    throttled = false;
    assert.equal((await refresh.read(scope, false, app, owner, current)).catalog.complete, true);
    assert.deepEqual(dispatched, ["history", "directory", "directory"]);

    dispatched.length = 0;
    await refresh.read(scope, true, app, owner, current);
    assert.deepEqual(dispatched, ["directory", "directory"]);
});

test("repeatedly limited second passes retain the already completed first pass", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    const owner = { accountId: "workspace", userId: "user" };
    const catalog = { conversations: [], projects: [], issues: [], conflicts: [] };
    const checkpoint = { stage: "projects", rows: [] } as const;
    const reads: unknown[] = [];
    const app = {
        async cloud({ action, checkpoint: saved }: { action: string; checkpoint?: unknown }) {
            if (action === "history") return page as never;
            reads.push(saved);
            return (
                reads.length === 2 || reads.length === 3
                    ? { ...catalog, rateLimited: true, checkpoint }
                    : catalog
            ) as never;
        },
    } satisfies Pick<DesktopConnection, "cloud">;
    const run = () => refresh.read(scope, false, app, owner, current);

    assert.equal((await run()).catalog.complete, false);
    clock += cloudReadCooldownMs;
    assert.equal((await run()).catalog.complete, false);
    clock += cloudReadCooldownMs;
    const recovered = await run();
    assert.equal(recovered.catalog.complete, true);
    assert.equal(recovered.checkedAt, 1000);
    assert.deepEqual(reads, [undefined, undefined, checkpoint, checkpoint]);
});

test("a page that began before the limit cannot stand in for a fresh recovery page", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    let finish!: (value: typeof page) => void;
    const slow = new Promise<typeof page>((resolve) => {
        finish = resolve;
    });
    const observed = { ...activeHead, observe: true as const };
    const original = refresh.history(scope, () => slow, current, verify, observed);
    await assert.rejects(
        refresh.detail(
            scope,
            async () => {
                throw new Error("HTTP 429");
            },
            current,
        ),
        /429/,
    );

    clock += cloudReadCooldownMs;
    let recoveryReads = 0;
    const recovering = refresh.history(
        scope,
        async () => {
            recoveryReads++;
            return page;
        },
        current,
        verify,
        observed,
    );
    finish(page);
    assert.equal((await original).readStartedAt, 1000);
    assert.equal((await recovering).readStartedAt, clock);
    assert.equal(recoveryReads, 1);
});

test("a failed recovery page does not discard the previously completed directory pass", async () => {
    let clock = 1000;
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    const owner = { accountId: "workspace", userId: "user" };
    const catalog = { conversations: [], projects: [], issues: [], conflicts: [] };
    const calls: string[] = [];
    let directoryReads = 0;
    let recoveryReads = 0;
    const app = {
        async cloud({ action }: { action: string }) {
            calls.push(action);
            if (action === "history") {
                if (++recoveryReads === 1) throw cloudReadPauseError(clock + 5000);
                return page as never;
            }
            return (++directoryReads === 2 ? { ...catalog, rateLimited: true } : catalog) as never;
        },
    } satisfies Pick<DesktopConnection, "cloud">;
    const run = () => refresh.read(scope, false, app, owner, current);
    const initial = await run();
    assert.equal(initial.catalog.complete, false);
    clock = initial.pausedUntil;
    const waiting = await run();
    assert.equal(waiting.catalog.complete, false);
    assert.equal(waiting.pausedUntil, clock + 5000);
    clock = waiting.pausedUntil;
    const recovered = await run();
    assert.equal(recovered.catalog.complete, true);
    assert.equal(recovered.checkedAt, initial.checkedAt);
    assert.deepEqual(await run(), recovered);
    assert.deepEqual(calls, ["directory", "directory", "history", "history", "directory"]);
});

test("a directory about to start obeys a limit another window has just observed", async () => {
    const refresh = createCloudCatalogRefresh(() => null);
    let deny!: (error: Error) => void;
    const detail = new Promise<never>((_resolve, reject) => {
        deny = reject;
    });
    const failedDetail = assert.rejects(
        refresh.detail(scope, () => detail, current),
        /429/,
    );
    deny(new Error("App read returned 429"));
    const catalog = await refresh.read(
        scope,
        false,
        { cloud: async () => assert.fail("the workspace is now paused") },
        { accountId: "workspace", userId: "user" },
        current,
    );
    await failedDetail;
    assert.equal(catalog.catalog.complete, false);
    assert(catalog.pausedUntil > Date.now());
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
