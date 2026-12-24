import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import { cloudConversation } from "../cloud-directory.js";
import { cloudWorld } from "./cloud.js";
import { type ArchiveModule, clientArchive, readArchiveFact } from "./cloud-archive.js";

const owner = { accountId: "workspace", userId: "user", generation: crypto.randomUUID() };
const detail = {
    conversation_id: crypto.randomUUID(),
    workspace_id: owner.accountId,
    is_archived: false,
    update_time: 20,
};
const row = cloudConversation({ ...detail, conversation_origin: "tpp" }, true);
const scope = { get: <T>(atom: { value: T }) => atom.value, set: undefined };

function native(value: unknown) {
    const actions: ArchiveModule = {
        Ad: () => true,
        Vv: () => value,
        V6: { value: "regular" },
        Kw: { value: owner.userId },
        MS: { value: false },
        eZ: () => true,
        Request: { safeGet: async () => value },
        q: (_, __, callback) => callback.onManualArchiveSuccess(),
    };
    return actions;
}

for (const fields of [{}, { conversation_origin: null }, { conversation_origin: "unknown" }]) {
    const kind = JSON.stringify(fields);
    test(`a stored Work summary cannot supply a missing archive readback identity: ${kind}`, async () => {
        const actions = native({ ...detail, ...fields });
        await assert.rejects(
            readArchiveFact(
                () => actions,
                owner,
                row,
                () => {},
            ),
            { message: cloudIssue.archiveIdentity },
        );
    });
    test(`a cached archive candidate must independently match the Work origin: ${kind}`, () => {
        const actions = native({ ...detail, ...fields });
        assert.throws(() => clientArchive(scope, () => actions, actions, owner, row), {
            message: cloudIssue.archiveChanged,
        });
    });
}

test("verified Work rows can archive with and without a matching cached candidate", async () => {
    const actions = native({ ...detail, conversation_origin: "tpp" });
    const fact = await readArchiveFact(
        () => actions,
        owner,
        row,
        () => {},
    );
    for (const cache of [actions, native(undefined)]) {
        const send = clientArchive(
            scope,
            () => cache,
            cache,
            owner,
            { ...row, storedOnly: true },
            fact,
        );
        assert.equal(await send(), "archived");
    }
});

test("archive readback checks native idle across the exact read and discards the body", async () => {
    const command = {
        ...owner,
        kind: "cloud",
        action: "archive-fact",
        id: row.id,
        origin: "tpp",
        receipt: crypto.randomUUID(),
    } as const;
    let idle = true;
    const actions = native({ ...detail, conversation_origin: "tpp", mapping: { secret: "body" } });
    actions.Ad = () => idle;
    const read = () =>
        cloudWorld(
            command,
            scope,
            () => ({ ...actions }),
            () => {},
            async () => {},
            undefined,
            () => true,
        );
    const result = await read();
    assert.deepEqual(result, {
        receipt: command.receipt,
        finished: false,
        row: cloudConversation({ ...detail, id: row.id, conversation_origin: "tpp" }),
    });
    actions.Request = {
        safeGet: async () => {
            idle = false;
            return { ...detail, conversation_origin: "tpp" };
        },
    };
    await assert.rejects(read(), { message: cloudIssue.archiveUnavailable });
});
