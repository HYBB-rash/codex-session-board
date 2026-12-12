import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../cloud-directory.js";
import type { CloudChange } from "./cloud-mutation.js";
import { changeWithClient } from "./cloud-native-actions.js";

const command = {
    kind: "cloud",
    action: "change",
    accountId: "account",
    userId: "user",
    boardRoute: "board",
    generation: "visit",
} as const;
const scope = { get: () => assert.fail(), set: undefined };
const row = cloudConversation(
    {
        conversation_id: "00000000-0000-4000-8000-000000000001",
        title: "Work",
        is_archived: false,
        conversation_origin: "tpp",
        current_node: "answer",
        mapping: {
            prompt: {
                parent: null,
                message: {
                    id: "00000000-0000-4000-8000-000000000002",
                    author: { role: "user" },
                    create_time: 12,
                },
            },
            answer: {
                parent: "prompt",
                message: {
                    id: "reply",
                    author: { role: "assistant" },
                    status: "finished_successfully",
                    end_turn: true,
                    update_time: 20,
                    content: { parts: ["answer"] },
                },
            },
        },
    },
    true,
);

test("user actions use the native client and require an explicit archive receipt or matching local readback", async (t) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: { querySelector: () => ({ getAttribute: () => "visit" }) },
    });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, "document", original);
        else Reflect.deleteProperty(globalThis, "document");
    });
    let loaded = row;
    const calls: string[] = [];
    let result = "undone";
    const mutate = (change: CloudChange) =>
        changeWithClient(
            { ...command, id: row.id, change },
            scope,
            () => ({
                tx(target) {
                    assert.equal(target.optimistic, false);
                    assert.equal(target.conversationId, row.id);
                    calls.push("archive");
                    if (result === "rejected")
                        throw Object.assign(new Error("denied"), { status: 403 });
                    return { promise: Promise.resolve(result) };
                },
                async iG() {
                    calls.push("restore");
                    loaded = row;
                },
                async Nw(input) {
                    input.assertRequestCurrent();
                    calls.push("rename");
                },
            }),
            async () => loaded,
            () => {},
        );
    const archive = { kind: "archive", archived: true, updatedAt: 20 } as const;
    const turn = { turnId: "00000000-0000-4000-8000-000000000002", endedAt: 20 };
    assert.equal((await mutate(archive)).status, "rejected");
    assert.equal((await mutate({ ...archive, turn: { ...turn, endedAt: 21 } })).status, "rejected");
    assert.deepEqual(calls, []);
    assert.equal((await mutate({ ...archive, turn })).status, "rejected");
    result = "rejected";
    assert.equal((await mutate({ ...archive, turn })).status, "rejected");
    result = "archived";
    const archived = await mutate({ ...archive, turn });
    assert.equal(archived.status, "confirmed");
    loaded = archived.row;
    assert.equal((await mutate({ ...archive, archived: false })).status, "confirmed");
    assert.equal(
        (await mutate({ kind: "rename", title: "New", previousTitle: "Work" })).status,
        "pending",
    );
    assert.deepEqual(calls, ["archive", "archive", "archive", "restore", "rename"]);
});
