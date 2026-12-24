import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { runningCloudPhase } from "../../../extensions/cloud-activity.js";
import type { CloudConversation, CloudDirectory } from "../../../extensions/cloud-directory.js";
import {
    cloudArchiveSelection,
    validateCloudChange,
} from "../../../extensions/desktop/cloud-mutation.js";
import { createDesktopConnection } from "../../../extensions/desktop/connection.js";
import { accountKey, encodeCloudCardId, isThreadId } from "../../../extensions/desktop/identity.js";
import type { CardRecord } from "../../../extensions/records.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { serviceHistoryIssue } from "../../../i18n/wire/serviceHistory.js";
import { type BoardSession, sessionRevision } from "../../../ui/session.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";
import { createBoardAuthority } from "./ports/host.js";
import { createCloudBoard } from "./ports/window.js";
import { boardStorageChannels, cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

const thread = "00000000-0000-4000-8000-000000000001";
const sibling = "00000000-0000-4000-8000-000000000002";
const channel = "codex-enhancer:cloud-board-records";

function identity(accountId: string, userId: string) {
    const owner = { accountId, userId };
    const scope = cloudWorkspaceScope(accountKey(owner));
    return { owner, scope, id: encodeCloudCardId(scope, thread) };
}

const current = identity("workspace", "user");
const otherUser = identity("workspace", "other");
const otherWorkspace = identity("other", "user");
const views = [["Work", "tpp"]] as const;
const switches = [
    ["user", otherUser],
    ["workspace", otherWorkspace],
] as const;

function installation(t: TestContext) {
    const directory = mkdtempSync(join(tmpdir(), "cloud-ledger-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    return directory;
}

function worker(directory: string, input: unknown) {
    const args = [join(__dirname, "storage.js"), directory, "official"];
    return new Promise<unknown>((resolve, reject) => {
        const child = execFile(process.execPath, args, (error, stdout) => {
            if (error) reject(error);
            else resolve(JSON.parse(stdout));
        });
        child.stdin?.end(JSON.stringify(["cloud-board-records", [input]]));
    });
}

test("cloud record reads exclude misplaced keys without rewriting legacy data", (t) => {
    const directory = installation(t);
    const file = join(directory, "cloud-records.json");
    const { scope, id } = current;
    const record = { cloudOrigin: "tpp", note: "Mine", version: 3, inputVersion: 1, manual: true };
    const misplaced = {
        [otherUser.id]: { ...record, note: "Different user" },
        [otherWorkspace.id]: { ...record, note: "Different workspace" },
        [thread]: { ...record, note: "Unscoped" },
    };
    const saved = { ...record, state: "to_archive", title: { state: "review" }, priority: "high" };
    const raw = JSON.stringify({ [scope]: { [id]: saved, ...misplaced } });
    writeFileSync(file, raw);
    const records = boardStorageChannels(directory, "desktop").get(channel);
    assert(records);
    const own = { ...record, legacyPlacement: "review" };
    assert.deepEqual(records(scope), { [id]: own });
    assert.equal(readFileSync(file, "utf8"), raw);
    const next = { ...own, note: "Revised", version: 4 };
    for (const extra of [{ priority: null }, { priorityRevision: {} }]) {
        assert.throws(
            () => records({ account: scope, id, expected: 3, record: { ...next, ...extra } }),
            Error,
        );
        assert.deepEqual(records(scope), { [id]: own });
        assert.equal(readFileSync(file, "utf8"), raw);
    }
    records({ account: scope, id, expected: 3, record: next });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
        [scope]: { [id]: next, ...misplaced },
    });
});

test("concurrent manual saves arbitrate per installation, user, workspace and session across restarts", async (t) => {
    const directory = installation(t);
    const separate = installation(t);
    const update = ({ scope, id }: typeof current, note: string) => ({
        account: scope,
        id,
        expected: 0,
        record: { cloudOrigin: "tpp", note, version: 1, inputVersion: 0 },
    });
    const first = update(current, "First");
    const second = update(current, "Second");
    const user = update(otherUser, "Other user");
    const workspace = update(otherWorkspace, "Other workspace");
    const session = {
        ...update(current, "Other session"),
        id: encodeCloudCardId(current.scope, sibling),
    };
    const isolated = update(current, "Other installation");
    const [a, b, ...independent] = await Promise.allSettled([
        ...[first, second, user, workspace, session].map((write) => worker(directory, write)),
        worker(separate, isolated),
    ]);
    for (const outcome of independent)
        assert.deepEqual(outcome, { status: "fulfilled", value: null });
    assert(a && b);
    const loser = a.status === "fulfilled" ? b : a;
    assert.equal([a, b].filter((result) => result.status === "fulfilled").length, 1);
    assert(loser.status === "rejected");
    assert.equal(loser.reason.code, 1);
    const winner = a.status === "fulfilled" ? first : second;
    assert.deepEqual(await worker(directory, current.scope), {
        [current.id]: winner.record,
        [session.id]: session.record,
    });
    for (const { account, id, record } of [user, workspace])
        assert.deepEqual(await worker(directory, account), { [id]: record });
    assert.deepEqual(await worker(separate, current.scope), { [current.id]: isolated.record });
});

type Identity = typeof current;

function seedRecords(directory: string, cloudOrigin: "tpp") {
    const file = join(directory, "cloud-records.json");
    const seeded = [current, otherUser, otherWorkspace].map(({ scope, id }) => {
        saveCloudWorkspace(directory, scope, true);
        const old = { cloudOrigin, version: 1, inputVersion: 0 };
        return [
            scope,
            {
                [id]: { ...old, note: scope },
                [encodeCloudCardId(scope, sibling)]: { ...old, note: "Sibling" },
            },
        ];
    });
    writeFileSync(file, JSON.stringify(Object.fromEntries(seeded)));
    return file;
}

function heldReply<T>() {
    let release!: (value: T) => void;
    const result = new Promise<T>((resolve) => {
        release = resolve;
    });
    return { result, release };
}

function detailRow(origin: "tpp" | "unsupported") {
    return {
        id: thread,
        title: "Same title",
        projectId: null,
        createdAt: 10,
        updatedAt: 20,
        origin,
        archived: false,
        activity: {
            turnId: thread,
            ancestors: [],
            replyAt: 20,
            phase: {
                key: JSON.stringify([thread, "review", ["message", "answer"]]),
                turnId: thread,
                state: "review",
                terminal: true,
                at: 20,
                reason: "done",
            },
        },
    };
}

function accessFixture(t: TestContext, origin: "tpp") {
    const directory = installation(t);
    const { storage, cloud } = createBoardAuthority(directory, "desktop");
    const records = storage.get(channel);
    assert(records);
    const file = seedRecords(directory, origin);
    const document = {};
    async function detail({ owner }: Identity, result: unknown) {
        const command = { ...owner, kind: "cloud", action: "read", id: thread, evidence: true };
        return (await cloud.desktop(command, async () => result, document)) as CloudConversation;
    }
    return {
        detail,
        catalogue: cloudCatalogueStore(directory),
        enable: (enabled: boolean) =>
            cloud.setWorkspace({ accountScope: current.scope, enabled }, async () => current.owner),
        disk: () => readFileSync(file, "utf8"),
        read(action: "client-directory", result: unknown) {
            const command = { ...current.owner, kind: "cloud", action, archived: false, offset: 0 };
            return cloud.desktop(command, async () => result, document);
        },
        context: (owner: Identity["owner"] | null) =>
            cloud.desktop({ kind: "context" }, async () => owner, document),
        access: (input: unknown, owner: unknown, sender = document) =>
            records(async () => owner, input, undefined, sender),
        async edit(identity: Identity) {
            const { scope, id } = identity;
            const result = await detail(identity, detailRow(origin));
            assert(result.recordEvidence);
            return {
                account: scope,
                id,
                evidence: result.recordEvidence.id,
                expected: 1,
                record: {
                    cloudOrigin: origin,
                    note: "Edited",
                    version: 2,
                    inputVersion: 0,
                },
            };
        },
    };
}

for (const [view, origin] of views) {
    test(`${view} cannot transfer save access to a sibling session, another document or another owner`, async (t) => {
        const { edit, disk, access } = accessFixture(t, origin);
        const before = disk();
        const write = await edit(current);
        const invalid = { message: cloudIssue.expiredEvidence };
        const siblingKey = encodeCloudCardId(current.scope, sibling);
        await assert.rejects(access({ ...write, id: siblingKey }, current.owner), invalid);
        await assert.rejects(access(write, current.owner, {}), invalid);
        for (const [, other] of switches) {
            await assert.rejects(access(other.scope, current.owner), {
                message: cloudIssue.workspaceChanged,
            });
            await assert.rejects(access({ ...write, id: other.id }, current.owner), {
                message: cloudIssue.turnEvidence,
            });
            const foreign = { ...write, account: other.scope, id: other.id };
            await assert.rejects(access(foreign, current.owner), {
                message: cloudIssue.workspaceChanged,
            });
            await assert.rejects(access(foreign, other.owner, {}), invalid);
        }
        assert.equal(disk(), before);
        await access(write, current.owner);
        const expected = JSON.parse(before);
        expected[current.scope][current.id] = write.record;
        assert.deepEqual(JSON.parse(disk()), expected);
    });

    for (const [name, other] of switches) {
        test(`${view} cannot reuse a save after switching ${name} and back without opening the other board`, async (t) => {
            const { edit, context, disk, access } = accessFixture(t, origin);
            const before = disk();
            const write = await edit(current);
            await context(other.owner);
            await context(current.owner);
            await assert.rejects(access(write, current.owner), {
                message: cloudIssue.expiredEvidence,
            });
            assert.equal(disk(), before);
            await access(await edit(current), current.owner);
        });

        test(`${view} rejects a late ${name} check without retiring the new view's save`, async (t) => {
            const { edit, disk, access } = accessFixture(t, origin);
            const before = disk();
            const write = await edit(current);
            const { result, release } = heldReply<Identity["owner"]>();
            const read = access(current.scope, result);
            const save = access(write, result);
            const next = await edit(other);
            release(current.owner);
            await Promise.all([
                assert.rejects(read, { message: cloudIssue.workspaceChanged }),
                assert.rejects(save, { message: cloudIssue.workspaceChanged }),
            ]);
            assert.equal(disk(), before);
            await access(next, other.owner);
            const expected = JSON.parse(before);
            expected[other.scope][other.id] = next.record;
            assert.deepEqual(JSON.parse(disk()), expected);
        });
    }
}

for (const owner of [null, otherUser.owner, otherWorkspace.owner]) {
    test(`a failed native identity check for ${JSON.stringify(owner)} retires the old proof`, async (t) => {
        const { edit, disk, access } = accessFixture(t, "tpp");
        const before = disk();
        const write = await edit(current);
        await assert.rejects(access(write, owner), {
            message: owner ? cloudIssue.workspaceChanged : cloudIssue.workspaceMissing,
        });
        await assert.rejects(access(write, current.owner), { message: cloudIssue.expiredEvidence });
        assert.equal(disk(), before);
    });
}

test("even the first ledger read cannot outlive an observed account switch", async (t) => {
    const { access, context } = accessFixture(t, "tpp");
    const held = heldReply<Identity["owner"]>();
    const initial = access(current.scope, held.result);
    await context(otherUser.owner);
    await context(current.owner);
    held.release(current.owner);
    await assert.rejects(initial, { message: cloudIssue.workspaceChanged });
    const { scope } = current;
    const [left, right] = await Promise.all([
        access(scope, current.owner),
        access(scope, current.owner),
    ]);
    assert.deepEqual(left, right);
});

test("a retired client directory read cannot displace the new workspace visit", async (t) => {
    const { read, access, disk, edit } = accessFixture(t, "tpp");
    const held = heldReply<unknown>();
    const before = disk();
    const pending = read("client-directory", held.result);
    const latest = await edit(otherWorkspace);
    held.release({ coverage: "local", conversations: [], rows: [], nextOffset: null });
    await assert.rejects(pending, { message: cloudIssue.workspaceChanged });
    assert.equal(disk(), before);
    await access(latest, otherWorkspace.owner);
});

test("a directory started before switching away and back cannot revoke the new visit's detail", async (t) => {
    const { read, access, context, edit } = accessFixture(t, "tpp");
    const held = heldReply<unknown>();
    const pending = read("client-directory", held.result);
    await context(otherUser.owner);
    await context(current.owner);
    const latest = await edit(current);
    held.release({ coverage: "local", conversations: [] });
    await assert.rejects(pending, { message: cloudIssue.workspaceChanged });
    await access(latest, current.owner);
});

test("a delayed client summary cannot revoke a newer verified detail in the same visit", async (t) => {
    const { read, access, edit } = accessFixture(t, "tpp");
    const held = heldReply<unknown>();
    const pending = read("client-directory", held.result);
    const latest = await edit(current);
    held.release({
        coverage: "local",
        conversations: [{ id: thread, origin: "tpp", archived: false }],
    });
    await pending;
    await access(latest, current.owner);
});

test("a detail dispatched before a client summary cannot restore lost save access", async (t) => {
    const { read, detail, disk, access, edit } = accessFixture(t, "tpp");
    const before = disk();
    const held = heldReply<unknown>();
    const pending = detail(current, held.result);
    await read("client-directory", { coverage: "local", conversations: [{ id: thread }] });
    held.release(detailRow("tpp"));
    assert.equal((await pending).recordEvidence, undefined);
    assert.equal(disk(), before);
    await access(await edit(current), current.owner);
});

for (const change of [{ origin: "unsupported" }, { origin: null }, { running: true }]) {
    test(`a client row with ${JSON.stringify(change)} retires stale edit access for that turn`, async (t) => {
        const { read, edit, disk, access } = accessFixture(t, "tpp");
        const before = disk();
        const write = await edit(current);
        await read("client-directory", {
            coverage: "local",
            conversations: [{ ...detailRow("tpp"), ...change }],
        });
        await assert.rejects(access(write, current.owner), { message: cloudIssue.expiredEvidence });
        assert.equal(disk(), before);
    });
}

test("disabling and re-enabling the workspace retires pending ledger access and leaves records intact", async (t) => {
    const { edit, disk, access, enable } = accessFixture(t, "tpp");
    const before = disk();
    const write = await edit(current);
    const held = heldReply<Identity["owner"]>();
    const read = access(current.scope, held.result);
    const save = access(write, held.result);
    await enable(false);
    await assert.rejects(access(current.scope, current.owner), { message: cloudIssue.disabled });
    await enable(true);
    const next = await edit(current);
    held.release(current.owner);
    await Promise.all([
        assert.rejects(read, { message: cloudIssue.workspaceChanged }),
        assert.rejects(save, { message: cloudIssue.workspaceChanged }),
    ]);
    assert.equal(disk(), before);
    await access(next, current.owner);
});

function simulatedDesktop(
    cloud: ReturnType<typeof createBoardAuthority>["cloud"],
    document: object,
    owner: () => Identity["owner"],
    conversation: () =>
        | ReturnType<typeof detailRow>
        | Omit<ReturnType<typeof detailRow>, "activity">
        | CloudConversation,
) {
    return createDesktopConnection({
        bootstrap: () => null,
        async send() {
            assert.fail();
        },
        async sidebar(command) {
            return cloud.desktop(
                command,
                async () => {
                    if (command.kind === "context") return owner();
                    assert.equal(command.kind, "cloud");
                    assert.equal(accountKey(command), accountKey(owner()));
                    const row = conversation();
                    if (command.action === "read") return row;
                    assert.equal(command.action, "client-directory");
                    return {
                        coverage: "local",
                        conversations: [row],
                        projects: [],
                        conflicts: [],
                        issues: [],
                    };
                },
                document,
            );
        },
    });
}

function ledgerView(
    { storage, cloud }: ReturnType<typeof createBoardAuthority>,
    origin: "tpp" | "unsupported",
    receipt?: () => Promise<void>,
    summaryOnly = false,
    live?: () => CloudConversation["activity"],
) {
    const document = {};
    const records = storage.get(channel);
    assert(records);
    let active = current;
    let archived = false;
    const desktop = simulatedDesktop(
        cloud,
        document,
        () => active.owner,
        () => {
            const { activity, ...row } = detailRow(origin);
            if (live) return { ...row, activity: live(), archived };
            return summaryOnly ? { ...row, archived } : { ...row, activity, archived };
        },
    );
    const access = (input: unknown) =>
        records(async () => active.owner, input, undefined, document);
    const board = createCloudBoard(desktop, {
        owner: () => ({ ...active.owner, accountScope: active.scope }),
        load: (scope) => access(scope) as Promise<Record<string, CardRecord>>,
        async save(update) {
            await access(update);
            if (update.lifecycle?.kind !== "observe") await receipt?.();
        },
    });
    const base = () => ({
        accountScope: active.scope,
        states: {
            review: "Review",
            deferred: "Deferred",
            in_progress: "Running",
            blocked: "Blocked",
        },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    });
    return {
        board,
        snapshot: () => board.snapshot(base(), true, true),
        edit: (card: BoardSession, fields: object) =>
            board.edit(base(), { ...sessionRevision(card), ...fields }),
        async show(identity = current, history = false) {
            active = identity;
            archived = history;
            board.sync();
            const view = await board.snapshot(base(), true, true);
            assert.equal(view.sessions.length + view.archivedSessions.length, 1);
            const card = (history ? view.archivedSessions : view.sessions)[0];
            assert(card);
            assert.equal(card.id, active.id);
            return card;
        },
    };
}

for (const [view, origin] of views) {
    test(`${view} shares manual state across verified views and archive history but never shares edit access`, async (t) => {
        const directory = installation(t);
        saveCloudWorkspace(directory, current.scope, true);
        const authority = createBoardAuthority(directory, "desktop");
        const first = ledgerView(authority, origin);
        const second = ledgerView(authority, origin);
        const card = await first.show();
        const deferred = await first.edit(card, {
            intent: "defer",
            note: "Review later",
            deferReason: "Awaiting report",
        });
        const peer = await second.show();
        assert.notEqual(peer.sectionVersion, deferred.session.sectionVersion);
        await assert.rejects(second.edit(deferred.session, { intent: "resume-automatic" }), {
            message: cloudIssue.updated,
        });
        await second.edit(peer, { intent: "save-note", note: "Review after lunch" });
        const reopened = ledgerView(createBoardAuthority(directory, "official"), origin);
        for (const same of [
            await first.show(),
            await second.show(current, true),
            await reopened.show(),
        ]) {
            assert.equal(same.version, peer.version + 1);
            assert.equal(same.note, "Review after lunch");
            assert.equal(same.state, "deferred");
            assert.equal(same.deferReason, "Awaiting report");
        }
        const stored = await worker(directory, current.scope);
        assert(stored && typeof stored === "object");
        assert.deepEqual(Object.keys(stored), [current.id]);
    });

    for (const [name, other] of switches) {
        test(`${view} requires new manual confirmations even when a ${name} switch leaves the revision unchanged`, async (t) => {
            const directory = installation(t);
            const file = seedRecords(directory, origin);
            const window = ledgerView(createBoardAuthority(directory, "desktop"), origin);
            const original = await window.show();
            const away = await window.show(other);
            assert.equal(away.version, original.version);
            assert.notEqual(away.id, original.id);
            const returned = await window.show();
            assert.equal(returned.version, original.version);
            assert.notEqual(returned.sectionVersion, original.sectionVersion);
            const before = readFileSync(file, "utf8");
            await assert.rejects(window.edit(original, { intent: "defer", note: "Stale" }), {
                message: cloudIssue.updated,
            });
            assert.deepEqual(await window.show(), returned);
            assert.equal(readFileSync(file, "utf8"), before);
        });

        test(`${view} ignores a committed save receipt after a ${name} switch and return`, async (t) => {
            const directory = installation(t);
            const file = seedRecords(directory, origin);
            const saved = heldReply<void>();
            const late = heldReply<void>();
            let first = true;
            const window = ledgerView(
                createBoardAuthority(directory, "desktop"),
                origin,
                async () => {
                    if (!first) return;
                    first = false;
                    saved.release();
                    await late.result;
                },
            );
            const original = await window.show();
            const pending = window.edit(original, { intent: "save-note", note: "First" });
            await Promise.race([
                saved.result,
                pending.then(() => assert.fail("save was not held")),
            ]);
            const away = await window.show(other);
            assert.equal(away.note, other.scope);
            const returned = await window.show();
            assert.equal(returned.note, "First");
            assert.notEqual(returned.sectionVersion, original.sectionVersion);
            await window.edit(returned, { intent: "save-note", note: "Latest" });
            const latest = await window.show();
            assert.equal(latest.note, "Latest");
            const before = readFileSync(file, "utf8");
            late.release();
            await assert.rejects(pending, { message: cloudIssue.boardWorkspace });
            assert.deepEqual(await window.show(), latest);
            assert.equal(readFileSync(file, "utf8"), before);
            assert.equal((await window.show(other)).note, other.scope);
        });
    }
}

test("a reused native ID cannot carry a saved note to another origin after restart", async (t) => {
    const directory = installation(t);
    saveCloudWorkspace(directory, current.scope, true);
    const desktop = ledgerView(createBoardAuthority(directory, "desktop"), "tpp");
    const card = await desktop.show();
    await desktop.edit(card, { intent: "save-note", note: "Work only" });
    const official = ledgerView(createBoardAuthority(directory, "official"), "unsupported");
    const view = await official.snapshot();
    assert.deepEqual(view.sessions, []);
    assert("cloudIssues" in view);
    assert.deepEqual(view.cloudIssues, [cloudIssue.originEvidence]);
    assert(!JSON.stringify(view).includes("Work only"));
    await assert.rejects(official.board.verifyEdit(card.id));
    const reopened = ledgerView(createBoardAuthority(directory, "desktop"), "tpp");
    assert.equal((await reopened.show()).note, "Work only");
});

test("a fresh Work turn discovered while saving invalidates the sticky note", async (t) => {
    const directory = installation(t);
    saveCloudWorkspace(directory, current.scope, true);
    const authority = createBoardAuthority(directory, "desktop");
    let activity: CloudConversation["activity"];
    const view = ledgerView(authority, "tpp", undefined, false, () => activity);
    const deferred = await view.edit(await view.show(), { intent: "defer", deferReason: "old" });
    const promptAt = Date.now() / 1000 + 1;
    activity = {
        turnId: sibling,
        promptAt,
        replyAt: null,
        phase: runningCloudPhase(sibling, promptAt),
    };
    await assert.rejects(
        view.edit(deferred.session, { intent: "edit-defer-reason", deferReason: "stale" }),
        { message: cloudIssue.deferralReplaced },
    );
    const currentCard = await view.show();
    assert.equal(currentCard.state, "in_progress");
    assert.equal(currentCard.deferReason, null);
});

test("Work reason edits preserve the original decision across windows and restart", async (t) => {
    const directory = installation(t);
    const { scope, id } = current;
    saveCloudWorkspace(directory, scope, true);
    const authority = createBoardAuthority(directory, "desktop");
    const first = ledgerView(authority, "tpp", undefined, true);
    const peer = ledgerView(authority, "tpp", undefined, true);
    const reason = (deferReason: string) => ({ intent: "edit-defer-reason", deferReason });
    const initial = await first.show();
    await assert.rejects(first.edit(initial, reason("not deferred")));
    await first.edit(initial, { intent: "defer", note: "keep" });
    const stale = await peer.show();
    const card = await first.show();
    const read = () =>
        JSON.parse(readFileSync(join(directory, "cloud-records.json"), "utf8"))[scope][id];
    const before = read();
    assert.ok(before.selectedAt);
    await assert.rejects(first.edit(card, { ...reason("new"), note: "overwrite" }));
    await assert.rejects(first.edit(card, { intent: "edit-defer-reason" }));
    const { session } = await first.edit(card, reason("new"));
    assert.equal(session.deferReason, "new");
    await assert.rejects(peer.edit(stale, reason("stale")), { message: cloudIssue.updated });
    const revised = await peer.show();
    assert.equal(revised.deferReason, "new");
    assert.equal(read().selectedAt, before.selectedAt);
    await peer.edit(revised, reason(""));
    const reopened = ledgerView(createBoardAuthority(directory, "desktop"), "tpp", undefined, true);
    const cleared = await reopened.show();
    assert.equal(cleared.state, "deferred");
    assert.equal(cleared.deferReason, null);
    assert.deepEqual(read(), { ...before, version: before.version + 2 });
});

test("a current Work row cannot claim an unbound note after a restart", async (t) => {
    const directory = installation(t);
    saveCloudWorkspace(directory, current.scope, true);
    const file = join(directory, "cloud-records.json");
    const legacy = { note: "Unbound note", version: 1, inputVersion: 0 };
    const before = JSON.stringify({ [current.scope]: { [current.id]: legacy } });
    writeFileSync(file, before);
    const official = ledgerView(createBoardAuthority(directory, "official"), "tpp");
    const view = await official.snapshot();
    assert.deepEqual(view.sessions, []);
    assert("cloudIssues" in view);
    assert.deepEqual(view.cloudIssues, [cloudIssue.originConflict]);
    assert(!JSON.stringify(view).includes(legacy.note));
    await assert.rejects(official.board.verifyEdit(current.id));
    assert.equal(readFileSync(file, "utf8"), before);
});

test("a detail receipt cannot bind the opposite origin to a newly saved record", async (t) => {
    const { edit, disk, access } = accessFixture(t, "tpp");
    const before = disk();
    const write = await edit(current);
    await assert.rejects(
        access(
            { ...write, record: { ...write.record, cloudOrigin: "unsupported" } },
            current.owner,
        ),
        { message: cloudIssue.nativeOrigin },
    );
    assert.equal(disk(), before);
    await access(write, current.owner);
    assert.deepEqual(JSON.parse(disk())[current.scope][current.id], write.record);
});

for (const [view, origin] of views) {
    test(`${view} keeps all directory-only choices and metadata through restart without archive authority`, async (t) => {
        const directory = installation(t);
        saveCloudWorkspace(directory, current.scope, true);
        const reopen = () =>
            ledgerView(createBoardAuthority(directory, "desktop"), origin, undefined, true);
        const first = reopen();
        const initial = await first.show();
        assert.equal(initial.state, "review");
        assert.equal(initial.readOnly, false);
        for (const cloudState of ["in_progress", "deferred", "review", "blocked"]) {
            const card = await first.show();
            await first.edit(card, { intent: "set-cloud-state", cloudState, note: "keep" });
            const saved = await reopen().show();
            assert.equal(saved.state, cloudState);
            assert.equal(saved.note, "keep");
            assert.equal(saved.manual, true);
            assert.equal(saved.canArchive, true);
            assert.equal(saved.canDefer, true);
            await assert.rejects(first.edit(card, { intent: "save-note", note: "stale" }));
        }
    });
}

test("after restart a stored directory identity remains editable without a loaded page or branch", async (t) => {
    const root = installation(t);
    saveCloudWorkspace(root, current.scope, true);
    const initial = await ledgerView(createBoardAuthority(root, "desktop"), "tpp").show();
    assert.ok(initial.canArchive);
    const { cloud, storage } = createBoardAuthority(root, "desktop");
    const records = storage.get(channel);
    assert(records);
    const doc = {};
    const read = (input: unknown) => records(async () => current.owner, input, undefined, doc);
    const { cloudWorld } = await import("../../../extensions/desktop/cloud.js");
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {
            assert.fail();
        },
        async sidebar(command) {
            if (command.kind === "context") return current.owner;
            return cloud.desktop(
                command,
                async (script) => {
                    const payload = JSON.parse(
                        script.slice(
                            script.lastIndexOf("enhancerDesktopWorld.desktopWorld(") +
                                "enhancerDesktopWorld.desktopWorld(".length,
                            -6,
                        ),
                    );
                    return cloudWorld(
                        payload,
                        {
                            get() {
                                assert.fail();
                            },
                            set: null,
                        },
                        () => ({}),
                        () => {},
                        async () => {},
                        {
                            readStatus: async () => ({
                                hosts: [
                                    {
                                        hostId: "chatgpt:workspace:user",
                                        revision: 2,
                                        isComplete: true,
                                    },
                                ],
                            }),
                            readPage: async () => ({ entries: [], nextCursor: null }),
                        },
                        () => true,
                    );
                },
                doc,
            );
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => ({ ...current.owner, accountScope: current.scope }),
        load: (scope) => read(scope) as Promise<Record<string, CardRecord>>,
        async save(update) {
            await read(update);
        },
    });
    const base = {
        accountScope: current.scope,
        states: { review: "Review", blocked: "Blocked" },
        sessions: [] as BoardSession[],
    };
    const view = await board.snapshot(base, true, true);
    const [card] = view.sessions;
    assert.ok(card);
    assert.equal(card.id, initial.id);
    assert.equal(card.canArchive, true);
    assert.equal(card.cloudExecution, undefined);
    const saved = await board.edit(base, {
        ...sessionRevision(card),
        intent: "set-cloud-state",
        cloudState: "blocked",
        note: "history",
    });
    assert.equal(saved.session.state, "blocked");
    assert.equal(
        (await ledgerView(createBoardAuthority(root, "desktop"), "tpp").show()).note,
        "history",
    );
});

