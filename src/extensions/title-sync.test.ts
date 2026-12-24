import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { serviceEditIssue } from "../i18n/wire/serviceEdit.js";
import {
    createDesktopConnection,
    type HostSectionId,
    type LogicalSectionId,
    localHostId,
    type SidebarContext,
    type Thread,
    type ThreadId,
} from "./desktop/connection.js";
import { fixtureHost } from "./fixture-host.js";
import { emptyLedger } from "./ledger.js";
import { createBoardRecords } from "./records.js";
import { type BoardService, type Card, createBoardService } from "./service.js";
import type { SessionIntent } from "./session-intent.js";
import { readSettings } from "./settings.js";

const first = "00000000-0000-4000-8000-000000000001" as ThreadId;
const second = "00000000-0000-4000-8000-000000000002" as ThreadId;
const account = JSON.stringify(["account", "user"]);
const sections = [
    { id: "review", name: "待审阅" },
    { id: "active", name: "进行中" },
    { id: "blocked", name: "已阻塞" },
].map(({ id, name }) => ({
    id: id as LogicalSectionId,
    name,
    hostSectionIds: { local: `${id}-replica` as HostSectionId },
    itemKeys: [],
}));
const context: SidebarContext = { accountId: "account", userId: "user", sections };

function thread(id: ThreadId): Thread {
    return {
        id,
        name: "[待审阅]【进行中】 ✨ [构建] 原标题中段 [已阻塞] ".concat("完整标题".repeat(90)),
        cwd: "/fixture",
        preview: "short preview",
        projectId: null,
        updatedAt: 1,
        createdAt: 1,
        recencyAt: null,
        section: { id: "review-replica" as HostSectionId, name: "待审阅" },
        sectionEnteredAt: 1,
        ephemeral: false,
        status: { type: "notLoaded" },
        turns: [],
    };
}

interface Packet {
    hostId: string;
    request: {
        id: string;
        method: string;
        params: { archived?: boolean; threadId?: ThreadId; name?: string };
    };
}

function desktopFixture(
    journal: ReturnType<typeof fixtureHost>,
    threads: Map<ThreadId, Thread>,
    readContext: () => Promise<SidebarContext>,
    readThread: (row: Thread) => Promise<Thread>,
    rename: (row: Thread, name: string) => Promise<void>,
    moved: (row: Thread) => void,
) {
    async function handle({ method, params }: Packet["request"]): Promise<unknown> {
        if (/^(fs\/|command\/exec$)/.test(method)) return journal.files(method, params);
        if (method === "thread/list")
            return { data: params.archived ? [] : [...threads.values()], nextCursor: null };
        if (method === "project/list" || method === "thread/loaded/list")
            return { data: [], nextCursor: null };
        const row = params.threadId && threads.get(params.threadId);
        assert.ok(row);
        if (method === "thread/turns/list") return { data: row.turns, nextCursor: null };
        if (method === "thread/read") return { thread: await readThread(row) };
        assert.equal(method, "thread/name/set");
        assert.ok(params.name);
        await rename(row, params.name);
        return {};
    }

    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        async sidebar(command) {
            if (command.kind === "data-home") return "/fixture";
            if (command.kind === "context") return readContext();
            if (command.kind === "local-project-memberships") return {};
            if (command.kind === "side-chat-links") return { kind: "available", links: [] };
            assert.equal(command.kind, "move");
            const row = threads.get(command.threadId as ThreadId);
            const section = sections.find(({ id }) => id === command.to);
            assert.ok(row && section);
            row.section = { id: section.hostSectionIds.local, name: section.name };
            row.sectionEnteredAt = Date.now();
            moved(row);
            return null;
        },
        async send(payload) {
            const packet = payload as Packet;
            desktop.receive({
                type: "mcp-response",
                hostId: packet.hostId,
                message: {
                    id: packet.request.id,
                    result: structuredClone(await handle(packet.request)),
                },
            });
        },
    });
    return desktop;
}

function testRecords(testContext: TestContext) {
    const directory = mkdtempSync(join(tmpdir(), "session-board-title-"));
    const previous = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    testContext.after(() => {
        Reflect.set(globalThis, "window", previous);
        rmSync(directory, { recursive: true, force: true });
    });
    const file = join(directory, "records.json");
    const records = createBoardRecords(file);
    return { records, file };
}

