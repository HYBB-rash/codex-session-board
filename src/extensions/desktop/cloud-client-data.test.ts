import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import { readClientData } from "./cloud-client-data.js";
import { loadedBranchSignals, readCurrentCloudActivity } from "./cloud-loaded-activity.js";
import { isThreadId } from "./identity.js";

const account = { accountId: "account", userId: "user" };
const hostId = "chatgpt:account:user";
const id = "00000000-0000-4000-8000-000000000001";
const archiveId = "00000000-0000-4000-8000-000000000002";
const row = {
    threadId: id,
    hostId,
    sourceKind: "chatgpt",
    displayTitle: "Work",
    conversationOrigin: "tpp",
    projectId: "g-p-one",
    sourceUpdatedAt: 20,
};
const detail = {
    conversation_id: id,
    conversation_origin: "tpp",
    is_archived: false,
    gizmo_id: "g-p-one",
    update_time: 20,
    current_node: "reply",
    mapping: {
        prompt: {
            parent: null,
            message: { id: archiveId, author: { role: "user" }, create_time: 16 },
        },
        reply: {
            parent: "prompt",
            message: {
                id: "reply",
                author: { role: "assistant" },
                status: "finished_successfully",
                end_turn: true,
                update_time: 20,
                content: { content_type: "text", parts: ["private reply"] },
            },
        },
    },
};
function query(queryKey: unknown[], data: unknown, state = {}) {
    return {
        queryKey,
        state: { status: "success", fetchStatus: "idle", isInvalidated: false, data, ...state },
    };
}
function fixture(queries: unknown[], online = true) {
    return readClientData(
        {
            readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
            readPage: async (input) => {
                assert(online);
                assert.equal(input.sourceHistory, false);
                return { entries: [row], nextCursor: null };
            },
        },
        { getQueryCache: () => ({ getAll: () => queries }) },
        account,
        () => {},
        () => online,
    );
}

const key = ["chatgpt-conversation", id];
test("client data joins only current local identities and keeps message content in the window", async () => {
    const items = ["g-p-one", "g-p-other"].map((id) => ({
        gizmo: { gizmo: { id, display: { name: id } } },
    }));
    const data = await fixture([
        query(key, detail),
        query(["chatgpt-projects", 20, "v2"], { pages: [{ items }] }),
        query(["chatgpt-conversation", archiveId], { ...detail, conversation_id: archiveId }),
    ]);
    assert(isThreadId(id));
    assert.equal(data.read(id).activity?.phase?.state, "review");
    assert.equal(data.directory.conversations.length, 1);
    assert.equal(data.directory.coverage, "local");
    assert.deepEqual(data.directory.projects, [{ id: "g-p-one", title: "g-p-one" }]);
    assert(!JSON.stringify(data.directory).includes("private reply"));
});

test("a stale query or different account, project or revision never supplies a phase", async () => {
    assert(isThreadId(id));
    for (const invalid of [
        query(key, detail, { status: "error" }),
        query(key, detail, { isInvalidated: true }),
        query(key, detail, { fetchStatus: "fetching" }),
        ...[
            { update_time: 18 },
            { workspace_id: "other" },
            { conversation_id: archiveId },
            { gizmo_id: null },
            { conversation_origin: null },
            { conversation_origin: "other" },
            { is_archived: true },
            { is_temporary_chat: true },
        ].map((fields) => query(key, { ...detail, ...fields })),
    ]) {
        const { read } = await fixture([invalid]);
        assert.equal(read(id).activity, undefined);
    }
    const offline = await fixture([query(key, detail)], false);
    assert.equal(offline.directory.coverage, "offline");
    assert.deepEqual(offline.directory.conversations, []);
});

