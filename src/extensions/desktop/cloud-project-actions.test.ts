import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../cloud-directory.js";
import { cloudWorld } from "./cloud.js";
import { readCloudProjectTargets } from "./cloud-project-actions.js";

const work = cloudConversation({
    id: "10000000-0000-4000-8000-000000000000",
    conversation_origin: "tpp",
    is_archived: false,
    gizmo_id: "g-p-current",
});
const move = "move-chatgpt-conversation-to-project";
const remove = "remove-chatgpt-conversation-from-project";

function fixture(projectId = work.projectId, active = () => {}) {
    const detail = {};
    const scope = {
        get: () => assert.fail("unexpected scope read"),
        set: undefined,
        query: {
            async getOrFetch(query: unknown, id: string) {
                assert.equal(query, detail);
                assert.equal(id, work.id);
                return {
                    conversation_id: work.id,
                    gizmo_id: projectId,
                    conversation_origin: "tpp",
                };
            },
        },
    };
    function option(id: string, enabled: boolean) {
        return { id: `${move}:${id}`, enabled, messageValues: { projectName: id } };
    }
    const capability = {
        async xE() {
            active();
        },
        mJ: () => [
            {
                id: move,
                enabled: true,
                submenu: [
                    option("g-p-allowed", true),
                    option("g-p-restricted", false),
                    option("g-p-current", true),
                    option("invalid", true),
                ],
            },
            { id: remove, enabled: true },
        ],
    };
    return () =>
        readCloudProjectTargets(
            scope,
            (markers) =>
                markers.includes("chatGptConversationQueryById$:()=>")
                    ? { chatGptConversationQueryById$: detail }
                    : capability,
            work,
            () => {},
        );
}

test("cloud project targets respect the conversation's enabled App menu actions", async () => {
    assert.deepEqual(await fixture()(), {
        current: "g-p-current",
        projects: [{ id: "g-p-allowed", title: "g-p-allowed" }],
        canRemove: true,
    });
});

test("a different cached App project cannot supply the permitted destinations", async () => {
    await assert.rejects(
        fixture("g-p-stale", () => assert.fail("stale detail opened the project menu"))(),
        /会话资料仍在更新/,
    );
});

test("the App transport uses the verified project and clears it through the same conversation route", async () => {
    const accountId = "workspace";
    const userId = "user";
    const page = "20000000-0000-4000-8000-000000000000";
    const anchor = { getAttribute: () => page };
    const document = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: { querySelector: () => anchor },
    });
    let projectId: string | null = "g-p-current";
    const confirmed: Array<string | null> = [];
    const nativeDetail = () => ({
        conversation_id: work.id,
        conversation_origin: work.origin,
        is_archived: false,
        gizmo_id: projectId,
    });
    const scope = {
        get: () => assert.fail("unexpected scope read"),
        set: undefined,
        query: { getOrFetch: async () => nativeDetail() },
    };
    const request = {
        async safePatch(
            path: string,
            request: {
                expectedIdentity: unknown;
                retry: unknown;
                assertRequestCurrent(): void;
                requestBody: { gizmo_id: string };
                parameters: unknown;
            },
        ) {
            assert.equal(path, "/conversation/{conversation_id}");
            assert.deepEqual(request.expectedIdentity, { accountId, userId });
            assert.deepEqual(request.parameters, { path: { conversation_id: work.id } });
            assert.equal(request.retry, "never");
            request.assertRequestCurrent();
            projectId = request.requestBody.gizmo_id || null;
            confirmed.push(projectId);
        },
    };
    const bindings: Record<string, Record<string, unknown>> = {
        "Request:()=>": { Request: request },
        'safeGet("/conversation/{conversation_id}"': { C: async () => nativeDetail() },
        "chatGptConversationQueryById$:()=>": { chatGptConversationQueryById$: {} },
        move_conversation_to_snorlax_error: {
            async xE() {},
            mJ: () => [
                {
                    id: move,
                    enabled: true,
                    submenu: [
                        {
                            id: `${move}:g-p-target`,
                            enabled: true,
                            messageValues: { projectName: "Target" },
                        },
                    ],
                },
                { id: remove, enabled: true },
            ],
        },
        '"chatgpt-archived-conversations"': {
            g6() {},
            sY(_scope: unknown, id: string, action: string) {
                assert.equal(id, work.id);
                assert.equal(action, "refresh");
            },
        },
    };
    const mutate = (destination: string | null) =>
        cloudWorld(
            {
                kind: "cloud",
                action: "change",
                id: work.id,
                boardRoute: page,
                generation: page,
                accountId,
                userId,
                change: { kind: "project", projectId: destination, previousProjectId: projectId },
            },
            scope,
            (markers) => bindings[markers[0] ?? ""] ?? {},
            () => {},
            async () => assert.fail("project adjustment navigated the window"),
        );
    try {
        assert.equal(((await mutate("g-p-private")) as { status: string }).status, "rejected");
        assert.equal(((await mutate("g-p-target")) as { status: string }).status, "confirmed");
        assert.equal(((await mutate(null)) as { status: string }).status, "confirmed");
        assert.deepEqual(confirmed, ["g-p-target", null]);
    } finally {
        if (document) Object.defineProperty(globalThis, "document", document);
        else Reflect.deleteProperty(globalThis, "document");
    }
});