function assertBoardProof(stage: string): void {
    if (stage === "board-side-chat-coverage") return;
    assert.equal(stage, "board-native-move");
}

function fixture(testContext: TestContext) {
    const { records, file } = testRecords(testContext);
    const threads = new Map([first, second].map((id) => [id, thread(id)]));
    const names: { threadId: ThreadId; name: string }[] = [];
    const native = {
        context: async () => context,
        async read(row: Thread): Promise<Thread> {
            return row;
        },
        moved: (_row: Thread): void => {},
    };

    const journal = fixtureHost();
    const cache: Card[][] = [];
    function reopen() {
        const store = createBoardRecords(file);
        const desktop = desktopFixture(
            journal,
            threads,
            () => native.context(),
            (row) => native.read(row),
            async (row, name) => {
                names.push({ threadId: row.id, name });
                row.name = name;
            },
            (row) => native.moved(row),
        );
        return createBoardService(desktop, {
            load: async (key) => ({ records: store.account(key), legacyCachedCards: [] }),
            loadLedger: async () => emptyLedger(),
            loadTaskCache: async () => structuredClone(cache.at(-1) ?? []),
            async saveTaskCache(_, cards) {
                cache.push(JSON.parse(JSON.stringify(cards)));
            },
            writeLedger: async () => assert.fail("Title must not touch the ledger"),
            settleLedger: async () => assert.fail("Title must not settle an archive"),
            settings: async () => readSettings({ syncTitles: true, taskState: "host" }),
            closePage: () => assert.fail("Title must not navigate"),
            authority: () => {},
            updateStatus: async () => assert.fail("Title must not change release"),
            proof: assertBoardProof,
        });
    }

    const seed = (id: ThreadId) => {
        const record = {
            note: "持久备注",
            version: 1,
            inputVersion: 3,
            title: { state: "review" },
        };
        const saved = { ...records.account(account), [id]: record };
        writeFileSync(file, JSON.stringify({ [account]: saved }));
    };
    return { reopen, names, threads, native, records, seed, file, journal, cache };
}

function save(service: BoardService, note: string) {
    const card = service.snapshot().sessions.find(({ threadId }) => threadId === first);
    assert.ok(card);
    const { id, version, inputVersion, sectionVersion } = card;
    return service.update({ id, intent: "save-note", note, version, inputVersion, sectionVersion });
}

function conclude(row: Thread, completedAt: number) {
    row.status = { type: "idle" };
    row.updatedAt = completedAt;
    row.section = { id: "active-replica" as HostSectionId, name: "进行中" };
    row.turns = [
        {
            id: `turn-${row.id}`,
            status: "completed",
            startedAt: completedAt - 1,
            completedAt,
            items: [],
        },
    ];
}

test("native placement and titles stay unchanged when a turn finishes", async (testContext) => {
    const { reopen, names, native, threads } = fixture(testContext);
    const service = reopen();
    await service.refresh();
    native.moved = () => assert.fail("后台不得写入原生分区");
    conclude(phaseThread(threads), Date.now() / 1000);
    const originalSection = structuredClone(phaseThread(threads).section);
    assert.equal(originalSection?.id, "active-replica");
    await service.refresh();
    const reopened = reopen();
    await reopened.refresh();
    assert.equal(phaseCard(reopened).state, "review");
    assert.deepEqual(phaseThread(threads).section, originalSection);
    assert.equal(names.length, 0);
});

test("legacy note saves never schedule a native title write", async (testContext) => {
    const { reopen, names, journal, threads } = fixture(testContext);
    const service = reopen();
    await service.refresh();
    const row = phaseThread(threads);
    row.name = `[待审阅]【进行中】 ✨ [构建] 新标题中段 [已阻塞] ${"完整标题".repeat(90)}`;
    const title = row.name;
    const saved = await save(service, "新备注");
    assert.equal(saved.session.title, title);
    assert.equal(saved.session.note, "新备注");
    assert.equal(saved.session.version, 1);
    assert.deepEqual(journal.record(first), {
        note: "新备注",
        version: 1,
        inputVersion: 0,
    });
    assert.deepEqual(names, []);
});