test("only a matching archive page and detail allow reading the transcript", async () => {
    assert(isThreadId(archiveId) && isThreadId(id));
    const page = (owner: string, thread: string = archiveId) =>
        query(["chatgpt-archived-conversations", 20, true, owner], {
            pages: [{ page: { items: [{ ...detail, id: thread, is_archived: true }] } }],
        });
    const archived = query(["chatgpt-conversation", archiveId], {
        ...detail,
        conversation_id: archiveId,
        is_archived: true,
    });
    const wrong = await fixture([page("other"), archived]);
    assert.throws(() => wrong.transcript(archiveId));
    const data = await fixture([
        page(account.accountId),
        archived,
        page(account.accountId, id),
        query(key, detail),
    ]);
    assert.deepEqual(data.directory.conflicts, [id]);
    assert.throws(() => data.read(id));
    assert.equal(
        data.transcript(archiveId).transcript.turns[0]?.messages[0]?.text,
        "private reply",
    );
});

test("desktop reads never evaluate an App fetcher, including on missing details", async () => {
    const { cloudWorld } = await import("./cloud.js");
    const ports = [
        { get: () => assert.fail("query activation"), set: undefined },
        () => assert.fail("request module"),
        () => {},
        async () => assert.fail("navigation"),
        {
            readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
            readPage: async () => ({ entries: [row], nextCursor: null }),
        },
        () => true,
    ] as const;
    const owner = { ...account, kind: "cloud" } as const;
    await cloudWorld({ ...owner, action: "client-directory" }, ...ports);
    assert(isThreadId(archiveId));
    for (const action of ["read", "archive-transcript"] as const)
        await assert.rejects(cloudWorld({ ...owner, action, id: archiveId }, ...ports), {
            message: cloudIssue.clientPending,
        });
});

test("a displayed pending turn withdraws the previous cached completion", async () => {
    assert(isThreadId(id));
    const data = await fixture([query(key, detail)]);
    assert.equal(data.read(id).activity?.phase?.state, "review");
    data.observeVisible({ id, activity: null });
    assert.equal(data.read(id).activity, null);
    assert.equal(data.directory.conversations[0]?.activity, null);
});

test("an unverifiable closing revision keeps summaries without granting detail or visible-turn access", async () => {
    assert(isThreadId(id));
    let checks = 0;
    const data = await readClientData(
        {
            async readStatus() {
                if (checks++) throw new Error("status unavailable");
                return { hosts: [{ hostId, revision: 1, isComplete: true }] };
            },
            readPage: async () => ({ entries: [row], nextCursor: null }),
        },
        { getQueryCache: () => ({ getAll: () => [query(key, detail)] }) },
        account,
        () => {},
        () => true,
    );
    assert.deepEqual(data.directory.unverified, [id]);
    assert.deepEqual(
        data.directory.conversations.map((row) => row.id),
        [id],
    );
    assert.throws(() => data.read(id));
    data.observeVisible({ id, activity: null });
    assert.equal(data.directory.conversations[0]?.activity, undefined);
});

test("an endless sequence of distinct cursors stops at the client page budget", async () => {
    let calls = 0;
    const data = await readClientData(
        {
            readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
            readPage: async () => ({ entries: [row], nextCursor: String(++calls) }),
        },
        undefined,
        account,
        () => {},
        () => true,
    );
    assert.equal(calls, 200);
    assert.equal(data.directory.conversations.length, 1);
    assert.ok(data.directory.issues.includes(cloudIssue.catalogLimit));
});

