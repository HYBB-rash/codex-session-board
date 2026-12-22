import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeCloudCardId } from "../dist/extensions/desktop/identity.js";
import { activeIdentities, clientDirectory, entry, workspace } from "./session-directory.mjs";

const owner = workspace("overlap");
const first = entry("00000000-0000-4000-8000-000000000001", "work");
const work = entry("00000000-0000-4000-8000-000000000002", "work");
const third = entry("00000000-0000-4000-8000-000000000003", "work");
const key = (row) => encodeCloudCardId(owner.accountScope, row.threadId);

for (const [name, warm, pages] of [
    ["disjoint pages", false, [[first, work], [third]]],
    [
        "cold overlap",
        false,
        [
            [first, work],
            [work, third],
        ],
    ],
    [
        "reordered overlap on refresh",
        true,
        [
            [work, first],
            [third, first],
        ],
    ],
]) {
    test(name, async () => {
        const { client, snapshot } = clientDirectory(owner);
        if (warm) {
            client.pages = [[first, work]];
            assert.deepEqual(
                activeIdentities(await snapshot(), owner.accountScope),
                new Set([key(first), key(work)]),
            );
        }
        client.pages = pages;
        const result = await snapshot();
        assert.deepEqual(
            activeIdentities(result, owner.accountScope),
            new Set([key(first), key(work), key(third)]),
            result.cloudIssues.join(", "),
        );
        assert.deepEqual(result.cloudIssues, []);
    });
}

test("an origin conflict cannot suppress other unambiguous identities", async () => {
    const chat = entry(first.threadId, "chat");
    const added = entry(third.threadId, "chat");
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