test("reopening ignores a legacy title job and displays the complete current title", async (testContext) => {
    const { reopen, names, native, records, seed, threads, file, journal } = fixture(testContext);
    seed(first);
    const original = readFileSync(file, "utf8");
    const row = phaseThread(threads);
    row.name = "[待审阅]【进行中】 用户原文 [已阻塞]";
    let reads = 0;
    native.read = async (current) => {
        reads++;
        return current;
    };
    const service = reopen();
    await service.refresh();
    assert.equal(reads, 0);
    assert.equal(readFileSync(file, "utf8"), original);
    assert.deepEqual(records.account(account)[first], {
        note: "持久备注",
        version: 1,
        inputVersion: 3,
    });
    assert.equal(phaseCard(service).title, row.name);
    assert.equal(phaseCard(service).version, 0);
    const saved = await save(service, "仍可编辑备注");
    assert.equal(saved.session.title, row.name);
    assert.equal(journal.record(first)?.note, "仍可编辑备注");
    assert.equal(readFileSync(file, "utf8"), original);
    assert.equal(Object.hasOwn(journal.record(first) ?? {}, "title"), false);
    assert.deepEqual(names, []);
});

function running(row: Thread, id: string, at: number, flags: string[] = []): void {
    row.updatedAt = at;
    row.status = { type: "active", activeFlags: flags };
    row.turns = [{ id, status: "inProgress", startedAt: at, items: [] }];
}

function phaseCard(service: BoardService) {
    const card = service.snapshot().sessions.find(({ threadId }) => threadId === first);
    assert.ok(card);
    return card;
}

function phaseThread(threads: Map<ThreadId, Thread>) {
    const row = threads.get(first);
    assert.ok(row);
    return row;
}

test("reopening ignores a saved native move intent and keeps manual placement", async (testContext) => {
    const { reopen, native, records, threads, journal } = fixture(testContext);
    const initial = reopen();
    await initial.refresh();
    await save(initial, "保留备注");
    const previous = journal.record(first);
    assert.ok(previous);
    records.write({
        account,
        id: first,
        expected: 0,
        record: {
            ...previous,
            version: 1,
            pendingPhaseKey: '["running","in_progress",[]]',
        },
    });
    const row = phaseThread(threads);
    running(row, "running", Date.now() / 1000);
    const originalSection = structuredClone(row.section);
    assert.equal(originalSection?.id, "review-replica");
    native.moved = () => assert.fail("旧后台意图不得触发原生移列");
    const reopened = reopen();
    await reopened.refresh();
    const card = phaseCard(reopened);
    assert.deepEqual(row.section, originalSection);
    assert.equal(card.state, "in_progress");
    assert.equal(card.manual, false);
    assert.equal(card.note, "保留备注");
    assert.equal(records.account(account)[first]?.pendingPhaseKey, '["running","in_progress",[]]');
});

test("passive history and queued text cannot start or finish a turn", async (testContext) => {
    const { reopen, threads, native, journal } = fixture(testContext);
    const service = reopen();
    await service.refresh();
    const row = phaseThread(threads);
    await save(service, "人工决定");
    const previous = phaseCard(service);
    native.moved = () => assert.fail("没有真实执行，不得移卡");
    running(row, "queued", Date.now() / 1000);
    row.status = { type: "idle" };
    const [turn] = row.turns;
    assert.ok(turn);
    turn.items.push({ id: "user", type: "userMessage" });
    await service.refresh();
    turn.id = "changed-id";
    turn.items.push({ id: "text", type: "agentMessage", phase: "commentary", text: "已完成" });
    await service.refresh();
    const card = await expectCurrent(service, null);
    assert.equal(card.canDefer, false);
    assert.equal(journal.record(first)?.version, previous.version);
    assert.equal(journal.record(first)?.note, "人工决定");
    assert.equal(journal.record(first)?.execution, undefined);
});

