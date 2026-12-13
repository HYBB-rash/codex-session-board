import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeCloudCardId } from "../dist/extensions/desktop/identity.js";
import { activeIdentities, clientDirectory, entry, workspace } from "./session-directory.mjs";

const owner = workspace("overlap");
const chat = entry("00000000-0000-4000-8000-000000000001", "chat");
const work = entry("00000000-0000-4000-8000-000000000002", "work");
const added = entry("00000000-0000-4000-8000-000000000003", "chat");
const key = (row) => encodeCloudCardId(owner.accountScope, row.threadId);

for (const [name, warm, pages] of [
    ["disjoint pages", false, [[chat, work], [added]]],
    [
        "cold overlap",
        false,
        [
            [chat, work],
            [work, added],
        ],
    ],
    [
        "reordered overlap on refresh",
        true,
        [
            [work, chat],
            [added, chat],
        ],
    ],
]) {
    test(name, async () => {
        const { client, snapshot } = clientDirectory(owner);
        if (warm) {
            client.pages = [[chat, work]];
            assert.deepEqual(
                activeIdentities(await snapshot(), owner.accountScope),
                new Set([key(chat), key(work)]),
            );
        }
        client.pages = pages;
        const result = await snapshot();
        assert.deepEqual(
            activeIdentities(result, owner.accountScope),
            new Set([key(chat), key(work), key(added)]),
            result.cloudIssues.join(", "),
        );
        assert.deepEqual(result.cloudIssues, []);
    });
}

test("an origin conflict cannot suppress other unambiguous identities", async () => {
    const { client, snapshot } = clientDirectory(owner);
    client.pages = [
        [chat, work],
        [entry(chat.threadId, "work"), added],
    ];
    const result = await snapshot();
    const identities = activeIdentities(result, owner.accountScope);
    assert.deepEqual(identities, new Set([key(work), key(added)]));
    assert.match(result.cloudIssues.join(", "), /冲突/);
    assert.deepEqual(client.saves, []);
});
