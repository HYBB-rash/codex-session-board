import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import { type CloudBoard, withCloudBoard } from "../runtime/board/authority/ports/window.js";
import {
    createDesktopConnection,
    localHostId,
    type Thread,
    type ThreadId,
    type Turn,
} from "./desktop/connection.js";
import { fixtureHost } from "./fixture-host.js";
import { emptyLedger } from "./ledger.js";
import { reviewExcerpt } from "./preview.js";
import { createBoardService } from "./service.js";
import { defaults } from "./settings.js";

const id = "00000000-0000-4000-8000-000000000001" as ThreadId;

function answer(text = "私有答复", phase = "final_answer"): Turn {
    return {
        id: "current",
        status: "completed",
        items: [
            { id: "question", type: "userMessage" },
            { id: "answer", type: "agentMessage", phase, text },
        ],
    };
}

function testThread(): Thread {
    return {
        id,
        name: "测试",
        cwd: "/fixture",
        preview: "会话首条消息",
        projectId: null,
        updatedAt: 1,
        createdAt: 1,
        recencyAt: null,
        section: null,
        sectionEnteredAt: null,
        ephemeral: false,
        status: { type: "idle" },
        turns: [answer()],
    };
}

function testDesktop(thread: Thread) {
    const account = { accountId: "account", userId: "user", sections: [] };
    const journal = fixtureHost();
    const reads: string[] = [];
    const native = { turn: () => thread.turns[0] };
    function handle(
        method: string,
        params: { archived?: boolean; itemsView?: string; cursor?: string | null },
    ) {
        if (/^(fs\/|command\/exec$)/.test(method)) return journal.files(method, params);
        if (method === "thread/list")
            return { data: params.archived ? [] : [thread], nextCursor: null };
        if (method === "project/list" || method === "thread/loaded/list")
            return { data: [], nextCursor: null };
        reads.push(method);
        if (method === "thread/read") return { thread };
        assert.equal(method, "thread/turns/list");
        assert.equal(params.itemsView, "summary");
        assert(!params.cursor);
        return { data: [native.turn()], nextCursor: null };
    }
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        async sidebar(command) {
            if (command.kind === "data-home") return "/fixture";
            if (command.kind === "context") return { ...account };
            if (command.kind === "local-project-memberships") return {};
            if (command.kind === "side-chat-links") return { kind: "available", links: [] };
            return assert.fail(command.kind);
        },
        async send(payload) {
            const { request } = payload as {
                request: { id: string; method: string; params: object };
            };
            const result = structuredClone(handle(request.method, request.params));
            desktop.receive({
                type: "mcp-response",
                hostId: localHostId,
                message: { id: request.id, result },
            });
        },
    });
    return { desktop, reads, native, account, journal };
}

function fixture(context: TestContext) {
    const previous = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", previous));
    const thread = testThread();
    const { desktop, reads, native, account, journal } = testDesktop(thread);
    const cache: string[] = [];
    const settings = { ...defaults };
    const service = createBoardService(desktop, {
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => emptyLedger(),
        saveTaskCache: async (_, cards) => {
            cache.push(JSON.stringify(cards));
        },
        settings: async () => settings,
        writeLedger: async () => assert.fail(),
        settleLedger: async () => assert.fail(),
        closePage: () => assert.fail(),
        authority: () => {},
        updateStatus: async () => assert.fail(),
        proof: () => {},
    });
    const open = (route?: string, cloud = {} as CloudBoard) =>
        withCloudBoard(cloud, service, async () => assert.fail(), route);
    const mounted = open("board");
    const read = async () => {
        const page = (await mounted("/api/sessions")) as {
            sessions: { state: string; reviewExcerpt?: string }[];
        };
        return page.sessions[0];
    };
    return { service, read, thread, account, reads, cache, native, open, journal, settings };
}

test("Codex publishes only the confirmed answer to a mounted board without another read", async (context) => {
    const { service, read, reads, cache, open, journal } = fixture(context);
    await service.refresh();
    const requested = ["thread/turns/list", "thread/read", "thread/read", "thread/turns/list"];
    const card = await read();
    assert.equal(card?.state, "review");
    assert.equal(card?.reviewExcerpt, "私有答复");
    assert.deepEqual(reads, requested);
    assert.ok(cache.length);
    assert.equal(journal.record(id), undefined);
    const updates: unknown[] = [];
    service.subscribe((snapshot) => updates.push(snapshot))();
    assert.doesNotMatch(
        JSON.stringify([
            cache,
            service.snapshot(),
            await service.desktopSnapshot(),
            await service.request("/api/sessions"),
            await open()("/api/sessions"),
            updates,
        ]),
        /私有答复|reviewExcerpt/u,
    );
});

