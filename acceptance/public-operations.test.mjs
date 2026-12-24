import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Script } from "node:vm";
import { connectBoard } from "../dist/compat/client.js";
import { createMcpHandler } from "../dist/compat/mcp.js";
import { startBoardServer } from "../dist/compat/server.js";
import { lifecycleState } from "../dist/extensions/lifecycle.js";
import { legacySectionNames } from "../dist/extensions/placement.js";
import { createBoardFixture } from "./board-fixture.mjs";

const require = createRequire(import.meta.url);
globalThis.window = { setTimeout, clearTimeout };

function isolated(context) {
    const directory = mkdtempSync(join(tmpdir(), "board-public-acceptance-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    return directory;
}

function fixtureTurn({ laterTurn, incomplete, finished }) {
    return {
        id: laterTurn ? "round-two" : "round-one",
        status: laterTurn || finished ? "completed" : "inProgress",
        itemsView: incomplete ? "notLoaded" : "summary",
        startedAt: laterTurn ? Date.now() / 1000 + 1 : 1001,
        items: incomplete
            ? []
            : [
                  { id: "input-one", type: "userMessage" },
                  { id: "input-two", type: "userMessage" },
              ],
    };
}

function createPublicBoardFixture(directory, states, settings) {
    const controls = {
        commands: [],
        nativeMethods: [],
        newInput: false,
        incomplete: false,
        laterTurn: false,
    };

    function transport(packet, desktop, forward) {
        const { hostId, request } = packet;
        controls.nativeMethods.push(request.method);
        if (
            controls.laterTurn &&
            (request.method === "thread/read" || request.method === "thread/list")
        ) {
            return forward(packet, {
                receive(reply) {
                    const { result } = reply.message;
                    const rows = result.thread ? [result.thread] : result.data;
                    for (const row of rows) row.status = { type: "idle" };
                    desktop.receive(reply);
                },
            });
        }
        if ((controls.newInput || controls.incomplete) && request.method === "thread/turns/list") {
            return desktop.receive({
                type: "mcp-response",
                hostId,
                message: {
                    id: request.id,
                    result: {
                        data: [
                            fixtureTurn(controls),
                            ...(controls.laterTurn
                                ? [fixtureTurn({ laterTurn: false, incomplete: false })]
                                : []),
                        ],
                        nextCursor: null,
                    },
                },
            });
        }
        return forward(packet, desktop);
    }

    function sidebar(command, forward) {
        controls.commands.push(command);
        return forward(command);
    }

    function edit(intent, note) {
        const { id, version, inputVersion, sectionVersion } = board.card();
        return { id, intent, note, version, inputVersion, sectionVersion };
    }

    const board = createBoardFixture(directory, states, {
        transport,
        sidebar,
        lazyDeferred: true,
        settings,
    });
    return {
        get service() {
            return board.service;
        },
        reopen: board.reopen,
        nativeMove: board.nativeMove,
        step: board.step,
        card: board.card,
        persisted: board.persisted,
        controls,
        edit,
    };
}

async function liveBoard(context, settings) {
    const directory = isolated(context);
    const board = createPublicBoardFixture(directory, Object.entries(legacySectionNames), settings);
    await board.step("running", 1000);
    const server = await startBoardServer({
        stateDir: directory,
        port: 0,
        request: (route, body) => board.service.request(route, body),
        activeAccount: () => "acceptance-account",
    });
    context.after(() => server.close());
    const client = await connectBoard(directory);
    const rpc = createMcpHandler({ request: client.request, version: "acceptance" });
    const mcpUpdate = async (payload) => {
        const response = await rpc(
            JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: { name: "board_update", arguments: payload },
            }),
        );
        assert.equal(response.id, 1);
        assert.ok("result" in response);
        return response.result;
    };
    return { ...server, directory, board, client, mcpUpdate };
}

function assertRejected(result) {
    assert.deepEqual(Object.keys(result).sort(), ["content", "isError"]);
    assert.equal(result.isError, true);
    assert.match(result.content[0]?.text, /卡片位置或输入已更新/);
}

function changes(board) {
    const { files, taskJournal } = board.persisted();
    assert.equal(files[0], null, "the old board record must remain untouched");
    const rows = taskJournal.filter((row) => row.startsWith("{")).map(JSON.parse);
    return rows
        .sort((a, b) => (a.session ?? a.record).version - (b.session ?? b.record).version)
        .map(({ schemaVersion, session, record, confirmedAt, operation }, index) => {
            const saved = session ?? record;
            assert.equal(schemaVersion, saved.execution ? 2 : undefined);
            assert.equal(saved.execution ? record : session, undefined);
            assert.ok(Number.isFinite(confirmedAt));
            assert.match(operation, /^[a-f\d-]{36}$/);
            assert.equal(saved.version, index + 1);
            assert.equal(Object.hasOwn(saved, "state"), false);
            return { state: lifecycleState(saved), note: saved.note, version: saved.version };
        });
}