async function invokeSelected(input: object, staleOrigin?: string | null) {
    const { parseCloudRequest, cloudWorld } = await import("./cloud.js");
    const command = parseCloudRequest({ id, expectedOrigin: "tpp", ...input });
    assert(
        command.action === "read" ||
            (command.action === "change" && command.sidebarArchive === undefined) ||
            command.action === "open" ||
            command.action === "archive-transcript",
    );
    assert.equal(command.expectedOrigin, "tpp");
    if (staleOrigin !== undefined) {
        assert.throws(
            () => parseCloudRequest({ ...input, id, expectedOrigin: staleOrigin }),
            /origin/,
        );
    }
    const selected =
        staleOrigin === undefined ? command : { ...command, expectedOrigin: staleOrigin };
    return cloudWorld(
        { ...selected, ...account, kind: "cloud" },
        {
            get: () => assert.fail(),
            set: undefined,
            queryClient: { getQueryCache: () => ({ getAll: () => [query(key, detail)] }) },
        },
        () => assert.fail("must not locate a native action"),
        () => {},
        async () => assert.fail("must not navigate"),
        {
            readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
            readPage: async () => ({ entries: [row], nextCursor: null }),
        },
        () => true,
    );
}

test("desktop read, open, archive text and write requests keep the selected origin across the bridge", async (t) => {
    const { parseCloudRequest } = await import("./cloud.js");
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: { querySelector: () => ({ getAttribute: () => archiveId }) },
    });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, "document", original);
        else Reflect.deleteProperty(globalThis, "document");
    });
    const change = { kind: "rename", previousTitle: "before", title: row.displayTitle };
    const write = { action: "change", boardRoute: id, generation: archiveId, change };
    for (const staleOrigin of [null, "other"]) {
        await assert.rejects(invokeSelected({ action: "read" }, staleOrigin), {
            message: cloudIssue.originChanged,
        });
        await assert.rejects(
            invokeSelected({ action: "open", projectId: row.projectId }, staleOrigin),
            { message: cloudIssue.originChanged },
        );
        await assert.rejects(invokeSelected({ action: "archive-transcript" }, staleOrigin), {
            message: cloudIssue.originChanged,
        });
        const denial = await invokeSelected(write, staleOrigin);
        assert(denial && "status" in denial && denial.status === "rejected");
        assert.equal(denial.message, cloudIssue.originChanged);
    }
    assert.partialDeepStrictEqual(await invokeSelected({ action: "read" }), { id, origin: "tpp" });
    assert.throws(() => parseCloudRequest({ action: "read", id, expectedOrigin: {} }));
});

test("Work asynchronous activity vetoes stale completion without inventing a new turn", async () => {
    for (const asyncStatus of [5, 6, 7]) {
        const data = await readClientData(
            {
                readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
                readPage: async () => ({
                    entries: [{ ...row, asyncStatus }],
                    nextCursor: null,
                }),
            },
            {
                getQueryCache: () => ({
                    getAll: () => [query(key, { ...detail, async_status: asyncStatus })],
                }),
            },
            account,
            () => {},
            () => true,
        );
        const current = data.directory.conversations[0];
        assert.equal(current?.id, id);
        assert.equal(current.running, true);
        assert.equal(current.activity, null);
    }
});

test("a stable local revision reuses only directory metadata and rechecks evicted query evidence", async () => {
    let pages = 0;
    let revision = 1;
    const memory = {};
    const read = (queries: unknown[]) =>
        readClientData(
            {
                readStatus: async () => ({ hosts: [{ hostId, revision, isComplete: true }] }),
                readPage: async () => {
                    pages++;
                    return { entries: [row], nextCursor: null };
                },
            },
            { getQueryCache: () => ({ getAll: () => queries }) },
            account,
            () => {},
            () => true,
            memory,
        );
    assert.ok((await read([query(key, detail)])).directory.conversations[0]?.activity);
    assert.equal((await read([])).directory.conversations[0]?.activity, undefined);
    assert.equal(pages, 1);
    revision++;
    await read([]);
    assert.equal(pages, 2);
});