test("the current completed main reply is bounded plain text, never process or interrupted output", () => {
    const initial = answer(
        `**改动**\n[已完成](/private/folder)![图](image.png)\u202E\n${"🍐".repeat(200)}`,
    );
    const text = reviewExcerpt(initial, initial);
    assert.equal(text, `改动 已完成 ${"🍐".repeat(152)}…`);
    for (const item of [
        answer("过程", "commentary"),
        { ...answer(), status: "interrupted" },
        { ...answer(), status: "inProgress" },
        { ...answer(), itemsView: "notLoaded" },
        { ...answer(), error: { message: "error" } },
    ])
        assert.equal(reviewExcerpt(item, item), undefined);
    assert.equal(reviewExcerpt(initial, { ...initial, id: "other" }), undefined);
});

test("a changed or conflicting answer clears the excerpt even when the card stays in review", async (context) => {
    const { service, read, native, thread } = fixture(context);
    await service.refresh();
    assert.equal((await read())?.reviewExcerpt, "私有答复");
    let changes = 0;
    const stop = service.subscribe(() => changes++);
    let checked = 0;
    native.turn = () => (++checked === 1 ? answer() : answer("不同的结果"));
    service.notice(localHostId, id);
    assert.equal((await read())?.reviewExcerpt, undefined);
    await service.reconcile();
    const card = await read();
    assert.equal(card?.state, "review");
    assert.equal(card.reviewExcerpt, undefined);
    assert.ok(changes >= 2);
    stop();
    thread.status = { type: "active" };
    native.turn = () => ({ ...answer(), id: "next", status: "inProgress" });
    service.notice(localHostId, id);
    await service.reconcile();
    assert.equal((await read())?.state, "in_progress");
    assert.equal((await read())?.reviewExcerpt, undefined);
});

test("the desktop excerpt stays out of cloud reads, stale routes and withdrawn accounts", async (context) => {
    const { service, read, account, open, settings } = fixture(context);
    await service.refresh();
    const scope = service.accountScope();
    assert.ok(scope && service.setCloudWorkspace(scope, true));
    const cloud = {
        generation: () => "generation",
        async snapshot(base: object) {
            assert.doesNotMatch(JSON.stringify(base), /私有答复|reviewExcerpt/u);
            return base;
        },
    } as unknown as CloudBoard;
    const page = await open("board", cloud)("/api/sessions");
    assert.match(JSON.stringify(page), /私有答复/u);
    service.setCloudWorkspace(scope, false);
    settings.writableThreadIds = [];
    await service.refresh();
    assert.equal((await read())?.reviewExcerpt, undefined);
    account.accountId = "new";
    await assert.rejects(read, { message: serviceHostIssue.account });
    assert.equal(service.snapshot().offline, true);
});

test("a historical head may supply its answer, but a related side thread never does", async (context) => {
    const { thread, service, read, reads } = fixture(context);
    thread.status = { type: "notLoaded" };
    await service.refresh();
    assert.equal((await read())?.reviewExcerpt, "私有答复");
    assert.deepEqual(reads, ["thread/turns/list"]);
    thread.attachedToThreadId = "00000000-0000-4000-8000-000000000002" as ThreadId;
    service.notice(localHostId, id);
    await service.reconcile();
    assert.equal((await read())?.reviewExcerpt, undefined);
});

test("restoring write access cannot revive a stale excerpt before a fresh native check", async (context) => {
    const { service, read, settings, native, reads } = fixture(context);
    await service.refresh();
    assert.equal((await read())?.reviewExcerpt, "私有答复");
    const requested = [...reads];
    settings.writableThreadIds = [id];
    await service.refresh();
    assert.equal((await read())?.reviewExcerpt, "私有答复");
    settings.writableThreadIds = [];
    await service.refresh();
    assert.equal((await read())?.reviewExcerpt, undefined);
    native.turn = () => answer("重新核对后的答复");
    service.notice(localHostId, id);
    await service.reconcile();
    settings.writableThreadIds = [id];
    await service.refresh();
    const restored = await read();
    assert.deepEqual(reads, requested);
    assert.equal(restored?.state, "review");
    assert.equal(restored.reviewExcerpt, undefined);
    service.notice(localHostId, id);
    await service.reconcile();
    assert.equal((await read())?.reviewExcerpt, "重新核对后的答复");
    assert.deepEqual(reads, [...requested, ...requested]);
});