function assertCurrentSession(current, previous, reopened = false) {
    assert.ok(current.taskStateConfirmedAt >= previous.taskStateConfirmedAt);
    const expected = { ...previous, taskStateConfirmedAt: current.taskStateConfirmedAt };
    if (reopened) {
        assert.notEqual(current.sectionVersion, previous.sectionVersion);
        assert.notEqual(current.accessId, previous.accessId);
        expected.accessId = current.accessId;
        expected.sectionVersion = current.sectionVersion;
    }
    assert.deepEqual(current, expected);
}

function packageMcp(directory) {
    const root = new URL("../", import.meta.url);
    const plugin = JSON.parse(readFileSync(new URL(".codex-plugin/plugin.json", root)));
    const { mcpServers } = JSON.parse(readFileSync(new URL(plugin.mcpServers, root)));
    const server = mcpServers.session_board;
    assert.equal(server.command, "node");
    assert.ok(server.env_vars.includes("CODEX_ENHANCER_STATE_DIR"));
    return {
        icon: readFileSync(new URL(plugin.interface.composerIcon, root)).toString("base64"),
        async call(requests) {
            const output = await new Promise((resolve, reject) => {
                const child = execFile(
                    process.execPath,
                    server.args,
                    {
                        cwd: new URL(server.cwd, root),
                        env: {
                            ...process.env,
                            CODEX_ENHANCER_STATE_DIR: directory,
                            CODEX_ENHANCER_LANGUAGE: "en-US",
                        },
                        timeout: 10_000,
                        maxBuffer: 4 * 1024 * 1024,
                    },
                    (error, stdout) => (error ? reject(error) : resolve(stdout)),
                );
                child.stdin.end(
                    requests
                        .map(([method, params], id) =>
                            JSON.stringify({ jsonrpc: "2.0", id, method, params }),
                        )
                        .join("\n"),
                );
            });
            const responses = output.trim().split("\n").map(JSON.parse);
            assert.equal(responses.length, requests.length);
            return responses.map((response, index) => {
                assert.equal(response.id, index);
                assert.ok("result" in response, JSON.stringify(response));
                return response.result;
            });
        },
    };
}

test("the MCP plugin serves the board page without a global entrypoint", async (context) => {
    const { board, directory, url } = await liveBoard(context);
    const mcp = packageMcp(directory);
    const [tools, listed] = await mcp.call([["tools/list"], ["resources/list"]]);
    assert.equal(
        tools.tools.some((tool) =>
            tool._meta?.["openai/ui"]?.entrypoints?.some(({ type }) => type === "global"),
        ),
        false,
    );
    const view = tools.tools.find(({ name }) => name === "board_view");
    assert.ok(view);
    assert.equal(view.title, "Session board");
    assert.equal(view.annotations.readOnlyHint, true);
    assert.deepEqual(view._meta.ui.visibility, ["app", "model"]);
    assert.deepEqual(view.icons[0], {
        src: `data:image/svg+xml;base64,${mcp.icon}`,
        mimeType: "image/svg+xml",
    });
    const resourceUri = view._meta.ui.resourceUri;
    assert.deepEqual(listed.resources, [
        { uri: resourceUri, name: view.title, mimeType: "text/html;profile=mcp-app" },
    ]);
    const [published, opened, snapshot] = await mcp.call([
        ["resources/read", { uri: resourceUri }],
        ["tools/call", { name: view.name }],
        ["tools/call", { name: "board_snapshot" }],
    ]);
    const [page] = published.contents;
    assert.equal(page.uri, resourceUri);
    assert.equal(page.mimeType, listed.resources[0].mimeType);
    assert.equal(page._meta["openai/ui"].preferredDisplayMode, "fullscreen");
    assert.equal(opened.structuredContent.ready, true);
    assert.deepEqual(snapshot.structuredContent.sessions, [board.card()]);
    const html = await fetch(url);
    assert.equal(html.status, 200);
    assert.match(await html.text(), /<script src="\/board\.js" defer>/);
    const script = await fetch(new URL("/board.js", url));
    assert.equal(script.status, 200);
    const webPage = await script.text();
    for (const content of [page.text, webPage]) {
        for (const landmark of ["board-viewport", "reply-reader", "edit-form"]) {
            assert.ok(content.includes(landmark), landmark);
        }
    }
});