test("first native input advances the same revision before a save or a history scan", async (testContext) => {
    const { reopen, threads, journal } = fixture(testContext);
    const service = reopen();
    await service.refresh();
    const initial = phaseCard(service);
    const beforeScan = threads.get(first);
    const duringScan = threads.get(second);
    assert.ok(beforeScan && duringScan);
    for (const row of [beforeScan, duringScan]) {
        row.turns = [
            {
                id: "first-turn",
                status: "inProgress",
                startedAt: row.updatedAt,
                items: [{ id: "first-input", type: "userMessage" }],
            },
        ];
    }

    await assert.rejects(save(service, "陈旧表单"), { message: serviceEditIssue.card });
    const refreshed = phaseCard(service);
    assert.equal(refreshed.note, initial.note);
    assert.equal(refreshed.state, initial.state);
    assert.equal(refreshed.inputVersion, initial.inputVersion + 1);
    assert.equal(journal.record(first)?.confirmedInputKey, undefined);
    for (const row of [beforeScan, duringScan]) row.status = { type: "active" };
    await service.refresh();
    assert.equal(phaseCard(service).inputVersion, refreshed.inputVersion);
    const scanned = service.snapshot().sessions.find((row) => row.id === second);
    assert.equal(scanned?.inputVersion, refreshed.inputVersion);
    assert.equal(scanned?.archiveInputKey, phaseCard(service).archiveInputKey);
    assert.equal(journal.record(first), undefined);
    assert.equal(journal.record(second), undefined);
    const saved = await save(service, "确认新输入");
    assert.equal(saved.session.inputVersion, refreshed.inputVersion);
    const record = journal.record(first);
    assert.ok(record?.inputKey);
    assert.equal(record.confirmedInputKey, record.inputKey);
});

async function expectCurrent(
    service: BoardService,
    state: "in_progress" | "blocked" | "review" | "deferred" | null,
) {
    const view = service.snapshot();
    const matches = (row: { id: string }) => row.id === first;
    assert.equal(view.recoveringSessions.some(matches), false);
    assert.equal("scanningSessions" in view, false);
    assert.deepEqual(
        view.sessions.filter(matches).map((row) => row.state),
        [state],
    );
    const opened: string[] = [];
    await service.openBesideBoard(first, async (target) => {
        opened.push(target.threadId);
    });
    assert.deepEqual(opened, [first]);
    return phaseCard(service);
}

for (const expected of ["in_progress", "review", "blocked"] as const) {
    test(`a replacement branch remains present and opens as ${expected} without the old turn`, async (testContext) => {
        const { threads, reopen, journal } = fixture(testContext);
        const row = phaseThread(threads);
        const at = Date.now() / 1000;
        row.path = "/fixture/history/original";
        conclude(row, at);
        const initial = reopen();
        await initial.refresh();
        const { id, version, inputVersion, sectionVersion } = phaseCard(initial);
        await initial.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "defer",
            note: "keep",
            deferReason: "later",
        });
        const before = journal.record(first);
        assert.equal(before?.decision, "defer");
        row.name = "renamed";
        const kept = reopen();
        await kept.refresh();
        assert.equal((await expectCurrent(kept, "deferred")).deferReason, "later");
        assert.deepEqual(journal.record(first), before);
        const original = structuredClone(row);
        row.path = "/fixture/history/replacement";
        running(row, "replacement", at + 1);
        if (expected !== "in_progress") {
            row.status = { type: "idle" };
            row.turns = [
                {
                    id: "replacement",
                    status: expected === "review" ? "completed" : "failed",
                    items: [],
                    completedAt: at + 2,
                },
            ];
        }
        const replaced = reopen();
        await replaced.refresh();
        const card = await expectCurrent(replaced, expected);
        assert.equal(card.note, "keep");
        assert.equal(card.canDefer, expected !== "in_progress");
        assert.equal(journal.record(first)?.decision, undefined);
        Object.assign(row, original);
        const rolledBack = reopen();
        await rolledBack.refresh();
        await expectCurrent(rolledBack, "review");
        assert.equal(journal.record(first)?.decision, undefined);
    });
}

function action(service: BoardService, intent: SessionIntent) {
    const { id, version, inputVersion, sectionVersion } = phaseCard(service);
    return { id, version, inputVersion, sectionVersion, intent };
}