test("a 162-session client observation commits in one publication and never reopens individual rows", async (t) => {
    const directory = installation(t);
    saveCloudWorkspace(directory, current.scope, true);
    let publications = 0;
    const { cloud, storage } = createBoardAuthority(directory, "desktop", {
        confirmation() {},
        recordsChanged() {
            publications++;
        },
    });
    const records = storage.get(channel);
    assert(records);
    const doc = {};
    const conversations = Array.from({ length: 162 }, () => ({
        ...detailRow("tpp"),
        id: crypto.randomUUID(),
    }));
    const calls: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {
            assert.fail();
        },
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            calls.push(command.action);
            return cloud.desktop(
                command,
                async () => ({
                    coverage: "local",
                    conversations,
                    projects: [],
                    conflicts: [],
                    issues: [],
                }),
                doc,
            );
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => ({ ...current.owner, accountScope: current.scope }),
        load: (scope) =>
            records(async () => current.owner, scope, undefined, doc) as Promise<
                Record<string, CardRecord>
            >,
        async save() {
            assert.fail("per-record save");
        },
    });
    for (let index = 0; index < 2; index++) {
        const snapshot = await board.snapshot(
            {
                accountScope: current.scope,
                states: { review: "Review" },
                sessions: [] as BoardSession[],
            },
            true,
            true,
        );
        assert.equal(snapshot.sessions.filter((card) => card.canArchive).length, 162);
        assert.equal(publications, 1);
    }
    assert.deepEqual(calls, ["client-directory", "client-directory"]);
});