test("MCP App and the web page read each other's saved board state", async (context) => {
    const { board, directory, url } = await liveBoard(context);
    const mcp = packageMcp(directory);
    const call = (name, args) => ["tools/call", { name, arguments: args }];
    const sessionFromHTTP = async () => {
        const response = await fetch(new URL("/api/sessions", url));
        assert.equal(response.status, 200);
        const { sessions } = await response.json();
        assert.equal(sessions.length, 1);
        return sessions[0];
    };
    const initial = await sessionFromHTTP();
    const { requestToken } = await (await fetch(new URL("/api/info", url))).json();
    const response = await fetch(new URL("/api/state", url), {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": requestToken,
            Origin: new URL(url).origin,
        },
        body: JSON.stringify(board.edit("save-note", "网页保存的备注")),
    });
    assert.equal(response.status, 200);
    const webSaved = (await response.json()).session;
    assert.equal(webSaved.id, initial.id);
    assert.equal(webSaved.version, initial.version + 1);
    assert.equal(webSaved.inputVersion, initial.inputVersion);
    assert.equal(webSaved.state, "in_progress");
    assert.equal(webSaved.note, "网页保存的备注");
    const [readBack, saved] = await mcp.call([
        call("board_snapshot"),
        call("board_update", board.edit("save-note", "MCP 保存的备注")),
    ]);
    assert.equal(readBack.structuredContent.sessions.length, 1);
    assertCurrentSession(readBack.structuredContent.sessions[0], webSaved);
    assert.equal(saved.structuredContent.ok, true);
    const mcpSaved = saved.structuredContent.session;
    assert.equal(mcpSaved.id, initial.id);
    assert.equal(mcpSaved.version, webSaved.version + 1);
    assert.equal(mcpSaved.inputVersion, webSaved.inputVersion);
    assert.equal(mcpSaved.state, "in_progress");
    assert.equal(mcpSaved.note, "MCP 保存的备注");
    board.reopen();
    await board.service.refresh();
    const reopened = await sessionFromHTTP();
    assertCurrentSession(reopened, mcpSaved, true);
    const [stale] = await mcp.call([
        call("board_update", {
            ...board.edit("save-note", "旧表单"),
            sectionVersion: mcpSaved.sectionVersion,
        }),
    ]);
    assertRejected(stale);
    assertCurrentSession(await sessionFromHTTP(), reopened);
});

