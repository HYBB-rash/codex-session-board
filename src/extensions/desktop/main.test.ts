import assert from "node:assert/strict";
import { test } from "node:test";
import { boardDesktopRequest } from "./main.js";

test("disabling a workspace stops new cloud reads and drafts before App dispatch", async () => {
    let sent = 0;
    const execute = async () => {
        sent++;
    };
    const owner = { kind: "cloud", accountId: "workspace", userId: "user" };
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const disabledCloud = {
        read() {
            throw new Error("此工作区的云端看板已停用");
        },
        change: async () => assert.fail("unexpected cloud mutation"),
    };
    for (const request of [
        { action: "client-directory" },
        { action: "read", id },
        { action: "new", mode: "work", projectId: "g-p-project", pageId: id, generation: id },
    ]) {
        assert.throws(
            () => boardDesktopRequest(execute, { ...owner, ...request }, disabledCloud),
            /云端看板已停用/,
        );
    }
    assert.equal(sent, 0);
    await boardDesktopRequest(execute, { kind: "context" }, disabledCloud);
    assert.equal(sent, 1);
});

test("untrusted callers cannot dispatch sync pages or supply directory checkpoints", () => {
    for (const action of ["sync-page", "stop-sync", "history", "directory", "projects"]) {
        assert.throws(
            () =>
                boardDesktopRequest(async () => assert.fail(), {
                    kind: "cloud",
                    action,
                    accountId: "workspace",
                    userId: "user",
                    checkpoint: { stage: "projects", rows: [] },
                }),
            /Invalid App/,
        );
    }
});