test("a corrupt choice is isolated per card and preserved on disk while its neighbor remains writable", async (t) => {
    const root = installation(t);
    const { scope, id } = current;
    saveCloudWorkspace(root, scope, true);
    const file = join(root, "cloud-records.json");
    const bad = {
        note: "untrusted",
        version: 1,
        inputVersion: 0,
        cloudOrigin: "tpp",
        cloudChoice: "bogus",
        manual: true,
        selectedAt: 10,
    };
    writeFileSync(file, JSON.stringify({ [scope]: { [id]: bad } }));
    const view = ledgerView(createBoardAuthority(root, "desktop"), "tpp");
    const snapshot = await view.snapshot();
    assert.equal(snapshot.sessions.length, 0);
    assert.ok(
        "recoveringSessions" in snapshot &&
            Array.isArray(snapshot.recoveringSessions) &&
            snapshot.recoveringSessions.length === 1,
    );
    await assert.rejects(view.board.verifyEdit(id));
    await worker(root, {
        account: scope,
        id: encodeCloudCardId(scope, sibling),
        expected: 0,
        record: { cloudOrigin: "tpp", note: "neighbor", version: 1, inputVersion: 0 },
    });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8"))[scope][id], bad);
});

test("a repeated summary preserves the active identity grant while a concurrent archive retires it", async (t) => {
    const { read, detail, edit, access, catalogue } = accessFixture(t, "tpp");
    const { activity: _ignored, ...row } = detailRow("tpp");
    const { scope, owner } = current;
    const write = await edit(current);
    const proof = (await detail(current, row)).recordEvidence;
    assert(proof);
    const directory = {
        coverage: "local",
        conversations: [row],
        projects: [],
        conflicts: [],
        issues: [],
    };
    await read("client-directory", directory);
    await access({ ...write, evidence: proof.id }, owner);
    const next = (await detail(current, row)).recordEvidence;
    assert(next);
    catalogue.merge(
        scope,
        {
            ...directory,
            checkedAt: Date.now(),
            conversations: [{ ...row, archived: true } as CloudConversation],
        },
        true,
    );
    await assert.rejects(
        access(
            { ...write, evidence: next.id, expected: 2, record: { ...write.record, version: 3 } },
            owner,
        ),
        { message: cloudIssue.archived },
    );
    const reloaded = (await read("client-directory", directory)) as {
        conversations: CloudConversation[];
    };
    assert.equal(reloaded.conversations[0]?.archived, true);
});

