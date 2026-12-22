import assert from "node:assert/strict";
import { test } from "node:test";
import { sidebarDetached } from "../../sidebar/contract.js";
import { cloudConversation } from "../cloud-directory.js";
import { parseCloudRequest } from "./cloud.js";
import {
    type CloudChange,
    cloudArchiveSelection,
    confirmedCloudArchiveTurn,
    parseCloudWrite,
} from "./cloud-mutation.js";
import { changeWithClient } from "./cloud-native-actions.js";
import { withSidebarArchive } from "./sidebar-archive.js";

const command = {
    kind: "cloud",
    action: "change",
    accountId: "account",
    userId: "user",
    boardRoute: "board",
    generation: "visit",
} as const;
const scope = { get: <T>(atom: { value: T }) => atom.value, set: undefined };
const native = {
    Ad: () => true,
    Vv: () => undefined,
    V6: { value: "regular" },
    Kw: { value: "user" },
    MS: { value: false },
    eZ: () => true,
};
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
                ...native,
                q(_, conversationId, target) {
                    assert.equal(target.optimistic, false);
                    assert.equal(conversationId, row.id);
                    calls.push("archive");
                    if (result === "rejected")
                        throw Object.assign(new Error("denied"), { status: 403 });
                    if (result === "archived") target.onManualArchiveSuccess();
                    else target.onArchiveUndoSuccess();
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
    const turn = confirmedCloudArchiveTurn(row);
    assert(turn);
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

for (const origin of ["tpp"]) {
    test(`${origin ?? "work"} only dispatches the selected dated message through the native archive action`, async (t) => {
        const original = Object.getOwnPropertyDescriptor(globalThis, "document");
        const boardRoute = crypto.randomUUID(),
            generation = crypto.randomUUID();
        Object.defineProperty(globalThis, "document", {
            configurable: true,
            value: { querySelector: () => ({ getAttribute: () => generation }) },
        });
        t.after(() => {
            if (original) Object.defineProperty(globalThis, "document", original);
            else Reflect.deleteProperty(globalThis, "document");
        });
        const turn = confirmedCloudArchiveTurn(row);
        const activity = row.activity;
        assert(turn && activity?.phase);
        const phase = activity.phase;
        const change = { kind: "archive", archived: true, updatedAt: 20, turn };
        const commandWithTurn = parseCloudWrite(row.id, { boardRoute, generation, change });
        assert.equal(commandWithTurn.boardRoute, boardRoute);
        let sent = 0;
        const attempt = async (current: typeof row, retire = false) => {
            let active = true;
            const result = await changeWithClient(
                { ...command, ...commandWithTurn },
                scope,
                () => ({
                    ...native,
                    q(_, _id, feedback) {
                        sent++;
                        feedback.onManualArchiveSuccess();
                    },
                }),
                async () => {
                    active = !retire;
                    return { ...current, origin };
                },
                () => {
                    if (!active) throw Error("retired visit");
                },
            );
            return result.status;
        };
        const other = JSON.stringify([phase.turnId, "review", ["message", "regenerated"]]);
        const replaced = { ...row, activity: { ...activity, phase: { ...phase, key: other } } };
        assert.equal(await attempt(replaced), "rejected");
        assert.equal(await attempt(row, true), "rejected");
        const wait = { ...phase, at: null, terminal: false, state: "blocked" as const };
        assert.equal(
            await attempt({ ...row, activity: { ...activity, phase: wait, waiting: "approval" } }),
            "rejected",
        );
        assert.equal(
            await attempt({ ...row, activity: { ...activity, handoff: true, phase: null } }),
            "rejected",
        );
        assert.equal(
            await attempt({
                ...row,
                activity: {
                    ...activity,
                    phase: { ...phase, at: null },
                    replyAt: null,
                    verifiedReply: "reply",
                },
            }),
            "rejected",
        );
        assert.equal(sent, 0);
        assert.equal(await attempt(row), "confirmed");
        assert.equal(sent, 1);
    });
}

function sidebarWrite(expectedOrigin: "tpp") {
    const turn = confirmedCloudArchiveTurn(row);
    assert(turn);
    const request = {
        id: row.id,
        action: "change",
        expectedOrigin,
        sidebarArchive: crypto.randomUUID(),
        generation: crypto.randomUUID(),
        change: { kind: "archive", archived: true, updatedAt: 20, turn },
    };
    const parsed = parseCloudRequest(request);
    assert(parsed.action === "change" && parsed.sidebarArchive);
    return { ...parsed, userId: "user", accountId: "workspace" };
}

test("the sidebar capability cannot authorize other cloud paths, retries, mixed owners or undated archives", () => {
    const write = sidebarWrite("tpp");
    for (const action of [
        "new",
        "open",
        "read",
        "client-directory",
        "archive-transcript",
        "loaded-activity",
        "client-probe",
    ]) {
        assert.throws(() => parseCloudRequest({ ...write, action }), /sidebar/);
    }
    for (const invalid of [
        { boardRoute: crypto.randomUUID() },
        { generation: "bad" },
        { sidebarArchive: "bad" },
        { expectedOrigin: undefined },
        { retryPending: true },
        { change: { ...write.change, archived: false } },
        { change: { ...write.change, turn: undefined } },
        { change: { kind: "rename", title: "new", previousTitle: "old" } },
    ])
        assert.throws(() => parseCloudRequest({ ...write, ...invalid }), /sidebar|archive/);
});

for (const origin of ["tpp"] as const) {
    test(`${origin ?? "work"} requires the same mounted sidebar, identity and terminal message before and after native dispatch`, async (t) => {
        const original = Object.getOwnPropertyDescriptor(globalThis, "document");
        const container = Object.assign(new EventTarget(), {
            isConnected: true,
            matches: () => true,
            closest: () => null,
            checkVisibility: () => true,
        }) as unknown as HTMLElement;
        let mounts = [container];
        Object.defineProperty(globalThis, "document", {
            configurable: true,
            value: { querySelectorAll: () => mounts },
        });
        t.after(() => {
            if (original) Object.defineProperty(globalThis, "document", original);
            else Reflect.deleteProperty(globalThis, "document");
        });
        let active = true,
            reads = 0,
            writes = 0;
        const write = sidebarWrite(origin);
        const send = async (
            request = write,
            result = "archived",
            after = () => {},
            before = () => {},
        ) => {
            const response = await changeWithClient(
                request,
                scope,
                () => ({
                    ...native,
                    q(_, _id, input) {
                        assert.equal(input.optimistic, false);
                        writes++;
                        after();
                        if (result === "unknown") throw Error("lost");
                        if (result === "archived") input.onManualArchiveSuccess();
                        else input.onArchiveUndoSuccess();
                    },
                }),
                async () => {
                    reads++;
                    before();
                    return { ...row, origin };
                },
                () => {},
            );
            return response.status;
        };
        assert.equal(await send(), "rejected");
        const attempt = (submit: () => Promise<string>) =>
            withSidebarArchive(container, write, () => active, submit);
        for (const wrong of [
            { accountId: "other" },
            { userId: "other" },
            { generation: crypto.randomUUID() },
            { sidebarArchive: crypto.randomUUID() },
            { change: { ...write.change, turn: { ...write.change.turn, messageId: "other" } } },
        ])
            assert.equal(await attempt(() => send({ ...write, ...wrong })), "rejected");
        mounts = [container, container];
        assert.equal(await attempt(() => send()), "rejected");
        mounts = [];
        assert.equal(await attempt(() => send()), "rejected");
        mounts = [container];
        assert.equal(reads, 0);
        const detach = () => container.dispatchEvent(new Event(sidebarDetached));
        assert.equal(await attempt(() => send(write, "archived", undefined, detach)), "rejected");
        assert.equal(writes, 0);
        assert.equal(await attempt(() => send()), "confirmed");
        assert.equal(await send(), "rejected");
        assert.equal(await attempt(() => send(write, "undone")), "rejected");
        assert.equal(await attempt(() => send(write, "unknown")), "pending");
        assert.equal(await attempt(() => send(write, "archived", detach)), "pending");
        assert.equal(
            await attempt(() =>
                send(write, "archived", () => {
                    active = false;
                }),
            ),
            "pending",
        );
        assert.equal(writes, 5);
    });
}

test("native ChatGPT archive checks ownership, locks, workspace, project and in-flight actions", async (t) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: { querySelector: () => ({ getAttribute: () => "visit" }) },
    });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, "document", original);
        else Reflect.deleteProperty(globalThis, "document");
    });
    const turn = confirmedCloudArchiveTurn(row);
    assert(turn);
    const change = { kind: "archive", archived: true, updatedAt: 20, turn } as const;
    const candidate = { id: row.id, conversation_origin: "tpp" };
    let count = 0;
    const attempt = async (overrides: object) => {
        const result = await changeWithClient(
            { ...command, id: row.id, change },
            scope,
            () => ({
                ...native,
                q(_, id, feedback) {
                    assert.equal(id, row.id);
                    count++;
                    feedback.onManualArchiveSuccess();
                },
                ...overrides,
            }),
            async () => row,
            () => {},
        );
        return result.status;
    };
    for (const denied of [
        { eZ: () => false },
        { Ad: () => false },
        { V6: { value: "locked" } },
        ...[
            { workspace_id: "other" },
            { context_scopes: ["LOCKED_CHATS"] },
            { is_deleted: true },
            { is_accessible: false },
            { is_read_only: true },
            { id: crypto.randomUUID() },
            { gizmo_id: "g-p-other" },
            { conversation_origin: "other" },
            { conversation_origin: "" },
        ].map((fields) => ({ Vv: () => ({ ...candidate, ...fields }) })),
    ])
        assert.equal(await attempt(denied), "rejected");
    assert.equal(count, 0);
    assert.equal(await attempt({ Vv: () => candidate }), "confirmed");
    assert.equal(count, 1);
});