test("the MCP resource bundles its SDK and styles without linked scripts or frames", async () => {
    const rpc = createMcpHandler({
        request: () => assert.fail("unexpected write"),
        version: "acceptance",
    });
    const response = await rpc(
        JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "resources/read",
            params: { uri: "ui://session-board/index.html" },
        }),
    );
    assert.equal(response.id, 1);
    assert.ok("result" in response);
    const [resource] = response.result.contents;
    assert.equal(resource.mimeType, "text/html;profile=mcp-app");
    assert.deepEqual(resource._meta.ui.csp, {
        connectDomains: [],
        resourceDomains: [],
        frameDomains: [],
    });
    const scriptTag = /<script(?:\s([^>]*))?>([\s\S]+?)<\/script>/gi;
    const scripts = [...resource.text.matchAll(scriptTag)];
    assert.equal(scripts.length, 1);
    const [, attributes, script] = scripts[0];
    assert.equal(attributes, undefined);
    const document = resource.text.replaceAll(scriptTag, "");
    const external = /<(?:link|iframe|frame|object|embed)\b|<(?:script|img)\b[^>]*\bsrc=/i;
    assert.equal(external.test(document), false, "resource contains a linked asset or frame");
    const styles = [...resource.text.matchAll(/<style(?:\s[^>]*)?>([\s\S]+?)<\/style>/g)];
    assert.match(script, /\.board-page\s*\{/u, "offline stylesheet missing");
    assert.ok(styles.every(([, css]) => !/@import\b|url\(\s*['"]?(?:https?:|\/\/)/i.test(css)));
    assert.doesNotThrow(() => new Script(script));
    for (const signal of ["ui/initialize", "ui/notifications/initialized", "postMessage"]) {
        assert.equal(script.includes(signal), true, signal);
    }
});

test("same-version column sorts share a ledger revision across concurrent writes and reopen", async (context) => {
    const { board, client } = await liveBoard(context);
    const path = "/api/column-sort";
    const request = { state: "review", field: "updated_at", direction: "asc", version: 0 };
    for (const invalid of [{ field: "title" }, { direction: "ASC" }, { state: "absent" }])
        await assert.rejects(board.service.request(path, { ...request, ...invalid }), /排序不合法/);
    const results = await Promise.allSettled([
        client.request(path, request),
        client.request(path, request),
    ]);
    assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
    const rejected = results.find(({ status }) => status === "rejected");
    assert.match(String(rejected.reason), /排序已变更/);
    const todo = { ...request, state: "todo" };
    const before = board.persisted();
    await assert.rejects(client.request(path, todo), /已退役/);
    await assert.rejects(board.service.request(path, todo), /排序不合法/);
    assert.deepEqual(board.persisted(), before);
    board.reopen();
    await board.service.refresh();
    const { columnSorts } = await client.request("/api/sessions");
    assert.deepEqual(columnSorts.review, { field: "created_at", direction: "asc", version: 1 });
    assert.equal(Object.hasOwn(columnSorts, "todo"), false);
    await assert.rejects(client.request(path, request), /排序已变更/);
    await assert.rejects(client.request(path, todo), /已退役/);
    await client.request(path, { ...request, field: "created_at", direction: "desc", version: 1 });
    board.reopen();
    const reopened = await client.request("/api/sessions");
    assert.deepEqual(reopened.columnSorts.review, {
        field: "created_at",
        direction: "desc",
        version: 2,
    });
});

test("recent reply sorting is scoped, responds to completion, and preserves rollback preferences", async (context) => {
    const directory = isolated(context);
    const settings = { recentReplySort: true };
    let completedAt = 1100;
    const board = createBoardFixture(directory, Object.entries(legacySectionNames), {
        settings,
        transport(packet, desktop, forward) {
            const { hostId, request } = packet;
            if (request.method !== "thread/turns/list") return forward(packet, desktop);
            const turn = {
                id: `reply-${completedAt}`,
                status: "completed",
                itemsView: request.params.itemsView,
                completedAt,
                items: [
                    { id: `input-${completedAt}`, type: "userMessage" },
                    { id: "final", type: "agentMessage", phase: "final_answer", text: "回复" },
                ],
            };
            desktop.receive({
                type: "mcp-response",
                hostId,
                message: {
                    id: request.id,
                    result: {
                        data:
                            completedAt === 1100 || request.params.limit === 1
                                ? [turn]
                                : [turn, { ...turn, id: "reply-1100", completedAt: 1100 }],
                        nextCursor: null,
                    },
                },
            });
        },
    });
    await board.step("finished", 1100);
    const server = await startBoardServer({
        stateDir: directory,
        port: 0,
        request: (route, body) => board.service.request(route, body),
        activeAccount: () => "acceptance-account",
    });
    context.after(() => server.close());
    const { request } = await connectBoard(directory);
    const { id, threadId, accountScope, hostId } = board.card();
    const sort = (field, version, direction = "asc") =>
        request("/api/column-sort", { state: "review", field, direction, version });
    await sort("updated_at", 0);
    await sort("recent_reply_at", 1);
    assert.equal(board.card().recentReplyAt, undefined);
    await request("/api/reply-sort-scope", {
        client: "acceptance",
        accountScope,
        ids: JSON.stringify([id]),
    });
    await request("/api/refresh", {});
    assert.equal(board.card().recentReplyAt, 1100);
    completedAt = 1200;
    board.service.replyNotice(hostId, threadId);
    await request("/api/refresh", {});
    assert.equal(board.card().recentReplyAt, 1200);
    assert.equal(board.card().createdAt, 1000);
    await assert.rejects(
        request("/api/column-sort", {
            state: "todo",
            field: "recent_reply_at",
            direction: "asc",
            version: 0,
        }),
        /已退役/,
    );
    settings.recentReplySort = false;
    await board.step("restart");
    const gated = await request("/api/sessions");
    assert.equal(gated.recentReplySort, false);
    assert.equal(gated.columnSorts.review.field, "created_at");
    await sort("created_at", 2, "desc");
    settings.recentReplySort = true;
    await board.step("restart");
    const reopened = await request("/api/sessions");
    assert.deepEqual(reopened.columnSorts.review, {
        field: "recent_reply_at",
        direction: "desc",
        version: 3,
    });
});

test("MCP saves use the live state and input revisions across HTTP", async (context) => {
    const { board, client, mcpUpdate } = await liveBoard(context);
    const stale = board.edit("save-note", "stale");
    const saved = await client.request("/api/state", board.edit("save-note", "saved"));
    assert.equal(saved.ok, true);
    assert.equal(saved.session.version, stale.version + 1);
    assert.equal(saved.session.inputVersion, stale.inputVersion);
    assert.equal(saved.session.note, "saved");
    const before = board.persisted();
    assertRejected(await mcpUpdate(stale));
    assert.deepEqual(board.persisted(), before);
    const outdatedInput = board.edit("save-note", "would overwrite");
    board.controls.newInput = true;
    assertRejected(await mcpUpdate(outdatedInput));
    const after = board.card();
    assert.equal(after.version, outdatedInput.version);
    assert.deepEqual(board.persisted().taskJournal, before.taskJournal);
    assert.equal(after.inputVersion, outdatedInput.inputVersion + 1);
    assert.equal(after.note, "saved");
    assert.equal(after.state, "in_progress");
    assert.equal(after.manual, false);
    assert.equal(after.followUp, true);
    assert.equal(board.persisted().writes, before.writes);
    await assert.rejects(client.request("/api/state", outdatedInput), /卡片位置或输入已更新/);
    board.reopen();
    await board.service.refresh();
    assert.equal(board.card().note, "saved");
    assert.equal(board.card().followUp, true);
});

test("a historical column layout cannot re-enable direct lifecycle assignment or native moves", async (context) => {
    const { board, client, mcpUpdate } = await liveBoard(context, { mode: "legacy" });
    const { intent, ...edit } = board.edit("save-note", "overposted");
    const raw = { ...edit, state: "blocked" };
    const before = board.persisted();
    await assert.rejects(client.request("/api/state", raw), /参数无效|操作意图/);
    assert.equal((await mcpUpdate(raw)).isError, true);
    assert.equal((await mcpUpdate({ ...raw, intent })).isError, true);
    await assert.rejects(board.service.request("/api/state", raw), /操作意图/);
    await assert.rejects(
        client.request("/api/state", { ...edit, intent: "defer" }),
        /执行尚未结束/,
    );
    assert.deepEqual(board.persisted(), before);
    assert.equal(board.card().state, "in_progress");
    assert.deepEqual(board.service.snapshot().states, legacySectionNames);
});

test("migration candidates stay read-only across public edits and native section changes", async (context) => {
    const { board, client, mcpUpdate } = await liveBoard(context, {
        taskState: "migration",
        mode: "five",
    });
    const before = board.persisted();
    const snapshot = await client.request("/api/sessions");
    assert.equal(snapshot.migrationRequired, true);
    assert.deepEqual(snapshot.states, legacySectionNames);
    const [card] = snapshot.sessions;
    assert.equal(card.readOnly, true);
    assert.equal(card.canArchive, false);
    assert.equal(card.canDefer, false);
    const attempt = board.edit("save-note", "legacy");
    await assert.rejects(client.request("/api/state", attempt), /只读/);
    assert.equal((await mcpUpdate(attempt)).isError, true);
    const preview = await client.request("/api/task-migration/preview");
    assert.equal(preview.hosts[0].candidates[0].id, card.id);
    await board.nativeMove("blocked", 1005);
    assert.notEqual((await client.request("/api/task-migration/preview")).token, preview.token);
    await assert.rejects(
        client.request("/api/task-migration/apply", { confirm: preview.token }),
        /重新预览/,
    );
    assert.deepEqual(board.persisted(), before);
});

test("HTTP and MCP host-task edits cannot assign a lifecycle state or defer active execution", async (context) => {
    const { board, client, mcpUpdate } = await liveBoard(context, {
        taskState: "host",
        mode: "four",
    });
    const { id, version, inputVersion, sectionVersion } = board.card();
    const revision = { id, version, inputVersion, sectionVersion };
    assert.equal(board.card().state, "in_progress");
    const before = board.persisted();
    await assert.rejects(
        client.request("/api/state", { ...revision, state: "review" }),
        /参数无效/,
    );
    const overposted = await mcpUpdate({ ...revision, intent: "save-note", state: "blocked" });
    assert.equal(overposted.isError, true);
    assert.match(overposted.content[0].text, /参数无效/);
    const deferred = await mcpUpdate({ ...revision, intent: "defer" });
    assert.equal(deferred.isError, true);
    assert.match(deferred.content[0].text, /执行尚未结束/);
    assert.deepEqual(board.persisted(), before);
    const saved = await client.request("/api/state", {
        ...revision,
        intent: "save-note",
        note: "Keep",
    });
    assert.equal(saved.session.state, "in_progress");
    assert.equal(saved.session.note, "Keep");
});

test("deferral survives restart without moving the native session", async (context) => {
    const { board, client, mcpUpdate } = await liveBoard(context, {
        taskState: "host",
        mode: "four",
    });
    await board.step("finished", 1010);
    const before = board.persisted();
    const edit = board.edit("defer", "已有备注");
    assert.equal(board.card().canDefer, true);
    const deferred = await mcpUpdate(edit);
    assert.equal(deferred.structuredContent.session.state, "deferred");
    assert.equal(deferred.structuredContent.session.note, "已有备注");
    assertRejected(await mcpUpdate({ ...edit, deferReason: "过期理由" }));
    const filled = await client.request("/api/state", {
        ...board.edit("defer"),
        deferReason: " 等回复 ",
    });
    assert.equal(filled.session.deferReason, "等回复");
    board.reopen();
    await board.service.refresh();
    assert.equal(board.card().state, "deferred");
    assert.equal(board.card().deferReason, "等回复");
    assert.equal(board.card().note, "已有备注");
    const reason = () => board.edit("edit-defer-reason");
    const mixed = await mcpUpdate({ ...reason(), note: "误写", deferReason: "修改" });
    assert.equal(mixed.isError, true);
    const changed = await mcpUpdate({ ...reason(), deferReason: "  等上线  " });
    assert.equal(changed.structuredContent.session.deferReason, "等上线");
    const clear = { ...reason(), deferReason: "" };
    await client.request("/api/state", clear);
    const replay = await client.request("/api/state", clear);
    assert.equal(replay.session.deferReason, null);
    assert.equal(replay.session.state, "deferred");
    assert.equal(replay.session.note, "已有备注");
    assert.equal(board.persisted().writes, before.writes);
    assert.equal(
        board.controls.commands.some(({ kind }) => kind === "move"),
        false,
    );
});

test("new-input notices survive incomplete observations and clear only on manual confirmation", async (context) => {
    const { board, client } = await liveBoard(context);
    const { session } = await client.request("/api/state", board.edit("save-note", "keep my note"));
    const fresh = board.edit("save-note", "keep my note");
    board.controls.newInput = true;
    board.controls.laterTurn = true;
    await assert.rejects(client.request("/api/state", fresh), /卡片位置或输入已更新/);
    assert.equal(board.service.snapshot().recoveringSessions.length, 0);
    assert.equal(board.card().state, "review");
    assert.equal(board.card().followUp, true);
    await board.service.refresh();
    const pending = board.card();
    assert.equal(pending.inputVersion, session.inputVersion + 1);
    assert.equal(pending.followUp, true);
    board.controls.incomplete = true;
    await board.service.refresh();
    board.reopen();
    await board.service.refresh();
    assert.equal(board.card().inputVersion, pending.inputVersion);
    assert.equal(board.card().followUp, true);
    assert.equal(board.card().manual, false);
    assert.equal(board.card().state, "review");
    assert.equal(board.card().note, "keep my note");
    board.controls.incomplete = false;
    const { session: confirmed } = await client.request("/api/state", board.edit("save-note"));
    assert.equal(confirmed.inputVersion, pending.inputVersion);
    assert.equal(confirmed.followUp, false);
    assert.equal(confirmed.note, "keep my note");
    board.reopen();
    await board.service.refresh();
    assert.equal(board.card().followUp, false);
});

test("disabling title sync still saves notes and never renames", async (context) => {
    const { board, mcpUpdate } = await liveBoard(context);
    const saved = await mcpUpdate(board.edit("save-note", "keep my note"));
    assert.equal(saved.isError, undefined);
    assert.equal(saved.structuredContent.ok, true);
    assert.equal(Object.hasOwn(saved.structuredContent, "titleEnabled"), false);
    assert.equal(saved.structuredContent.session.state, "in_progress");
    assert.equal(saved.structuredContent.session.note, "keep my note");
    await board.nativeMove("blocked", 1010);
    const moved = await mcpUpdate(board.edit("save-note"));
    assert.equal(moved.structuredContent.session.state, "in_progress");
    assert.equal(moved.structuredContent.session.note, "keep my note");
    assert.equal(board.card().title, "验收会话");
    assert.equal(board.card().titleSyncPending, undefined);
    assert.equal(board.controls.nativeMethods.includes("thread/name/set"), false);
    assert.equal(board.controls.commands.filter(({ kind }) => kind === "move").length, 0);
});

test("a same-turn input correction preserves deferral until a confirmed successor takes over", async (context) => {
    const { board, client } = await liveBoard(context);
    await board.step("finished", 1010);
    const { session } = await client.request("/api/state", board.edit("defer", "keep my note"));
    const fresh = board.edit("save-note", "keep my note");
    board.controls.finished = true;
    board.controls.newInput = true;
    await assert.rejects(client.request("/api/state", fresh), /卡片位置或输入已更新/);
    const pending = board.card();
    assert.equal(pending.inputVersion, session.inputVersion + 1);
    assert.equal(pending.followUp, true);
    board.reopen();
    await board.service.refresh();
    assert.equal(board.card().inputVersion, pending.inputVersion);
    assert.equal(board.card().manual, true);
    assert.equal(board.card().state, "deferred");
    assert.equal(board.card().note, "keep my note");
    assert.equal(board.card().followUp, true);
    board.controls.laterTurn = true;
    await board.service.refresh();
    assert.equal(board.card().manual, false);
    assert.equal(board.card().state, "review");
    assert.equal(board.card().inputVersion, pending.inputVersion + 1);
});

test("disabling title sync still saves state and never renames", async (context) => {
    const { board, mcpUpdate, client } = await liveBoard(context, {
        taskState: "host",
        mode: "four",
        syncTitles: false,
    });
    await board.step("finished", 1010);
    const before = board.card();
    assert.equal(before.state, "review");
    const start = board.controls.nativeMethods.length;
    const result = await mcpUpdate(board.edit("defer", "保留备注"));
    assert.equal(result.isError, undefined);
    const { session } = result.structuredContent;
    assert.equal(session.state, "deferred");
    assert.equal(session.version, before.version + 1);
    board.reopen();
    await board.service.refresh();
    const { sessions } = await client.request("/api/sessions");
    const saved = sessions.find(({ id }) => id === before.id);
    assert.equal(saved?.state, "deferred");
    assert.equal(saved?.version, session.version);
    assert.equal(saved?.note, "保留备注");
    assert.equal(saved?.title, before.title);
    assert.equal(saved?.titleSyncPending, undefined);
    const forbidden =
        /^(?:turn\/(?:start|interrupt)|thread\/(?:archive|unarchive|resume|name\/set))$/;
    assert.deepEqual(
        board.controls.nativeMethods.slice(start).filter((method) => forbidden.test(method)),
        [],
    );
    assert.equal(
        board.controls.commands.some(({ kind }) => kind === "move"),
        false,
    );
});

test("manual confirmations append durable change records and rejected saves leave them alone", async (context) => {
    const { board, client, mcpUpdate } = await liveBoard(context);
    const baseline = changes(board);
    const stale = board.edit("save-note", "initial");
    const { session: first } = await client.request("/api/state", stale);
    await board.nativeMove("blocked", 1010);
    assert.equal(board.card().state, "in_progress");
    const { structuredContent: unchanged } = await mcpUpdate(board.edit("save-note"));
    assert.equal(unchanged.session.note, "initial");
    assert.equal(unchanged.session.version, first.version);
    const { structuredContent: second } = await mcpUpdate(board.edit("save-note", "revised"));
    assert.equal(second.session.note, "revised");
    const { session: third } = await client.request(
        "/api/state",
        board.edit("save-note", "　\t\n"),
    );
    assert.equal(third.note, "");
    assert.deepEqual(changes(board), [
        ...baseline,
        { state: null, note: "initial", version: first.version },
        { state: null, note: "revised", version: second.session.version },
        { state: null, note: "", version: third.version },
    ]);
    const committed = changes(board);
    assertRejected(await mcpUpdate({ ...stale, note: "stale" }));
    const replay = await mcpUpdate(stale);
    assertCurrentSession(replay.structuredContent.session, third);
    await assert.rejects(
        client.request("/api/state", { ...board.edit("save-note", "failed"), state: "review" }),
        /参数无效/,
    );
    const afterFailure = changes(board);
    assert.deepEqual(afterFailure, committed);
    board.reopen();
    await board.service.refresh();
    assert.equal(board.card().state, "in_progress");
    assert.equal(board.card().note, "");
    assert.deepEqual(changes(board), committed);
});

test("passive phase changes leave legacy sections and stored notes intact", async (context) => {
    const { board, client } = await liveBoard(context);
    await client.request("/api/state", board.edit("save-note", "keep"));
    const committed = changes(board);
    await board.step("input", 1010);
    assert.equal(board.card().state, "blocked");
    assert.equal(board.card().note, "keep");
    assert.equal(board.card().version, 1);
    assert.deepEqual(changes(board), committed);
    await board.step("input", 1011);
    board.reopen();
    await board.service.refresh();
    assert.equal(board.card().state, "blocked");
    assert.deepEqual(changes(board), committed);
    assert.equal(board.persisted().writes, 0);
});

test("opening a session or connection settings closes the page only after native acceptance", async (context) => {
    const directory = isolated(context);
    const calls = [];
    let reject = true;
    const board = createBoardFixture(directory, Object.entries(legacySectionNames), {
        sidebar(command, forward) {
            if (!["open", "settings"].includes(command.kind)) return forward(command);
            calls.push(command.kind);
            if (reject) throw new Error("native rejected");
            return true;
        },
        closePage() {
            calls.push("close");
        },
    });
    await board.step("running", 1000);
    const server = await startBoardServer({
        stateDir: directory,
        port: 0,
        request: board.service.request,
    });
    context.after(() => server.close());
    const client = await connectBoard(directory);
    const before = board.persisted();
    const target = { id: board.card().id };
    await assert.rejects(client.request("/api/open", target), /native rejected/);
    await assert.rejects(client.request("/api/ssh-setup", {}), /native rejected/);
    assert.deepEqual(calls, ["open", "settings"]);
    reject = false;
    assert.deepEqual(await client.request("/api/open", target), { ok: true });
    assert.deepEqual(await client.request("/api/ssh-setup", {}), { ok: true, opened: true });
    assert.deepEqual(calls, ["open", "settings", "open", "close", "settings", "close"]);
    assert.deepEqual(board.persisted(), before);
});

test("snapshot and refresh expose only ordinary sessions through the authorized HTTP and MCP routes", async (context) => {
    const { board, directory, client } = await liveBoard(context);
    const { session } = await client.request(
        "/api/state",
        board.edit("save-note", "TODO in a user note"),
    );
    const snapshots = [
        await client.request("/api/sessions"),
        await client.request("/api/refresh", {}),
    ];
    const tools = await packageMcp(directory).call(
        ["board_snapshot", "board_refresh"].map((name) => ["tools/call", { name, arguments: {} }]),
    );
    for (const tool of tools) {
        assert.deepEqual(JSON.parse(tool.content[0].text), tool.structuredContent);
        snapshots.push(tool.structuredContent);
    }
    for (const result of snapshots) {
        assert.deepEqual(
            Object.keys(result).filter((name) =>
                /^(?:todo|taskSidebar$|legacyMode$|fourColumns$)/.test(name),
            ),
            [],
        );
        assert.deepEqual(result.states, legacySectionNames);
        assert.equal(result.sessions.length, 1);
        assertCurrentSession(result.sessions[0], session);
        assert.equal(Object.hasOwn(result.sessions[0], "priorityRevision"), false);
        assert.equal(Object.hasOwn(result.sessions[0], "priority"), false);
    }
    const before = board.persisted();
    await assert.rejects(
        board.service.request("/api/priority", { id: session.id, kind: "session" }),
        /尚未接入/,
    );
    for (const operation of ["open", "options", "run", "delete", "delete-status", "reconcile"])
        await assert.rejects(
            board.service.request(`/api/todo/${operation}`, {}),
            /退役|移除|不兼容|更新|停用|不再支持/,
        );
    assert.deepEqual(board.persisted(), before);
});

test("only loopback and same-origin token-authorized writes reach the board", async (context) => {
    const { url, board } = await liveBoard(context);
    const origin = new URL(url).origin;
    assert.equal(new URL(url).hostname, "127.0.0.1");
    const info = await fetch(`${origin}/api/info`).then((response) => response.json());
    assert.equal(typeof info.requestToken, "string");
    const previous = board.persisted();
    const post = (headers) =>
        fetch(`${origin}/api/state`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(board.edit("save-note", "requested")),
        });
    for (const headers of [
        { Origin: origin },
        { Origin: origin, "X-CSRF-Token": "different-token" },
        { Origin: "https://external.example", "X-CSRF-Token": info.requestToken },
    ]) {
        const response = await post(headers);
        assert.equal(response.status, 403);
        await response.text();
        assert.deepEqual(board.persisted(), previous);
    }
    const accepted = await post({ Origin: origin, "X-CSRF-Token": info.requestToken });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).session.note, "requested");
});