test("a user edit during directory sync survives page publication, resync and process restart", async (t) => {
    const directory = installation(t);
    saveCloudWorkspace(directory, current.scope, true);
    const authority = createBoardAuthority(directory, "desktop");
    const window = ledgerView(authority, "tpp", undefined, true);
    const { activity: _ignored, ...row } = detailRow("tpp");
    const held = heldReply<void>();
    const execute = async (script: string) => {
        const payload = JSON.parse(
            script.slice(
                script.lastIndexOf("enhancerDesktopWorld.desktopWorld(") +
                    "enhancerDesktopWorld.desktopWorld(".length,
                -6,
            ),
        );
        if (payload.kind === "context") return current.owner;
        assert.equal(payload.action, "sync-page");
        await held.result;
        return {
            rows: payload.page.kind === "history" && !payload.page.archived ? [row] : [],
            projects: [],
            next: null,
            conflicts: [],
            skipped: 0,
        };
    };
    const run = () =>
        authority.cloud.synchronize({ accountScope: current.scope, mode: "start" }, execute, {});
    const card = await window.show();
    assert.equal((await run())?.state, "running");
    await window.edit(card, {
        intent: "set-cloud-state",
        cloudState: "blocked",
        note: "during sync",
    });
    held.release();
    for (let scan = 0; scan < 2; scan++) {
        if (scan) await run();
        await new Promise<void>((resolve) => setImmediate(resolve));
        const view: Pick<CloudDirectory, "cloudSync"> & { sessions: BoardSession[] } =
            await window.snapshot();
        assert.equal(view.cloudSync?.state, "read");
        assert.equal(view.cloudSync?.count, 1);
    }
    const restored = await ledgerView(
        createBoardAuthority(directory, "official"),
        "tpp",
        undefined,
        true,
    ).show();
    assert.equal(restored.state, "blocked");
    assert.equal(restored.note, "during sync");
    assert.equal(restored.canArchive, true);
});