test("editing the deferral reason cannot renew the decision or follow a new turn", async (t) => {
    const { threads, reopen, journal } = fixture(t);
    const row = phaseThread(threads);
    const service = reopen();
    const at = Date.now() / 1000;
    conclude(row, at);
    await service.refresh();
    const reason = (deferReason: string) => ({
        ...action(service, "edit-defer-reason"),
        deferReason,
    });
    await assert.rejects(service.update(reason("not deferred")));
    await service.update({ ...action(service, "defer"), note: "keep", deferReason: "old" });
    const before = journal.record(first);
    assert(before?.deferred);
    const stale = reason("stale");
    await assert.rejects(service.update({ ...reason("new"), note: "overwrite" }));
    const { session } = await service.update(reason("new"));
    assert.equal(session.deferReason, "new");
    assert.deepEqual(journal.record(first), {
        ...before,
        deferred: { ...before.deferred, reason: "new" },
        version: before.version + 1,
    });
    await assert.rejects(service.update(stale));
    const cleared = await service.update(reason(""));
    assert.equal(cleared.session.state, "deferred");
    assert.equal(cleared.session.deferReason, null);
    assert.equal(journal.record(first)?.selectedAt, before.selectedAt);
    const open = reason("discard");
    running(row, "next", at + 1);
    await assert.rejects(service.update(open));
    await service.refresh();
    assert.equal(phaseCard(service).state, "in_progress");
    assert.equal(phaseCard(service).note, "keep");
    assert.equal(journal.record(first)?.decision, undefined);
});

test("reading inputs and replies updates the view without a task journal", async (context) => {
    const { reopen, threads, journal } = fixture(context);
    const service = reopen();
    const row = phaseThread(threads);
    const at = Date.now() / 1000;
    const input = { id: "new-prompt", type: "userMessage" };
    running(row, "turn", at);
    row.turns[0]?.items.push(input);
    for (const flag of [undefined, "waitingOnApproval", "waitingOnUserInput", undefined]) {
        row.status = { type: "active", activeFlags: flag ? [flag] : [] };
        await service.refresh();
        const card = await expectCurrent(service, flag ? "blocked" : "in_progress");
        assert.equal(card.canDefer, false);
        assert.equal(card.inputVersion, 1);
        await assert.rejects(service.update(action(service, "defer")));
        assert.equal(journal.record(first), undefined);
    }
    const answer = { id: "answer", type: "agentMessage", phase: "final_answer", text: "done" };
    row.status = { type: "idle" };
    row.turns = [{ id: "turn", status: "completed", items: [input, answer] }];
    await service.refresh();
    const completed = await expectCurrent(service, "review");
    assert.equal(completed.previewTurnId, "turn");
    assert.equal(journal.record(first), undefined);
    await save(service, "preserve");
    const saved = journal.record(first);
    assert.equal(saved?.version, 1);
    assert.equal(saved?.previewTurnId, undefined);
    running(row, "next", at + 1);
    row.turns[0]?.items.push({ ...input, id: "another" });
    await service.refresh();
    const next = phaseCard(service);
    assert.equal(next.previewTurnId, undefined);
    assert.equal(next.followUp, true);
    assert.equal(next.inputVersion, 2);
    assert.deepEqual(journal.record(first), saved);
});

test("an old deferral cannot apply to a different turn without user input items", async (context) => {
    const { threads, reopen, journal } = fixture(context);
    const row = phaseThread(threads);
    const service = reopen();
    conclude(row, Date.now() / 1000);
    await service.refresh();
    const stale = action(service, "defer");
    row.turns = [{ id: "replacement", status: "completed", items: [] }];
    await assert.rejects(service.update(stale), { message: serviceEditIssue.card });
    assert.equal(journal.record(first), undefined);
    assert.equal(phaseCard(service).state, "review");
    assert.notEqual(phaseCard(service).sectionVersion, stale.sectionVersion);
    await assert.rejects(service.update(stale), { message: serviceEditIssue.card });
    await service.update(action(service, "defer"));
    assert.equal(journal.record(first)?.execution?.turnId, "replacement");
});