test("the client launcher passes the argument array without a shell", (context) => {
    const directory = isolated(context);
    const fs = require("node:fs");
    const childProcess = require("node:child_process");
    const installation = require("../dist/installer/install.js");
    const detection = require("../dist/installer/detect.js");
    const store = require("../dist/installer/release/store.js");
    const readRelease = store.activeRelease;
    context.mock.method(store, "activeRelease", () => readRelease(join(directory, "releases")));
    const paths = require("../dist/installer/paths.js");
    const startScript = join(directory, "start client");
    const resourcesDir = join(directory, "resources");
    const target = { path: directory };
    setEnvironment(context, "CODEX_CLI_PATH", undefined);
    setEnvironment(context, "CODEX_ENHANCER_BRIDGE_SOCKET", join(directory, "fixture.sock"));
    setEnvironment(context, "CODEX_ENHANCER_LOG_STDOUT", "0");
    const { PATCH_VERSION, SENTINEL } = require("../dist/installer/constants.js");
    const { createArchive } = require("../dist/installer/test-support/archive.js");
    const { sha256File } = require("../dist/installer/file-hash.js");
    const archive = join(directory, "app.asar");
    createArchive(archive, [{ path: "main.js", data: SENTINEL }]);
    const state = {
        status: "installed",
        target,
        app: { entry: "main.js" },
        patchVersion: PATCH_VERSION,
        files: { archive: { path: "app.asar", patchedSha256: sha256File(archive) } },
    };
    context.mock.method(installation, "readState", () => state);
    context.mock.method(detection, "locateApp", () => ({
        appDir: directory,
        startScript,
        binary: join(directory, "ChatGPT"),
        resourcesDir,
    }));
    fs.writeFileSync(startScript, "");
    context.mock.method(fs, "mkdirSync", () => undefined);
    const spawn = context.mock.method(childProcess, "spawn", () => ({ pid: 91, unref() {} }));
    const { launch } = require("../dist/installer/launch.js");
    const argumentsToPreserve = ["a path with spaces", "$literal", "single'quote"];
    const expected = state.files.archive.patchedSha256;
    state.files.archive.patchedSha256 = "0".repeat(64);
    assert.throws(() => launch(argumentsToPreserve), { issue: "check" });
    assert.equal(spawn.mock.calls.length, 0);
    state.files.archive.patchedSha256 = expected;
    assert.equal(launch(argumentsToPreserve), 91);
    assert.equal(spawn.mock.calls.length, 1);
    const [executable, args, options] = spawn.mock.calls[0].arguments;
    assert.equal(executable, startScript);
    assert.deepEqual(args, [`--user-data-dir=${paths.userData}`, ...argumentsToPreserve]);
    assert.equal(options.cwd, directory);
    assert.ok(options.shell === false || options.shell === undefined);
    if (process.platform === "linux") {
        assert.equal(options.env.CODEX_CLI_PATH, join(resourcesDir, "codex"));
    }
});

function setEnvironment(context, name, value) {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    context.after(() => {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
    });
}
