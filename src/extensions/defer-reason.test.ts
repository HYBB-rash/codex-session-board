import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRecord } from "./activity.js";
import { runningCloudPhase } from "./cloud-activity.js";
import { cloudManagementState, decideCloudWrite } from "./lifecycle.js";
import { readCloudIntent, readSessionIntent } from "./session-intent.js";

test("delayed Work activity takes over a decision made before the turn even after editing the reason", () => {
    const before = decideCloudWrite(emptyRecord, "id", {
        kind: "place",
        state: "deferred",
        reason: "old",
        at: 100,
    });
    const edited = decideCloudWrite(before, "id", { kind: "edit-defer-reason", reason: "new" });
    assert.equal(edited.selectedAt, 100);
    assert.equal(edited.deferred?.reason, "new");
    const observed = decideCloudWrite(edited, "id", {
        kind: "observe",
        since: 90,
        activity: {
            turnId: "new",
            promptAt: 110,
            replyAt: null,
            phase: runningCloudPhase("new", 110),
        },
    });
    assert.equal(cloudManagementState(observed), "in_progress");
    assert.equal(observed.deferred, undefined);
    assert.throws(() =>
        decideCloudWrite(observed, "id", { kind: "edit-defer-reason", reason: "stale" }),
    );
});

test("reason edits require an explicit isolated field on both transports", () => {
    const edit = { intent: "edit-defer-reason", deferReason: "" };
    for (const read of [readSessionIntent, readCloudIntent]) {
        assert.doesNotThrow(() => read(edit));
        for (const bad of [
            { note: "" },
            { state: "deferred" },
            { cloudState: "deferred" },
            { deferReason: null },
            { deferReason: undefined },
            { deferReason: "长".repeat(2001) },
        ])
            assert.throws(() => read({ ...edit, ...bad }));
    }
});