for (const [name, origin] of views) {
    test(`${name} distinguishes unavailable detail from a conflicting terminal observation`, async (t) => {
        const root = installation(t);
        saveCloudWorkspace(root, current.scope, true);
        let publications = 0;
        const { cloud, storage } = createBoardAuthority(root, "desktop", {
            confirmation() {},
            recordsChanged() {
                publications++;
            },
        });
        const document = {};
        const access = storage.get(channel);
        assert(access);
        const read = () =>
            access(async () => current.owner, current.scope, undefined, document) as Promise<
                Record<string, CardRecord>
            >;
        assert(isThreadId(thread));
        const sample = detailRow(origin);
        const complete = {
            ...sample,
            id: thread,
            activity: {
                ...sample.activity,
                phase: { ...sample.activity.phase, state: "review" as const },
            },
        };
        let row: CloudConversation = complete;
        const desktop = simulatedDesktop(
            cloud,
            document,
            () => current.owner,
            () => row,
        );
        const board = createCloudBoard(desktop, {
            owner: () => ({ ...current.owner, accountScope: current.scope }),
            load: read,
            save: async () => assert.fail("unexpected save"),
        });
        async function verify(
            version: number,
            known: boolean,
            conflict?: CardRecord["cloudPhaseConflict"],
        ) {
            const [card] = (
                await board.snapshot(
                    {
                        accountScope: current.scope,
                        states: { review: "Review" },
                        sessions: [] as BoardSession[],
                    },
                    true,
                    true,
                )
            ).sessions;
            assert(card);
            const record = (await read())[current.id];
            assert.deepEqual(
                [
                    card.state,
                    card.cloudExecution,
                    card.version,
                    card.manual,
                    card.canArchive,
                    !!card.cloudArchiveTurn,
                    record?.cloudPhaseConflict,
                    publications,
                ],
                [
                    "review",
                    known ? "review" : undefined,
                    version,
                    false,
                    true,
                    true,
                    conflict,
                    version,
                ],
            );
        }
        await verify(1, true);
        row = { ...complete, activity: null };
        await verify(1, false);
        row = complete;
        await verify(1, true);
        row = { ...complete, activity: null, phaseConflict: "optimistic" };
        await verify(2, false, "optimistic");
        row = complete;
        await verify(2, false, "optimistic");
        const next = crypto.randomUUID();
        row = {
            ...complete,
            activity: {
                ...complete.activity,
                turnId: next,
                ancestors: [thread, "answer"],
                replyAt: 42,
                phase: {
                    ...complete.activity.phase,
                    key: JSON.stringify([next, "review", ["message", "next"]]),
                    turnId: next,
                    at: 42,
                },
            },
        };
        await verify(3, true);
        row = { ...complete, activity: null, running: true };
        await verify(4, false, "active");
    });
}

