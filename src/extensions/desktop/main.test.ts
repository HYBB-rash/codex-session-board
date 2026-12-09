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
        { action: "directory" },
        { action: "history", archived: false, offset: 0 },
        { action: "history", archived: true, offset: 100 },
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

test("only the host can attach an interrupted App directory checkpoint", async () => {
    const request = {
        kind: "cloud",
        action: "directory",
        accountId: "workspace",
        userId: "user",
        checkpoint: { stage: "untrusted" },
    };
    const source = async (script: string) => script.split("\n").at(-1);
    const dispatch = {
        change: async () => assert.fail("unexpected cloud mutation"),
        read: (_: unknown, send: () => Promise<unknown>) => send(),
    };
    const raw = await boardDesktopRequest(source, request, dispatch);
    assert.doesNotMatch(String(raw), /checkpoint/);
    const trusted = await boardDesktopRequest(source, request, {
        ...dispatch,
        checkpoint: { stage: "projects", rows: [] },
    });
    assert.match(String(trusted), /"checkpoint":\{"stage":"projects","rows":\[\]\}/);
});