test("an online authenticated visit can use synchronized summaries while the client catalog is attaching", async () => {
    assert(isThreadId(id));
    const previous = (await fixture([])).read(id);
    const catalog = {
        readStatus: async () => ({ hosts: [] }),
        readPage: async () => assert.fail("no attached catalog"),
    };
    for (const online of [true, false]) {
        const data = await readClientData(
            catalog,
            { getQueryCache: () => ({ getAll: () => [query(key, detail)] }) },
            account,
            () => {},
            () => online,
        );
        assert.deepEqual(data.directory.conversations, []);
        const access = (): typeof previous =>
            data.read(id, "tpp", { ...previous, storedOnly: true });
        if (online) {
            assert.ok(data.directory.issues.includes(cloudIssue.localPending));
            assert.equal(access().storedOnly, true);
            assert.equal(access().activity, undefined);
        } else assert.throws(access);
        assert.throws(() => data.read(id));
    }
});

test("missing origins in local summaries or exact details are not evidence for Work", async () => {
    const { conversationOrigin: _source, ...missing } = row;
    const { conversation_origin: _origin, ...unboundDetail } = detail;
    const data = await readClientData(
        {
            readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
            readPage: async () => ({
                entries: [
                    { ...missing, threadId: archiveId },
                    { ...row, threadId: crypto.randomUUID(), conversationOrigin: null },
                    { ...row, threadId: crypto.randomUUID(), conversationOrigin: "other" },
                    row,
                ],
                nextCursor: null,
            }),
        },
        { getQueryCache: () => ({ getAll: () => [query(key, unboundDetail)] }) },
        account,
        () => {},
        () => true,
    );
    assert.deepEqual(
        data.directory.conversations.map((card) => card.id),
        [id],
    );
    assert(isThreadId(id) && isThreadId(archiveId));
    assert.equal(data.read(id, "tpp").activity, undefined);
    assert.throws(() => data.read(id, null), { message: cloudIssue.originChanged });
    assert.throws(() => data.read(archiveId, "tpp"), { message: cloudIssue.clientPending });
    const archived = await fixture([
        query(["chatgpt-archived-conversations", 20, true, account.accountId], {
            pages: [{ page: { items: [{ ...unboundDetail, id: archiveId, is_archived: true }] } }],
        }),
    ]);
    assert.throws(() => archived.read(archiveId, "tpp"), { message: cloudIssue.clientPending });
});

test("an older opposite-origin local row still vetoes a newer stored archive for the same identifier", async () => {
    const local = await fixture([]);
    assert(isThreadId(id));
    const saved = {
        ...local.read(id),
        origin: "tpp",
        archived: true,
        updatedAt: 1_000,
        storedOnly: true as const,
    };
    assert.throws(() => local.read(id, null, saved), { message: cloudIssue.originChanged });
    const verified = local.read(id, "tpp", { ...saved, origin: "tpp" });
    assert.equal(verified.archived, true);
});

function runningBranch() {
    const turnId = crypto.randomUUID();
    const input = {
        id: turnId,
        parent: null,
        children: [] as string[],
        message: { id: turnId, author: { role: "user" }, create_time: 21 },
    };
    const reply = {
        ...detail.mapping.reply,
        id: "reply",
        parent: turnId,
        children: [] as string[],
        message: { ...detail.mapping.reply.message, update_time: 27 },
    };
    const tree: { reply?: typeof reply } & Record<string, typeof input | typeof reply> = {
        [turnId]: input,
    };
    const atoms = {
        jS: { value: id },
        fl: { value: true },
        Od: { value: String(turnId) },
        H: { value: true },
        xG: { value: true },
        uh: { value: row.conversationOrigin },
        zn: { value: row.projectId },
        iU: { value: null as string | null },
        Dm: { value: { [turnId]: { isOptimistic: false } } },
        Jv: { value: tree },
    };
    let reads = 0;
    const scope = {
        set: undefined,
        get<T>(atom: { value: T }) {
            if (atom === atoms.Jv) reads++;
            return atom.value;
        },
    };
    return {
        atoms,
        scope,
        turnId,
        reads: () => reads,
        finish() {
            tree.reply = reply;
            input.children.push("reply");
            atoms.Od.value = "reply";
            atoms.H.value = atoms.xG.value = false;
        },
    };
}