function pairedObservers(t: TestContext, origin: "tpp") {
    const root = installation(t);
    saveCloudWorkspace(root, current.scope, true);
    let publications = 0,
        dispatches = 0;
    const { cloud, storage } = createBoardAuthority(root, "desktop", {
        confirmation() {},
        recordsChanged() {
            publications++;
        },
    });
    const access = storage.get(channel);
    assert(access);
    const id = thread;
    assert(isThreadId(id));
    const base = {
        accountScope: current.scope,
        states: {
            review: "Review",
            in_progress: "Running",
            blocked: "Blocked",
            deferred: "Deferred",
        },
        sessions: [] as BoardSession[],
    };
    const initial = detailRow(origin);
    let row: CloudConversation = { ...initial, id, activity: null };
    function observer() {
        const document = {};
        const read = (arg: unknown) =>
            access?.(async () => current.owner, arg, undefined, document);
        const load = () => read(current.scope) as Promise<Record<string, CardRecord>>;
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {
                assert.fail();
            },
            async sidebar(command) {
                if (command.kind === "cloud" && command.action === "change") {
                    assert.equal(validateCloudChange(command.change, row), undefined);
                    dispatches++;
                    return { status: "rejected", message: "fixture" };
                }
                return cloud.desktop(
                    command,
                    async () => {
                        if (command.kind === "context") return current.owner;
                        assert.equal(command.kind, "cloud");
                        if (command.action === "read") return row;
                        assert.equal(command.action, "client-directory");
                        return {
                            coverage: "local",
                            conversations: [structuredClone(row)],
                            projects: [],
                            conflicts: [],
                            issues: [],
                        };
                    },
                    document,
                );
            },
        });
        const board = createCloudBoard(desktop, {
            owner: () => ({ ...current.owner, accountScope: current.scope }),
            load,
            save: async (update) => {
                await read(update);
            },
        });
        return {
            async card() {
                const [card] = (await board.snapshot(base, true, true)).sessions;
                assert(card);
                return card;
            },
            async verify(expected: unknown[]) {
                const card = await this.card();
                const record = (await load())[current.id];
                const count = dispatches;
                const request = board.changeConversation(
                    card,
                    {
                        kind: "archive",
                        archived: true,
                        updatedAt: card.updatedAt,
                        ...(card.cloudArchiveTurn && { turn: card.cloudArchiveTurn }),
                    },
                    crypto.randomUUID(),
                );
                if (card.canArchive) await request;
                else await assert.rejects(request, { message: cloudIssue.archiveSelection });
                assert.equal(card.version, record?.version);
                assert.equal(!!card.cloudArchiveTurn, !!card.canArchive);
                assert.deepEqual(
                    [
                        card.state,
                        card.cloudExecution,
                        record?.version,
                        card.manual,
                        card.canArchive,
                        dispatches - count,
                        publications,
                    ],
                    expected,
                );
                return { card, record };
            },
            place: (card: BoardSession) =>
                board.edit(base, {
                    ...sessionRevision(card),
                    intent: "set-cloud-state",
                    cloudState: "deferred",
                    note: "mine",
                }),
        };
    }
    return {
        left: observer(),
        right: observer(),
        set(change: Partial<CloudConversation>) {
            row = { ...initial, id, activity: null, ...change };
        },
    };
}

function phases() {
    const turnId = crypto.randomUUID(),
        reply = crypto.randomUUID();
    const running = {
        turnId,
        promptAt: 10,
        replyAt: null,
        ancestors: [],
        phase: {
            turnId,
            key: JSON.stringify([turnId, "in_progress", []]),
            terminal: false,
            at: 10,
            state: "in_progress" as const,
            reason: "running",
        },
    };
    const key = JSON.stringify([turnId, "review", ["message", reply]]);
    const completed = {
        ...running,
        verifiedReply: reply,
        phase: {
            turnId,
            key,
            state: "review" as const,
            terminal: true,
            at: null,
            reason: "complete",
        },
    };
    const { verifiedReply, ...common } = completed;
    const dated = { ...common, replyAt: 20, phase: { ...completed.phase, at: 20 } };
    return { running, completed, dated };
}