test("a stale note may learn a successor but cannot attach its input to a superseded decision", async (context) => {
    const { threads, reopen, journal } = fixture(context);
    const row = phaseThread(threads);
    const service = reopen();
    const at = Date.now() / 1000;
    conclude(row, at);
    await service.refresh();
    await service.update({ ...action(service, "defer"), deferReason: "later", note: "keep" });
    const old = phaseCard(service);
    running(row, "new", at + 1);
    row.turns[0]?.items.push({ id: "prompt", type: "userMessage" });
    await assert.rejects(save(service, "discard"), { message: serviceEditIssue.card });
    const current = await expectCurrent(service, "in_progress");
    assert.equal(current.note, "keep");
    assert.equal(current.version, old.version + 1);
    assert.equal(journal.record(first)?.decision, undefined);
    await service.refresh();
    assert.equal(phaseCard(service).version, current.version);
});

test("cold history shortcuts cannot overwrite a verified same-turn failure with late success", async (context) => {
    const { threads, reopen, journal } = fixture(context);
    threads.delete(second);
    const row = phaseThread(threads);
    const service = reopen();
    for (const [result, state] of [
        ["failed", "blocked"],
        ["completed", null],
        ["completed", null],
        ["failed", "blocked"],
    ] as const) {
        row.updatedAt++;
        row.status = { type: "notLoaded" };
        row.turns = [
            { id: "original", status: result, items: [{ id: "user", type: "userMessage" }] },
        ];
        await service.refresh();
        assert.equal((await expectCurrent(service, state)).canDefer, state === "blocked");
        assert.equal(journal.record(first), undefined);
    }
});

test("a historical deferral with a manual turn survives its own branch only once", async (context) => {
    const { threads, reopen, journal } = fixture(context);
    threads.delete(second);
    const row = phaseThread(threads);
    row.status = { type: "notLoaded" };
    row.turns = [{ id: "one", status: "completed", items: [] }];
    const original = reopen();
    await original.refresh();
    const { accountScope } = phaseCard(original);
    const path = `/fixture/enhancer-tasks-v2-${accountScope}/${first}.1.json`;
    const encoded = Buffer.from(
        JSON.stringify({
            operation: crypto.randomUUID(),
            confirmedAt: 1,
            record: {
                version: 1,
                inputVersion: 0,
                note: "legacy",
                manual: true,
                manualTurnId: "one",
                legacyPlacement: "deferred",
                deferred: { reason: "later", sectionVersion: "old" },
            },
        }),
    ).toString("base64");
    journal.files("fs/writeFile", { path, dataBase64: encoded });
    for (const [turn, state] of [
        ["one", "deferred"],
        ["two", "review"],
        ["one", "review"],
    ] as const) {
        const service = reopen();
        row.turns = [{ id: turn, status: "completed", items: [] }];
        await service.refresh();
        const card = await expectCurrent(service, state);
        assert.equal(card.note, "legacy");
        assert.equal(card.version, state === "deferred" ? 1 : 2);
        assert.deepEqual(journal.files("fs/readFile", { path }), { dataBase64: encoded });
    }
});

test("routine refreshes reuse a read-only cache and never persist live action credentials", async (context) => {
    const { reopen, threads, cache, journal } = fixture(context);
    threads.delete(second);
    const row = phaseThread(threads);
    conclude(row, Date.now() / 1000);
    const view = reopen();
    for (let poll = 0; poll < 5; poll++) await view.refresh();
    assert.equal(cache.length, 1);
    const cached = cache[0]?.[0];
    assert(cached?.readOnly);
    assert.equal(cached.accessId, undefined);
    assert.equal(cached.sectionVersion, null);
    assert.equal(cached.canDefer, false);
    assert.equal(cached.canArchive, false);
    assert.equal(cached.canOpen, false);
    const next = reopen();
    await next.refresh();
    assert.equal(cache.length, 1);
    const current = await expectCurrent(next, "review");
    assert(current.accessId && current.sectionVersion && current.canDefer);
    row.name = "changed";
    await next.refresh();
    assert.equal(cache.length, 2);
    assert.equal(cache.at(-1)?.[0]?.title, "changed");
    assert.equal(journal.record(first), undefined);
});