test("only a bound acknowledged Work turn can cross a missing or stale detail after leaving the page", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    assert(isThreadId(id));
    const { atoms, scope, turnId, reads, finish } = runningBranch();
    const signals = loadedBranchSignals(scope, atoms);
    const start = await fixture([]);
    start.observeBackground(signals);
    assert.equal(reads(), 0);
    start.observeVisible({ id, activity: readCurrentCloudActivity(scope, atoms, id) }, signals);
    assert.equal(start.read(id).activity?.phase?.state, "in_progress");
    finish();
    t.mock.timers.tick(280000);
    for (const queries of [[query(key, { ...detail, update_time: 17 })], [], []]) {
        const current = await fixture(queries);
        const count = reads();
        current.observeBackground(signals);
        assert.equal(reads(), count + 1);
        assert.equal(current.read(id).activity?.turnId, turnId);
        assert.equal(current.read(id).activity?.phase?.state, "review");
        assert.equal(current.read(id).activity?.phase?.at, 27);
    }
    t.mock.timers.tick(1800000);
    const expired = await fixture([]);
    expired.observeBackground(signals);
    assert.equal(expired.read(id).activity, undefined);
});
function disturbBranch(atoms: ReturnType<typeof runningBranch>["atoms"], kind: string) {
    assert(atoms.Jv.value.reply);
    if (kind === "project") atoms.zn.value = "g-p-other";
    if (kind === "origin") atoms.uh.value = "other";
    if (kind === "fork") atoms.Jv.value.reply.children.push("next");
    if (kind === "optimistic") atoms.iU.value = crypto.randomUUID();
    if (kind === "busy") atoms.xG.value = true;
    if (kind === "input") atoms.Jv.value.reply.parent = crypto.randomUUID();
    if (kind === "time") atoms.Jv.value.reply.message.update_time = 19;
}

test("a background turn loses its authority on changed access, branch identity, forks or busy signals", async () => {
    assert(isThreadId(id));
    for (const kind of [
        "detached",
        "project",
        "origin",
        "fork",
        "optimistic",
        "busy",
        "input",
        "time",
        "unrelated",
    ]) {
        const { atoms, scope, finish } = runningBranch();
        const signals = loadedBranchSignals(scope, atoms);
        const start = await fixture([]);
        start.observeVisible({ id, activity: readCurrentCloudActivity(scope, atoms, id) }, signals);
        finish();
        if (kind === "detached") signals.bound.clear();
        disturbBranch(atoms, kind);
        const current = await fixture(kind === "unrelated" ? [query(key, detail)] : []);
        current.observeBackground(signals);
        assert.equal(current.read(id).activity?.phase, undefined, kind);
    }
});

test("a passive native acknowledgement starts a short turn without waiting for a page or a cache refresh", async () => {
    assert(isThreadId(id));
    const { atoms, scope, turnId, reads, finish } = runningBranch();
    const ack = { isOptimistic: true, omittedErrorChildCount: 0 };
    const stream = { value: null as null | string };
    const native = {
        ...atoms,
        mD: { value: [id] },
        LT: stream,
        Dm: { value: { [turnId]: ack } },
        fY: {
            value: {
                promptMessageId: turnId,
                requestId: turnId,
                isTemporaryChat: false,
                retryPending: false,
            },
        },
    };
    let change = () => {};
    const signals = loadedBranchSignals(
        {
            ...scope,
            watch(fn) {
                change = () => fn(scope);
                change();
                return () => {};
            },
        },
        native,
    );
    signals.watch(() => {});
    const start = await fixture([]);
    start.observeBackground(signals);
    stream.value = crypto.randomUUID();
    change();
    assert.equal(reads(), 0);
    assert.equal(readCurrentCloudActivity(scope, native, id), null);
    ack.isOptimistic = false;
    change();
    const count = reads();
    finish();
    change();
    stream.value = null;
    change();
    assert.equal(reads(), count, "no subscription to message tree deltas");
    const after = await fixture([]);
    after.observeBackground(signals);
    assert.equal(after.read(id).activity?.phase?.state, "review");
    const cold = loadedBranchSignals(scope, native);
    const reopened = await fixture([]);
    reopened.observeBackground(cold);
    assert.equal(reopened.read(id).activity, undefined);
});