for (const [name, origin] of views) {
    test(`${name} concurrent observers fill one terminal time and preserve the manual decision and phase identity`, async (t) => {
        const { left, right, set } = pairedObservers(t, origin);
        const { running, completed, dated } = phases();
        set({ activity: running, running: true });
        const first = await left.verify(["in_progress", "in_progress", 1, false, true, 1, 1]);
        await right.place(await right.card());
        await assert.rejects(left.place(first.card), { message: cloudIssue.updated });
        set({
            activity: {
                ...running,
                phase: null,
                pendingReply: completed.verifiedReply,
                checkingReply: true,
            },
        });
        await left.verify(["deferred", undefined, 2, true, true, 1, 2]);
        set({ activity: completed });
        await Promise.all([left.card(), right.card()]);
        const before = await left.verify(["deferred", "review", 3, true, true, 1, 3]);
        assert.equal(before.record?.execution?.at, null);
        assert.equal(before.card.cloudStatus, serviceHistoryIssue.completed);
        set({ activity: dated });
        await Promise.all([right.card(), left.card()]);
        for (const observer of [left, right]) {
            const after = await observer.verify(["deferred", "review", 4, true, true, 1, 4]);
            assert.equal(after.card.note, "mine");
            assert.equal(after.record?.execution?.at, 20);
            assert.equal(after.record?.inputVersion, 1);
            assert.equal(after.record?.phaseKey, before.record?.phaseKey);
            assert.equal(after.record?.selectedAt, before.record?.selectedAt);
        }
        set({ activity: null });
        await left.verify(["deferred", undefined, 4, true, true, 1, 4]);
        set({ activity: dated });
        await right.verify(["deferred", "review", 4, true, true, 1, 4]);
        set({ activity: null, phaseConflict: "optimistic" });
        await right.verify(["deferred", undefined, 5, true, true, 1, 5]);
        set({ activity: dated });
        const conflict = await left.verify(["deferred", undefined, 5, true, true, 1, 5]);
        assert.equal(conflict.record?.cloudPhaseConflict, "optimistic");
        assert.equal(conflict.card.cloudStatus, cloudIssue.phaseConflict);
    });
}

for (const [name, origin] of views) {
    test(`${name} a new verified descendant replaces an async conflict while a late old phase remains ineligible`, async (t) => {
        const { left, right, set } = pairedObservers(t, origin);
        const { completed, dated } = phases();
        set({ activity: completed });
        await left.verify(["review", "review", 1, false, true, 1, 1]);
        set({ running: true, activity: null });
        await right.verify(["review", undefined, 2, false, true, 1, 2]);
        set({ activity: dated });
        const invalidated = await left.verify(["review", undefined, 2, false, true, 1, 2]);
        assert.equal(invalidated.record?.execution?.at, null);
        assert.equal(invalidated.record?.cloudPhaseConflict, "active");
        const next = phases();
        const ancestors = [completed.verifiedReply, completed.turnId];
        const running = {
            ...next.running,
            ancestors,
            promptAt: 30,
            phase: { ...next.running.phase, at: 30 },
        };
        set({ activity: running, running: true });
        await left.verify(["in_progress", "in_progress", 3, false, true, 1, 3]);
        set({ activity: dated });
        await right.verify(["in_progress", undefined, 3, false, true, 1, 3]);
        const latest = {
            ...next.dated,
            ancestors,
            promptAt: 30,
            replyAt: 40,
            phase: { ...next.dated.phase, at: 40 },
        };
        set({ activity: latest });
        const confirmed = await right.verify(["review", "review", 4, false, true, 1, 4]);
        assert.equal(confirmed.record?.cloudPhaseInvalidated, undefined);
        assert.equal(confirmed.record?.cloudPhaseConflict, undefined);
        assert.equal(confirmed.record?.inputVersion, 2);
        set({ activity: dated });
        await left.verify(["review", undefined, 4, false, true, 1, 4]);
        set({ activity: latest });
        await left.verify(["review", "review", 4, false, true, 1, 4]);
    });
}

for (const [name, origin] of views) {
    test(`${name} a recorded handoff survives a missing tree and another window replaying the same turn`, async (t) => {
        const { left, right, set } = pairedObservers(t, origin);
        const { running, completed, dated } = phases();
        set({ activity: running, running: true });
        await left.verify(["in_progress", "in_progress", 1, false, true, 1, 1]);
        const pending = {
            turnId: running.turnId,
            promptAt: 10,
            phase: null,
            replyAt: null,
            handoff: true as const,
        };
        for (const activity of [pending, null, completed, dated, running]) {
            set({ activity });
            const { record } = await right.verify(["in_progress", undefined, 2, false, true, 1, 2]);
            assert.equal(record?.execution?.terminal, false);
        }
        const next = phases();
        set({ activity: { ...next.dated, ancestors: [running.turnId] } });
        await left.verify(["review", "review", 3, false, true, 1, 3]);
        set({ activity: pending, phaseConflict: "handoff" });
        await right.verify(["review", undefined, 3, false, true, 1, 3]);
        set({ activity: { ...next.dated, ancestors: [running.turnId] } });
        await left.verify(["review", "review", 3, false, true, 1, 3]);
    });
    test(`${name} a pending question corrects an earlier false completion of that message and resumes`, async (t) => {
        const { left, right, set } = pairedObservers(t, origin);
        const { running, completed, dated } = phases();
        set({ activity: dated });
        await left.verify(["review", "review", 1, false, true, 1, 1]);
        const wait = {
            ...running,
            waiting: "input" as const,
            phase: {
                ...running.phase,
                state: "blocked" as const,
                at: null,
                key: JSON.stringify([
                    running.turnId,
                    "blocked",
                    ["waiting", "input", completed.verifiedReply],
                ]),
            },
        };
        set({ activity: wait });
        await right.verify(["blocked", "blocked", 2, false, true, 1, 2]);
        set({ activity: dated });
        await left.verify(["blocked", "blocked", 2, false, true, 1, 2]);
        set({ activity: running, running: true });
        await right.verify(["blocked", "blocked", 2, false, true, 1, 2]);
        set({ activity: { ...running, resolvedRequests: [wait.phase.key] }, running: true });
        await right.verify(["in_progress", "in_progress", 3, false, true, 1, 3]);
        const reply = crypto.randomUUID();
        const key = JSON.stringify([running.turnId, "review", ["message", reply]]);
        set({
            activity: { ...completed, verifiedReply: reply, phase: { ...completed.phase, key } },
        });
        await left.verify(["review", "review", 4, false, true, 1, 4]);
        set({ activity: { ...dated, phase: { ...dated.phase, key } } });
        await left.verify(["review", "review", 5, false, true, 1, 5]);
    });
}

