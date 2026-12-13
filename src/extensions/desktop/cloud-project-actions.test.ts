import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../cloud-directory.js";
import { cloudWorld, parseCloudRequest } from "./cloud.js";

const work = cloudConversation({
    id: "10000000-0000-4000-8000-000000000000",
    conversation_origin: "tpp",
    is_archived: false,
    gizmo_id: "g-p-current",
});
test("project selection never prefetches permissions or dispatches a move", async () => {
    const owner = { kind: "cloud", accountId: "workspace", userId: "user", id: work.id } as const;
    const ports = [
        { get: () => assert.fail(), set: undefined },
        () => assert.fail(),
        () => {},
        async () => assert.fail(),
    ] as const;
    const lookup = { ...owner, action: "project-targets" };
    await assert.rejects(
        cloudWorld(lookup as unknown as Parameters<typeof cloudWorld>[0], ...ports),
        /客户端原生菜单/,
    );
    assert.throws(() => parseCloudRequest(lookup));
    const request = {
        ...owner,
        action: "change",
        boardRoute: work.id,
        generation: work.id,
        retryPending: true,
        change: { kind: "project", projectId: null, previousProjectId: work.projectId },
    };
    assert.throws(() => parseCloudRequest(request), /客户端原生菜单/);
    const result = await cloudWorld(
        request as unknown as Parameters<typeof cloudWorld>[0],
        ...ports,
    );
    assert.deepEqual(result, { status: "rejected", message: "请在客户端原生菜单中调整会话项目" });
});
