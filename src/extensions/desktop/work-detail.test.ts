import assert from "node:assert/strict";
import { test } from "node:test";
import { loadedBranchSignals } from "./cloud-loaded-activity.js";
import { watchClientCache } from "./cloud-passive.js";
import { encodeCloudCardId } from "./identity.js";
import { readWorkMessages, type WorkAccess, type WorkSession, workReviews } from "./work-detail.js";

const threadId = crypto.randomUUID();
const accountScope = "scope";
const generation = crypto.randomUUID();
const messageId = crypto.randomUUID();
const turnId = crypto.randomUUID();

function card(thread = threadId): WorkSession {
    const id = encodeCloudCardId(accountScope, thread);
    return {
        id,
        cloudManaged: true,
        canOpen: true,
        archived: false,
        readOnly: false,
        source: "cloud",
        cloudSource: "work",
        threadId: thread,
        accountScope,
        accessId: JSON.stringify([generation, id, "tpp"]),
        projectId: null,
        state: "review",
        updatedAt: 20,
        cloudArchiveTurn: { turnId, messageId, state: "review", endedAt: 20 },
    };
}
function detail(text = "**current** answer") {
    const message = {
        id: messageId,
        status: "finished_successfully",
        author: { role: "assistant" },
        end_turn: true,
        content: { content_type: "text", parts: [text] },
    };
    return {
        conversation_id: threadId,
        conversation_origin: "tpp",
        is_archived: false,
        update_time: 20,
        current_node: messageId,
        mapping: { [messageId]: { message, parent: null } },
    };
}
function query(fields = {}) {
    return {
        queryKey: ["chatgpt-conversation", threadId],
        state: {
            status: "success",
            fetchStatus: "idle",
            isInvalidated: false,
            data: { ...detail(), ...fields },
        },
    };
}
function access(
    queries: unknown[],
    fetch: WorkAccess["fetch"] = async () => assert.fail("unexpected query"),
    branches?: ReturnType<typeof loadedBranchSignals>,
): WorkAccess {
    const client = { getQueryCache: () => ({ getAll: () => queries }) };
    const listener = watchClientCache(new EventTarget(), client, "owner", "watch", branches);
    assert(listener);
    return {
        generation,
        accountScope,
        listener,
        fetch,
        current: () => assert(listener.current()),
        accountId: "account",
    };
}

test("Work excerpts use only the matching completed review in the native cache", async () => {
    const session = card();
    const cached = access([query()]);
    assert.equal(workReviews(cached, [session]).get(session.id), "current answer");
    assert.deepEqual(await readWorkMessages(cached, session), [
        { role: "assistant", text: "**current** answer" },
    ]);
    assert.equal(workReviews(cached, [{ ...session, state: "deferred" }]).size, 0);
    assert.equal(
        workReviews(cached, [{ ...session, cloudArchiveTurn: { snapshot: "old" } }]).size,
        0,
    );
    assert.equal(
        workReviews(
            access([]),
            Array.from({ length: 100 }, () => card(crypto.randomUUID())),
        ).size,
        0,
    );
    for (const fields of [
        { is_archived: true },
        { is_temporary_chat: true },
        { is_read_only: true },
        { workspace_id: "foreign" },
        { conversation_origin: "other" },
        { conversation_id: crypto.randomUUID() },
        { update_time: 19 },
        { gizmo_id: "g-p-other" },
    ]) {
        assert.equal(workReviews(access([query(fields)]), [session]).size, 0);
    }
    for (const fields of [
        { accountScope: "other" },
        { accessId: "revoked" },
        { source: "codex" },
        { cloudSource: "unknown" },
        { archived: true },
        { canOpen: false },
        { readOnly: true },
    ]) {
        await assert.rejects(readWorkMessages(cached, { ...session, ...fields }), {
            assistanceIssue: "workChanged",
        });
    }
});

test("a loaded branch takes precedence, with no fallback to another project or optimistic text", () => {
    const loaded = detail("selected");
    const fields = {
        fl: true,
        Od: messageId,
        Jv: loaded.mapping,
        uh: "tpp",
        zn: null as string | null,
        iU: null as string | null,
    };
    const atoms = Object.fromEntries(
        Object.entries(fields).map(([name]) => [name, { value: name }]),
    );
    const branches = loadedBranchSignals(
        { get: (atom) => fields[atom.value as keyof typeof fields] as never, set: undefined },
        atoms,
    );
    const cached = access([query()], undefined, branches);
    const session = card();
    assert.equal(workReviews(cached, [session]).get(session.id), "selected");
    fields.zn = "g-p-other";
    assert.equal(workReviews(cached, [session]).size, 0);
    fields.zn = null;
    fields.iU = "pending";
    assert.equal(workReviews(cached, [session]).size, 0);
});

test("reads coalesce by account and id, limit concurrency and only trust the owned cache", async () => {
    const rows: unknown[] = [];
    const ids: string[] = [];
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    const current = access(rows, async (id) => {
        ids.push(id);
        await promise;
        return detail("not in query cache");
    });
    const first = readWorkMessages(current, card());
    const second = readWorkMessages(current, card());
    const other = readWorkMessages(current, card(crypto.randomUUID()));
    await assert.rejects(readWorkMessages(current, card(crypto.randomUUID())), {
        assistanceIssue: "workBusy",
    });
    assert.equal(ids.length, 2);
    rows.push(query());
    resolve();
    assert.deepEqual(await first, await second);
    assert.equal((await first)[0]?.text, "**current** answer");
    assert.deepEqual(await other, []);
});

test("a rate limited read pauses later fetches but does not block valid cached messages", async () => {
    const rows: unknown[] = [];
    const current = access(rows, async () => {
        throw new Error("429");
    });
    await assert.rejects(readWorkMessages(current, card()), { assistanceIssue: "workFailed" });
    await assert.rejects(readWorkMessages(current, card()), { assistanceIssue: "workBusy" });
    rows.push(query());
    assert.equal((await readWorkMessages(current, card())).length, 1);
});