for (const race of [
    "reading",
    "saving",
    "consecutive",
    "retired",
    "replaced",
    "twice",
    "native",
    "native-hint",
] as const)
    test(`a first-turn observation races an empty client index while ${race}`, async (t) => {
        const root = installation(t);
        const { scope, owner, id } = current;
        const { cloud, storage } = createBoardAuthority(root, "official");
        saveCloudWorkspace(root, scope, true);
        const records = storage.get(channel);
        assert(records);
        const document = {};
        const access = (input: unknown) => records(async () => owner, input, undefined, document);
        const native = race === "native" || race === "native-hint";
        let announced = false;
        const draftId = `local-chatgpt:${crypto.randomUUID()}`;
        const running = {
            turnId: sibling,
            promptAt: 10,
            replyAt: null,
            phase: {
                key: JSON.stringify([sibling, "in_progress"]),
                state: "in_progress",
                turnId: sibling,
                at: 10,
                terminal: false,
                reason: "running",
            },
        };
        const refresh = () =>
            cloud.desktop(
                { kind: "cloud", action: "client-directory", ...owner },
                async () => ({
                    coverage: "local",
                    conversations: [],
                    ...(announced && {
                        nativeSubmission: {
                            id: thread,
                            mode: "work",
                            projectId: null,
                            turnId: sibling,
                        },
                    }),
                    projects: [],
                    conflicts: [],
                    issues: [],
                }),
                document,
            );
        let enabled = true;
        let reads = 0;
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {
                assert.fail();
            },
            async sidebar(command) {
                if (command.kind === "context") return owner;
                assert.equal(command.kind, "cloud");
                if (command.action === "client-directory") return refresh();
                if (native) {
                    assert.equal(command.action, "loaded-activity");
                    assert.deepEqual(command.hint, { turnId: sibling, terminal: false });
                } else {
                    assert.equal(command.action, "submitted-activity");
                    assert.equal(command.draftId, draftId);
                }
                assert.equal(command.id, thread);
                return cloud.desktop(
                    command,
                    async () => {
                        reads++;
                        if (reads === 1 && race === "reading") await refresh();
                        if (reads > 1 && race === "replaced") return null;
                        return running;
                    },
                    document,
                );
            },
        });
        const proofs = new Set<string>();
        const board = createCloudBoard(desktop, {
            owner: () => (enabled ? { ...owner, accountScope: scope } : undefined),
            load: (key) => access(key) as Promise<Record<string, CardRecord>>,
            async save(update) {
                if (update.evidence) proofs.add(update.evidence);
                if (
                    (reads === 1 && race !== "reading" && race !== "consecutive") ||
                    race === "twice"
                )
                    await refresh();
                if (race === "retired") enabled = false;
                await access(update);
            },
        });
        const snapshot = () =>
            board.snapshot(
                {
                    accountScope: scope,
                    states: { in_progress: "Running" },
                    sessions: [],
                    archivedSessions: [],
                },
                true,
                true,
            );
        await snapshot();
        const generation = board.generation();
        assert(generation);
        assert(isThreadId(thread));
        if (native) {
            if (race === "native-hint") {
                board.followTurn(
                    generation,
                    { ...owner, threadId: thread },
                    { turnId: sibling, terminal: false },
                );
                await board.observeInBackground();
                assert.equal(reads, 0);
            }
            announced = true;
        } else
            board.followSubmission(generation, thread, { draftId, mode: "work", projectId: null });
        if (race === "consecutive") await snapshot();
        await board.observeInBackground().catch((error) => {
            if (race !== "retired") throw error;
        });
        const saved = (await access(scope)) as Record<string, CardRecord>;
        assert.equal(reads, race === "retired" ? 1 : 2);
        if (race === "retired" || race === "replaced" || race === "twice") {
            assert.equal(saved[id], undefined);
            return;
        }
        assert.equal(proofs.size, race === "reading" ? 1 : 2);
        assert.equal(saved[id]?.version, 1);
        assert.equal(saved[id]?.execution?.state, "in_progress");
        const view = await snapshot();
        assert.deepEqual(
            view.sessions.map(({ state, readOnly }) => [state, readOnly]),
            [["in_progress", true]],
        );
    });

for (const [label, origin] of views)
    test(`${label} restored summaries use the current millisecond catalogue selection without rewriting the receipt`, async (t) => {
        const { read, catalogue } = accessFixture(t, origin);
        const { activity: _activity, ...base } = detailRow(origin);
        const updatedAt = 1797389679.087337;
        const precise = { ...base, id: thread, updatedAt } as CloudConversation;
        const active = { ...precise, updatedAt: 1797389679.087 };
        const call = async (row: CloudConversation) => {
            const dir = (await read("client-directory", {
                coverage: "local",
                conversations: [row],
                projects: [],
                conflicts: [],
                issues: [],
            })) as CloudDirectory;
            const selected = dir.conversations[0];
            assert(selected);
            return selected;
        };
        const archive = {
            kind: "archive",
            archived: true,
            updatedAt: precise.updatedAt ?? 0,
        } as const;
        assert(
            catalogue.confirm(current.scope, precise.id, { ...precise, archived: true }, archive),
        );
        assert(
            catalogue.confirm(current.scope, precise.id, precise, { ...archive, archived: false }),
        );
        const selected = await call(active);
        const selection = { ...archive, turn: cloudArchiveSelection(selected, 2) };
        assert.equal(validateCloudChange(selection, active), undefined);
        assert.equal(selected.storedOnly, undefined);
        assert.equal(selected.updatedAt, active.updatedAt);
        assert.equal(catalogue.snapshot(current.scope)?.conversations[0]?.updatedAt, updatedAt);
        for (const patch of [
            { updatedAt: 1797389679.086 },
            { updatedAt: 1797389679.0872 },
            { updatedAt: null },
            { title: "another name" },
            { projectId: "g-p-other" },
            { archived: true },
            { nativeReadOnly: true as const },
        ]) {
            assert.equal((await call({ ...active, ...patch })).storedOnly, true);
        }
        const changed = {
            ...active,
            activity: { ...detailRow(origin).activity, turnId: sibling, phase: null },
        };
        assert.equal(validateCloudChange(selection, changed), cloudIssue.newTurn);
        assert.equal(
            validateCloudChange(selection, { ...active, running: true }),
            cloudIssue.newTurn,
        );
    });

test("a live title does not inherit a placeholder marker from a more precise snapshot", async (t) => {
    const { read, catalogue } = accessFixture(t, "tpp");
    const { activity: _activity, ...base } = detailRow("tpp");
    const currentRow = {
        ...base,
        id: thread,
        title: "未命名会话",
        updatedAt: 1797389679.087,
    } as CloudConversation;
    const stored = { ...currentRow, titleMissing: true as const, updatedAt: 1797389679.087337 };
    catalogue.merge(current.scope, { checkedAt: 1, conversations: [stored], projects: [] });
    const directory = (await read("client-directory", {
        coverage: "local",
        conversations: [currentRow],
        projects: [],
        conflicts: [],
        issues: [],
    })) as CloudDirectory;
    const row = directory.conversations[0];
    assert.ok(row);
    assert.equal(row.title, currentRow.title);
    assert.equal(row.storedOnly, undefined);
    assert.equal(row.titleMissing, undefined);
    assert.deepEqual(catalogue.snapshot(current.scope)?.conversations, [stored]);
});
