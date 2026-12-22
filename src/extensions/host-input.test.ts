import assert from "node:assert/strict";
import test from "node:test";
import { emptyRecord, encodeTurnInput } from "./activity.js";
import {
    cachedInput,
    differentHead,
    needsInputConfirmation,
    readInput,
    saveInput,
} from "./host-input.js";

const oldKey = encodeTurnInput("old", ["prompt"]);
const current = {
    ...emptyRecord,
    version: 3,
    inputKey: oldKey,
    confirmedInputKey: oldKey,
    inputVersion: 1,
};
const key = encodeTurnInput("latest", ["new"]);
const hint = { ledger: "owner", version: 3, key, inputVersion: 2 };
const partial = { id: "latest", status: "completed", itemsView: "notLoaded", items: [] };

test("a cached reminder preserves a badge but never acknowledges or supplies an archive input", () => {
    const restored = cachedInput(hint, "owner", current, partial);
    const observation = { ...readInput(current, restored, partial), turnId: partial.id };
    assert.equal(observation.inputKey, null);
    assert.equal(observation.inputVersion, 2);
    assert.equal(needsInputConfirmation(current, observation), true);
    assert.equal(differentHead(observation, partial), true);
    assert.deepEqual(saveInput(current, observation, partial, true), {});
    const full = { ...partial, itemsView: "summary", items: [{ type: "userMessage", id: "new" }] };
    assert.equal(differentHead(observation, full), false);
    assert.deepEqual(saveInput(current, observation, full, true), {
        inputVersion: 2,
        inputKey: key,
        confirmedInputKey: key,
    });
    assert.equal(differentHead(observation, { ...full, id: "replacement" }), true);
});

test("a reminder from another journal, revision or branch cannot tag the current turn", () => {
    for (const invalid of [
        { ledger: "other" },
        { version: 4 },
        { key: oldKey },
        { key: "malformed" },
        { inputVersion: -1 },
    ])
        assert.equal(cachedInput({ ...hint, ...invalid }, "owner", current, partial), undefined);
    const correction = { ...current, inputKey: encodeTurnInput("old", ["prompt", "correction"]) };
    assert.equal(
        needsInputConfirmation(
            correction,
            readInput(correction, undefined, { ...partial, id: "old" }),
        ),
        true,
    );
    assert.equal(
        needsInputConfirmation(correction, readInput(correction, undefined, partial)),
        false,
    );
});