test("only a selected installation-only summary needs a fresh identity and access check before archive", async (t) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: { querySelector: () => ({ getAttribute: () => "visit" }) },
    });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, "document", original);
        else Reflect.deleteProperty(globalThis, "document");
    });
    const summary = { ...row, updatedAt: 20, activity: null };
    const change = {
        kind: "archive",
        archived: true,
        updatedAt: 20,
        turn: cloudArchiveSelection(summary, 0),
    } as const;
    let reads = 0,
        writes = 0;
    const attempt = async (fields: object, storedOnly = true, lost = false) => {
        let busy = false;
        const result = await changeWithClient(
            { ...command, id: row.id, change },
            {
                ...scope,
                watch(observer) {
                    observer(scope);
                    return () => {};
                },
            },
            () => ({
                ...native,
                Ad: () => !busy,
                oi: { value: false },
                Request: {
                    async safeGet(path, options) {
                        reads++;
                        assert.equal(path, "/conversation/{conversation_id}");
                        assert.equal(options.parameters.path.conversation_id, row.id);
                        assert.deepEqual(options.expectedIdentity, {
                            accountId: "account",
                            userId: "user",
                        });
                        options.assertRequestCurrent();
                        return {
                            conversation_id: row.id,
                            conversation_origin: "tpp",
                            workspace_id: "account",
                            update_time: 20,
                            is_archived: false,
                            ...fields,
                        };
                    },
                },
                q(_, id, feedback) {
                    assert.equal(id, row.id);
                    writes++;
                    if (lost) busy = true;
                    else feedback.onManualArchiveSuccess();
                },
            }),
            async () => (storedOnly ? { ...summary, storedOnly: true } : summary),
            () => {},
        );
        return result.status;
    };
    assert.equal(await attempt({}, false), "confirmed");
    assert.equal(reads, 0);
    for (const bad of [
        { conversation_id: crypto.randomUUID() },
        { workspace_id: "other" },
        { conversation_origin: "other" },
        { conversation_origin: "" },
        { update_time: 21 },
        { is_temporary_chat: true },
        { is_read_only: true },
        { is_accessible: false },
        { context_scopes: ["LOCKED_CHATS"] },
    ])
        assert.equal(await attempt(bad), "rejected");
    assert.equal(writes, 1);
    assert.equal(await attempt({}), "confirmed");
    assert.equal(writes, 2);
    assert.equal(await attempt({ is_archived: true }, false, true), "confirmed");
    assert.equal(await attempt({}, false, true), "rejected");
    assert.equal(await attempt({ workspace_id: "other" }, false, true), "pending");
    assert.equal(writes, 5);
});
