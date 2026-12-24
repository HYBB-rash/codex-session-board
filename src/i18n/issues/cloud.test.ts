import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../core.js";
import {
    cloudCatalogCounts,
    cloudIssue,
    cloudRejectedPrefix,
    cloudSyncSummary,
} from "../wire/cloud.js";
import { cloudDetail, cloudDiagnostics } from "./cloud.js";

test("Work wire reasons stay fixed across language changes and preserve external errors", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const render = new Map(cloudDiagnostics).get(cloudIssue.archiveUndone);
    const reason = "E_409 {reason} $& 拒绝";
    const rejected = cloudRejectedPrefix + reason;
    setLocale("en-US");
    assert.equal(render?.(), "The client undid the archive action.");
    assert.equal(cloudDetail(rejected), `The app rejected this action: ${reason}`);
    setLocale("zh-CN");
    assert.equal(render?.(), "客户端已撤销归档");
    assert.equal(cloudIssue.archiveUndone, "客户端已撤销归档");
    assert.equal(cloudDetail(rejected), rejected);
    assert.equal(cloudDetail(reason), undefined);
});

test("catalog counts localize only complete messages with valid counts", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const { pending, skipped, conflicts } = cloudCatalogCounts;
    setLocale("en-US");
    assert.equal(cloudDetail(pending(1)), "Waiting to recheck 1 session in the local catalog.");
    assert.equal(
        cloudDetail(pending(1234)),
        "Waiting to recheck 1,234 sessions in the local catalog.",
    );
    assert.equal(
        cloudDetail(skipped(1)),
        "Skipped 1 local catalog entry with an invalid identity.",
    );
    assert.equal(
        cloudDetail(conflicts(2)),
        "Waiting to recheck 2 conflicting sessions in the local catalog.",
    );
    assert.equal(cloudDetail(pending(-1)), undefined);
    assert.equal(cloudDetail(skipped(Number.MAX_SAFE_INTEGER + 1)), undefined);
    assert.equal(cloudDetail(conflicts(1) + " external detail"), undefined);
    setLocale("zh-CN");
    for (const format of Object.values(cloudCatalogCounts))
        assert.equal(cloudDetail(format(1)), format(1));
});

test("persisted history summaries keep their overlap warning and skipped counts", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    for (const overlap of [true, false]) {
        for (const skipped of [0, 1, 2]) {
            const raw = cloudSyncSummary(overlap, skipped);
            setLocale("zh-CN");
            assert.equal(cloudDetail(raw), raw);
            setLocale("en-US");
            const text = cloudDetail(raw);
            assert.ok(text?.includes("Cloud coverage is unverified."));
            assert.equal(text?.includes("Overlapping"), overlap);
            assert.equal(text?.includes("Skipped"), skipped > 0);
            if (skipped) assert.ok(text?.includes(skipped === 1 ? "1 entry" : "2 entries"));
            assert.equal(cloudDetail(raw + " extra"), undefined);
        }
    }
});