test("visible acknowledgement, current identity and branch order are required after a background confirmation", async () => {
    assert(isThreadId(id));
    const { atoms, scope, finish, turnId } = runningBranch();
    const signals = loadedBranchSignals(scope, atoms);
    const start = await fixture([]);
    start.observeVisible({ id, activity: readCurrentCloudActivity(scope, atoms, id) }, signals);
    finish();
    const confirmed = await fixture([]);
    confirmed.observeBackground(signals);
    assert.equal(confirmed.read(id).activity?.phase?.state, "review");
    for (const extra of [
        { Wb: { value: true } },
        { HZ: { value: "fork" } },
        { LT: { value: crypto.randomUUID() } },
        { xG: { value: true } },
    ]) {
        assert.equal(readCurrentCloudActivity(scope, { ...atoms, ...extra }, id), null);
    }
    assert(atoms.Jv.value.reply);
    atoms.Jv.value.reply.children.push("later");
    const conflict = await fixture([]);
    conflict.observeBackground(signals);
    assert.equal(conflict.read(id).phaseConflict, "branch");
    assert.equal(conflict.read(id).activity, null);
    atoms.Jv.value.reply.children.pop();
    atoms.zn.value = "g-p-other";
    const changed = await fixture([]);
    const activity = readCurrentCloudActivity(scope, atoms, id);
    assert.equal(activity?.turnId, turnId);
    changed.observeVisible({ id, activity }, signals);
    assert.equal(changed.read(id).activity, null);
    assert.equal(changed.read(id).phaseConflict, "branch");
});

test("checking an unrelated selection never reads an acknowledged background tree", async () => {
    assert(isThreadId(id) && isThreadId(archiveId));
    const { atoms, scope, finish, reads } = runningBranch();
    const signals = loadedBranchSignals(scope, atoms);
    (await fixture([])).observeVisible(
        { id, activity: readCurrentCloudActivity(scope, atoms, id) },
        signals,
    );
    finish();
    const count = reads();
    const after = await fixture([]);
    after.observeBackground(signals, undefined, archiveId);
    assert.equal(reads(), count);
    after.observeBackground(signals, undefined, id);
    assert.equal(reads(), count + 1);
    assert.equal(after.read(id).activity?.phase?.state, "review");
});

test("only a matching visible live assignment can precede indexing and it never enters the native catalogue", async () => {
    assert(isThreadId(id));
    const turnId = crypto.randomUUID();
    const active = { id, mode: "work" as const, projectId: null, turnId };
    const activity = {
        turnId,
        promptAt: 10,
        replyAt: null,
        phase: {
            turnId,
            state: "in_progress" as const,
            terminal: false,
            at: 10,
            key: "live",
            reason: "running",
        },
    };
    const data = await readClientData(
        {
            readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
            readPage: async () => ({ entries: [{ ...row, threadId: "broken" }], nextCursor: null }),
        },
        undefined,
        account,
        () => {},
        () => true,
    );
    data.observeVisible({ id, activity, submission: { ...active, turnId: crypto.randomUUID() } });
    assert(!data.directory.nativeSubmission);
    data.observeVisible({ id, activity: null, submission: active });
    assert(!data.directory.nativeSubmission);
    data.observeVisible({ id, activity, submission: active });
    assert.deepEqual(data.directory.nativeSubmission, active);
    assert.equal(data.directory.conversations.length, 0);
    assert.throws(() => data.read(id));
    const indexed = await fixture([]);
    indexed.observeVisible({ id, activity, submission: active });
    assert(!indexed.directory.nativeSubmission);
});
