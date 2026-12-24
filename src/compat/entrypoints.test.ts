import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { getLocale, setLocale } from "../i18n/core.js";
import { hostUnavailableError, isHostUnavailableError } from "./board-availability.js";
import { connectBoard } from "./client.js";
import { createMcpHandler, resourceUri } from "./mcp.js";
import { assetsDirectory, type BoardRequest, loadOperations } from "./operations.js";
import { retiredRequest } from "./protocol.js";
import { startBoardServer } from "./server.js";
import { readReceipt, writeReceipt } from "./service/receipt.js";

const exec = promisify(execFile);
const version = "test";
const state = {
    id: "thread",
    intent: "save-note",
    note: "",
    version: 2,
    inputVersion: 3,
    sectionVersion: "live",
};
const projectCatalog = { loaded: true, items: [] };
const reviewBinding = { state: "review", label: "待审阅", sectionId: "test-native-section" };
const example = {
    states: { review: "待审阅" },
    health: { nativeVerified: true, sectionBindings: [reviewBinding] },
    projectCatalog,
    sessions: [{ id: "thread", title: "A session", canOpen: true }],
};
const byId = { id: "thread" };
const requestId = { projectId: "project", requestId: "request" };
const argumentsByAction: Record<string, object> = {
    Snapshot: {},
    Update: state,
    Sort: { state: "review", field: "updated_at", direction: "desc", version: 2 },
    ReplySortScope: { client: "board", accountScope: "test-account", ids: '["thread"]' },
    Archive: { ...byId, version: 2, inputVersion: 3, updatedAt: 10, attemptId: "attempt" },
    ArchiveBatches: {},
    ArchiveRead: byId,
    ArchiveRestore: byId,
    ArchiveBatchCheck: { id: "batch" },
    Open: byId,
    PreviewReply: byId,
    New: requestId,
    NewReset: { ...requestId, confirmed: true },
    ProjectAssign: { ...byId, projectId: "project", confirmed: true, revision: "confirmed-card" },
    ProjectCatalog: {},
    ProjectRemovePreview: { projectId: "project", revision: "reviewed" },
    ProjectSubmit: {
        action: "remove",
        operationId: "operation",
        projectId: "project",
        revision: "reviewed",
        token: "consent",
    },
    Connect: { hostId: "remote-ssh-discovered:test" },
    SshSetup: {},
    Refresh: {},
    PluginUpdateStatus: {},
    PluginUpdateStart: {},
};

function isolated(test: TestContext) {
    const directory = mkdtempSync(join(realpathSync(tmpdir()), "enhancer-compat-"));
    test.after(() => rmSync(directory, { force: true, recursive: true }));
    return directory;
}

async function fixture(test: TestContext, request: BoardRequest) {
    const directory = isolated(test);
    let account = "test-account";
    const server = await startBoardServer({
        stateDir: directory,
        port: 0,
        request,
        activeAccount: () => account,
    });
    test.after(() => server.close());
    return {
        directory,
        ...server,
        switchAccount: (value: string) => {
            account = value;
        },
    };
}

function hostRequest(url: string, host: string): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
        const request = httpRequest(url, { headers: { Host: host } }, (response) => {
            response.resume();
            resolve(response.statusCode);
        });
        request.on("error", reject);
        request.end();
    });
}

function post(url: string, path: string, payload: object, headers?: Record<string, string>) {
    return fetch(new URL(path, url), {
        method: "POST",
        body: JSON.stringify(payload),
        headers: { "Content-Type": "application/json", ...headers },
    });
}

test("HTTP and PWA use loopback, active origin and validated shared operations", async (test) => {
    const received: unknown[][] = [];
    const { url, directory } = await fixture(test, async (path, body) => {
        received.push([path, body]);
        return { path, body };
    });
    assert.equal(await hostRequest(url, "example.test"), 403);
    for (const path of ["/", "/board.js", "/sw.js", "/manifest.webmanifest", "/assets/board.svg"]) {
        const response = await fetch(new URL(path, url));
        assert.equal(response.status, 200, path);
        assert.equal(response.headers.get("Cache-Control"), "no-store");
        assert.ok((await response.text()).length > 100);
    }
    const english = "Organize local and remote Codex sessions with Enhancer";
    for (const [tag, lang, description] of [
        ["zh-CN", "zh-CN", "通过 Enhancer 整理本机与远程 Codex 会话"],
        ["en-US", "en-US", english],
        ["bad", "en-US", english],
    ] as const) {
        const response = await fetch(new URL(`/manifest.webmanifest?lang=${tag}`, url));
        const manifest = await response.json();
        assert.equal(manifest.lang, lang);
        assert.equal(manifest.description, description);
        assert.equal(manifest.name, "Codex Enhancer");
        assert.equal(manifest.short_name, "Enhancer");
        assert.equal(manifest.id, "/");
        assert.equal(manifest.start_url, "/");
        assert.equal(response.headers.get("Cache-Control"), "no-store");
    }
    const info = (await (await fetch(new URL("/api/info", url))).json()) as {
        requestToken: string;
    };
    assert.equal(statSync(join(directory, "board-service.json")).mode & 0o777, 0o600);
    assert.equal((await post(url, "api/state", state)).status, 403);
    const headers = { "X-CSRF-Token": info.requestToken, origin: new URL(url).origin };
    assert.equal(
        (await post(url, "api/state", state, { ...headers, origin: "https://example.test" }))
            .status,
        403,
    );
    assert.equal(
        (await post(url, "api/state", { ...state, hostId: "wrong" }, headers)).status,
        400,
    );
    assert.equal((await post(url, "api/state", state, headers)).status, 200);
    assert.equal((await post(url, "api/service/stop", {}, headers)).status, 404);
    assert.deepEqual(received, [["/api/state", state]]);
});

test("migration routes require CLI authorization, the registered method and a write confirmation", async (test) => {
    const received: unknown[][] = [];
    const { directory, url } = await fixture(test, async (path, body) => {
        received.push([path, body]);
        return {};
    });
    const receipt = readReceipt(directory);
    assert.ok(receipt);
    const headers = { Authorization: `Bearer ${receipt.clientToken}` };
    const preview = "/api/task-migration/preview";
    const rollback = "/api/archive-migration/rollback";
    const { requestToken } = (await (await fetch(new URL("/api/info", url))).json()) as {
        requestToken: string;
    };
    const browser = { "X-CSRF-Token": requestToken };
    assert.equal((await fetch(new URL(preview, url))).status, 404);
    assert.equal((await post(url, rollback, { confirm: "checked" }, browser)).status, 404);
    assert.equal((await post(url, preview, {}, headers)).status, 404);
    assert.equal((await fetch(new URL(rollback, url), { headers })).status, 404);
    assert.equal((await post(url, rollback, { confirm: false }, headers)).status, 400);
    assert.equal(
        (await post(url, "/api/task-migration/rollback", { confirm: "checked" }, headers)).status,
        404,
    );
    assert.equal((await fetch(new URL(preview, url), { headers })).status, 200);
    assert.equal(
        (await post(url, rollback, { confirm: "checked", extra: true }, headers)).status,
        200,
    );
    assert.deepEqual(received, [
        [preview, undefined],
        [rollback, { confirm: "checked" }],
    ]);
});

test("offline account-specific snapshots never reissue writes or previews", async (test) => {
    let online = true;
    let updates = 0;
    const liveSideChat = {
        coverage: "confirmed",
        items: [{ threadId: "side", title: "侧边会话", state: "running" }],
    };
    const previous = {
        ...example,
        states: example.states,
        health: {
            ...example.health,
            sideChatCoverage: "confirmed",
            remoteConnections: [
                { hostId: "ssh", sideChatCoverage: "pending", sideChatError: "fixture" },
            ],
        },
        sessions: example.sessions.map((card) => ({
            ...card,
            state: "review",
            sectionVersion: "current-position",
            projectAssignmentRevision: "live-confirmation",
            sideChatActivity: liveSideChat,
        })),
        archivedSessions: [
            { id: "archived", canOpen: true, canRestore: true, sideChatActivity: liveSideChat },
        ],
        recoveringSessions: [{ id: "restoring", title: "Online recovery" }],
    };
    const { url, directory, switchAccount } = await fixture(test, async (path) => {
        if (!online) throw hostUnavailableError();
        if (path === "/api/state") updates++;
        return previous;
    });
    assert.deepEqual(await (await fetch(new URL("/api/sessions", url))).json(), previous);
    const legacyCache = join(directory, "board-offline.json");
    const legacy = JSON.stringify({
        accountKey: "test-account",
        cachedAt: Date.now(),
        data: {
            ...previous,
            states: { ...example.states, to_archive: "待归档" },
            sessions: previous.sessions.map((row) => ({ ...row, state: "to_archive" })),
            todos: [{ preview: "old draft" }],
        },
    });
    writeFileSync(legacyCache, legacy, { mode: 0o600 });
    const client = await connectBoard(directory);
    online = false;
    const offline = {
        offline: true,
        states: {},
        health: { connected: false, error: "请打开装有 Enhancer 的 Codex 窗口" },
        projectCatalog: { loaded: false, items: [] },
        sessions: [],
        archivedSessions: [],
        recoveringSessions: [],
    };
    assert.deepEqual(await (await fetch(new URL("/api/sessions", url))).json(), offline);
    const rpc = mcp(client.request);
    const snapshotTool = loadOperations(assetsDirectory).find(
        ({ action }) => action === "Snapshot",
    );
    assert(snapshotTool);
    assert.deepEqual(await rpc("tools/call", { name: snapshotTool.tool }), {
        structuredContent: offline,
        content: [{ type: "text", text: JSON.stringify(offline) }],
    });
    const info = (await (await fetch(new URL("/api/info", url))).json()) as {
        requestToken: string;
    };
    const headers = { "X-CSRF-Token": info.requestToken };
    assert.equal((await post(url, "api/state", state, headers)).status, 503);
    assert.equal((await post(url, "api/preview-reply", { id: "thread" }, headers)).status, 503);
    assert.equal(updates, 0);
    switchAccount("new-account");
    assert.deepEqual(await (await fetch(new URL("/api/sessions", url))).json(), offline);
    assert.equal(readFileSync(legacyCache, "utf8"), legacy);
});

test("a pending offline response cannot fall back to the previous account's snapshot", async (test) => {
    let online = true;
    let requested!: () => void;
    let disconnected!: () => void;
    const entered = new Promise<void>((resolve) => {
        requested = resolve;
    });
    const released = new Promise<void>((resolve) => {
        disconnected = resolve;
    });
    const { url, switchAccount } = await fixture(test, async () => {
        if (online) return example;
        requested();
        await released;
        throw hostUnavailableError();
    });
    const snapshot = new URL("/api/sessions", url);
    assert.deepEqual(await (await fetch(snapshot)).json(), example);
    online = false;
    const pending = fetch(snapshot);
    await entered;
    switchAccount("new-account");
    disconnected();
    const response = await pending;
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "Codex 账号已变更，请重新读取看板" });
});

function mcp(request: BoardRequest) {
    const rpc = createMcpHandler({ request, version });
    return async (method: string, params?: object) => {
        const response = await rpc(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
        assert.ok(response && "result" in response);
        return response.result;
    };
}

function expectedToolResult(action: string, response: object) {
    if (action === "PreviewReply") return { content: [], _meta: { previewReply: response } };
    if (action === "ArchiveRead") return { content: [], _meta: { archivedConversation: response } };
    return {
        structuredContent: response,
        content: [{ type: "text", text: JSON.stringify(response) }],
    };
}

test("MCP keeps empty private results in app metadata", async () => {
    for (const value of [null, false, 0, "", undefined]) {
        const answer = mcp(async () => value);
        for (const [name, field] of [
            ["board_preview_reply", "previewReply"],
            ["board_archive_read", "archivedConversation"],
        ] as const) {
            assert.deepEqual(await answer("tools/call", { name, arguments: byId }), {
                content: [],
                _meta: { [field]: value },
            });
        }
    }
});

test("MCP reports only offline health while the board service is stopped and reads its replacement", async (test) => {
    const { directory, close } = await fixture(test, async () => example);
    const answer = mcp(async (path, body) => (await connectBoard(directory)).request(path, body));
    const operation = loadOperations().find(({ action }) => action === "Snapshot");
    assert(operation);
    const snapshot = () => answer("tools/call", { name: operation.tool });
    assert.deepEqual(await snapshot(), expectedToolResult("Snapshot", example));
    await close();
    assert.deepEqual(
        await snapshot(),
        expectedToolResult("Snapshot", {
            offline: true,
            states: {},
            health: { connected: false, error: "请打开装有 Enhancer 的 Codex 窗口" },
            projectCatalog: { loaded: false, items: [] },
            sessions: [],
            archivedSessions: [],
            recoveringSessions: [],
        }),
    );
    for (const [name, args] of [
        ["board_preview_reply", byId],
        ["board_update", state],
    ] as const) {
        assert.deepEqual(await answer("tools/call", { name, arguments: args }), {
            isError: true,
            content: [{ type: "text", text: "请打开装有 Enhancer 的 Codex 窗口" }],
        });
    }
    const current = { ...example, sessions: [{ id: "current", title: "Current session" }] };
    const restarted = await startBoardServer({
        stateDir: directory,
        port: 0,
        request: async () => current,
    });
    test.after(() => restarted.close());
    assert.deepEqual(await snapshot(), expectedToolResult("Snapshot", current));
});

test("HTTP and MCP reject a packaged operation list that disagrees with the definition", async (context) => {
    const directory = mkdtempSync(join(tmpdir(), "enhancer-operation-registry-"));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const file = join(directory, "board-operations.json");
    const registry = JSON.parse(
        readFileSync(join(assetsDirectory, "board-operations.json"), "utf8"),
    );
    writeFileSync(file, JSON.stringify(registry));
    assert.deepEqual(loadOperations(directory), loadOperations());
    registry[0].path = "/api/changed-sessions";
    writeFileSync(file, JSON.stringify(registry));
    const request: BoardRequest = async () => assert.fail("operation must not reach the board");
    const error = /看板操作登记与运行时定义不一致/;
    await assert.rejects(
        startBoardServer({ request, stateDir: directory, assetsDir: directory }),
        error,
    );
    assert.throws(() => createMcpHandler({ request, version, assetsDir: directory }), error);
});

test("HTTP routes and MCP tools forward the same arguments and return the same result", async (test) => {
    const received: unknown[][] = [];
    const { directory, url } = await fixture(test, async (path, body) => {
        received.push([path, body]);
        return { path, body: body ?? null };
    });
    const operations = loadOperations();
    const answer = mcp((await connectBoard(directory)).request);
    const toolList = (await answer("tools/list")) as {
        tools: {
            name: string;
            _meta: { ui: { visibility: string[] } };
        }[];
    };
    assert.deepEqual(
        toolList.tools.map(({ name }) => name),
        ["board_view", ...operations.map((operation) => operation.tool)],
    );
    assert.deepEqual(
        Object.keys(argumentsByAction).sort(),
        operations.map(({ action }) => action).sort(),
    );
    const info = (await (await fetch(new URL("/api/info", url))).json()) as {
        requestToken: string;
    };
    const headers = { "X-CSRF-Token": info.requestToken, origin: new URL(url).origin };
    for (const [index, { action, method, path, tool }] of operations.entries()) {
        const payload = argumentsByAction[action];
        assert.ok(payload, action);
        const body = method === "POST" ? payload : undefined;
        const expected = { path, body: body ?? null };
        const http = body ? await post(url, path, body, headers) : await fetch(new URL(path, url));
        assert.equal(http.status, action === "Refresh" ? 202 : 200, action);
        assert.deepEqual(await http.json(), expected, action);
        assert.deepEqual(toolList.tools[index + 1]?._meta.ui.visibility, ["app"], action);
        const result = await answer("tools/call", { name: tool, arguments: payload });
        assert.deepEqual(result, expectedToolResult(action, expected), action);
        assert.deepEqual(received.splice(0), [
            [path, body],
            [path, body],
        ]);
    }
});

test("CLI mcp negotiates stdio, reads its packaged app and reports rejected saves", async (test) => {
    const { directory } = await fixture(test, async (path) => {
        if (path === "/api/state") throw new Error("状态版本过期");
        return example;
    });
    const binary = join(assetsDirectory, "..", "bin", "codex-session-board.js");
    const requests = [
        { method: "initialize", params: { protocolVersion: "2025-11-25" } },
        { method: "resources/read", params: { uri: resourceUri } },
        { method: "tools/call", params: { name: "board_update", arguments: state } },
    ];
    const output = await new Promise<string>((resolve, reject) => {
        const processHandle = execFile(
            process.execPath,
            [binary, "--state-dir", directory, "mcp"],
            { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 },
            (error, stdout) => (error ? reject(error) : resolve(stdout)),
        );
        processHandle.stdin?.end(
            requests
                .map((request, index) => JSON.stringify({ jsonrpc: "2.0", id: index, ...request }))
                .join("\n"),
        );
    });
    const responses = output
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    assert.deepEqual(
        responses.map((response) => response.id),
        [0, 1, 2],
    );
    assert.equal(responses[0].result.protocolVersion, "2025-11-25");
    const resource = responses[1].result.contents[0];
    assert.match(resource.text, /<script>/);
    assert.doesNotMatch(resource.text, /<(?:iframe|script)\b[^>]*\bsrc=/i);
    assert.equal(resource.mimeType, "text/html;profile=mcp-app");
    assert.deepEqual(responses[2].result, {
        isError: true,
        content: [{ type: "text", text: "状态版本过期" }],
    });
});

test("CLI reuses the authorized instance and stop only closes its compatibility service", async (test) => {
    let value: object = example;
    const { directory, url } = await fixture(test, async () => value);
    const binary = join(assetsDirectory, "..", "bin", "codex-session-board.js");
    const run = (action: string, language = "auto") =>
        exec(process.execPath, [binary, "--state-dir", directory, action], {
            env: { ...process.env, CODEX_ENHANCER_LANGUAGE: language },
        });
    assert.deepEqual(JSON.parse((await run("serve")).stdout), {
        url,
        running: true,
        started: false,
        config: null,
    });
    const before = readReceipt(directory);
    for (const locale of ["en-US", "zh-CN"]) {
        assert.deepEqual(JSON.parse((await run("scan", locale)).stdout), example);
        const checked = JSON.parse((await run("check-sections", locale)).stdout);
        assert.equal(checked.nativeCatalogVerified, true);
        assert.deepEqual(checked.bindings, [reviewBinding]);
        assert.deepEqual(readReceipt(directory), before);
    }
    value = {
        ...example,
        states: { ...example.states, deferred: "待处理" },
        health: { ...example.health, deferredSectionError: "待处理分区待创建" },
    };
    const upgrade = JSON.parse((await run("check-sections")).stdout);
    assert.deepEqual(upgrade.bindings, [reviewBinding]);
    assert.equal(upgrade.deferredSectionError, "待处理分区待创建");
    for (const binding of [
        [],
        [{ ...reviewBinding, state: "blocked" }],
        [{ ...reviewBinding, label: "Unrelated section" }],
        [{ ...reviewBinding, sectionId: "" }],
    ]) {
        value = { ...example, health: { nativeVerified: true, sectionBindings: binding } };
        await assert.rejects(run("check-sections"), { code: 1, stdout: "" });
        assert.deepEqual(readReceipt(directory), before);
    }
    const running = readReceipt(directory);
    assert.ok(running);
    const wrongInstance = await post(
        url,
        "api/service/stop",
        { instance: "retired" },
        { Authorization: `Bearer ${running.clientToken}` },
    );
    assert.equal(wrongInstance.status, 409);
    const wrongProcess = await post(
        url,
        "api/service/stop",
        { instance: running.instance, pid: running.pid + 1 },
        { Authorization: `Bearer ${running.clientToken}` },
    );
    assert.equal(wrongProcess.status, 409);
    assert.equal(JSON.parse((await run("stop")).stdout).stopped, true);
    assert.equal(readReceipt(directory), null);
    await assert.rejects(run("scan"), { code: 1, stdout: "" });
});

test("CLI stop waits for the verified service to drain before reporting success", async (test) => {
    let finish!: () => void;
    const active = new Promise<void>((resolve) => {
        finish = resolve;
    });
    let markReceived!: () => void;
    const received = new Promise<void>((resolve) => {
        markReceived = resolve;
    });
    const { directory, url } = await fixture(test, async () => {
        markReceived();
        await active;
        return example;
    });
    const client = await connectBoard(directory);
    const snapshot = client.request("/api/sessions");
    await received;
    const receipt = readReceipt(directory);
    assert.ok(receipt);
    const binary = join(assetsDirectory, "..", "bin", "codex-session-board.js");
    const stopping = exec(process.execPath, [binary, "--state-dir", directory, "stop"]);
    const stopResult = stopping.then(
        () => "stopped",
        () => "failed",
    );
    try {
        let accepting = true;
        for (let attempt = 0; attempt < 50 && accepting; attempt += 1) {
            accepting = await fetch(`${url}api/info`).then(
                async (response) => {
                    await response.text();
                    return true;
                },
                () => false,
            );
            if (accepting) await delay(20);
        }
        assert.equal(accepting, false, "the listener has stopped accepting connections");
        assert.equal(readReceipt(directory)?.instance, receipt.instance);
        assert.equal(await Promise.race([stopResult, delay(80, "draining")]), "draining");
    } finally {
        finish();
    }
    assert.deepEqual(await snapshot, example);
    assert.deepEqual(JSON.parse((await stopping).stdout), {
        running: false,
        stopped: true,
        instance: receipt.instance,
    });
    assert.equal(readReceipt(directory), null);
});

test("an unreachable live host keeps its state directory and cannot be replaced", async (test) => {
    const { directory, close } = await fixture(test, async () => example);
    const receipt = readReceipt(directory);
    assert.ok(receipt);
    await close();
    const occupied = await fixture(test, async () => example);
    const { processStart, ...legacyReceipt } = receipt;
    assert.ok(processStart);
    for (const live of [receipt, legacyReceipt]) {
        writeReceipt(directory, live);
        await assert.rejects(connectBoard(directory), isHostUnavailableError);
        await assert.rejects(
            startBoardServer({
                stateDir: directory,
                port: Number(new URL(occupied.url).port),
                request: async () => example,
            }),
            /已有看板服务实例/,
        );
        assert.deepEqual(readReceipt(directory), live);
        rmSync(join(directory, "board-service.json"));
    }
});

test("a reused process ID does not hold a stale board receipt", async (test) => {
    const { directory, close } = await fixture(test, async () => example);
    const receipt = readReceipt(directory);
    assert.ok(receipt?.processStart);
    await close();
    const target = join(directory, "board-service.json");
    const previousStart = receipt.processStart.replace(/\d+$/, "0");
    for (const stale of [
        { ...receipt, processStart: previousStart },
        { ...receipt, processStart: undefined },
    ]) {
        writeFileSync(target, JSON.stringify(stale), { mode: 0o600 });
        utimesSync(target, new Date(0), new Date(0));
        await assert.rejects(connectBoard(directory), isHostUnavailableError);
        const replacement = await startBoardServer({
            stateDir: directory,
            port: 0,
            request: async () => example,
        });
        try {
            assert.notEqual(readReceipt(directory)?.instance, receipt.instance);
            assert.deepEqual(
                await (await connectBoard(directory)).request("/api/sessions"),
                example,
            );
        } finally {
            await replacement.close();
        }
    }
});

test("a client bound to a stopped instance cannot close its replacement", async (test) => {
    const { directory, url, close } = await fixture(test, async () => example);
    const original = await connectBoard(directory);
    await close();
    const port = Number(new URL(url).port);
    writeFileSync(join(directory, "config.json"), JSON.stringify({ port }));
    const replacement = await startBoardServer({
        stateDir: directory,
        request: async () => example,
    });
    test.after(() => replacement.close());
    const current = await connectBoard(directory);
    const receipt = readReceipt(directory);
    await assert.rejects(original.stop(), /看板服务实例已变更/);
    assert.deepEqual(await current.request("/api/sessions"), example);
    assert.deepEqual(readReceipt(directory), receipt);
});

test("migrate-sections retains the source and refuses to overwrite an existing output", async (test) => {
    const directory = isolated(test);
    const source = join(directory, "old.json");
    const output = join(directory, "output.json");
    const input = JSON.stringify({
        native_sections: true,
        data_dir: "saved",
        status_sections: {
            completed: "old",
            review: "live",
            unknown: "unknown",
            todo: "old draft",
            to_archive: "historic",
        },
        taskState: "host",
        taskSidebar: true,
        mode: "legacy",
        legacyMode: true,
        fourColumns: true,
        recentResults: true,
        recentReplySort: true,
        projectManagement: true,
        todoSupported: true,
        todos: [{ preview: "retired" }],
        todoHandoffs: {},
    });
    writeFileSync(source, input);
    const binary = join(assetsDirectory, "..", "bin", "codex-session-board.js");
    const run = () =>
        exec(process.execPath, [
            binary,
            "--config",
            source,
            "migrate-sections",
            "--output",
            output,
        ]);
    assert.deepEqual(JSON.parse((await run()).stdout).removedStates, [
        "completed",
        "unknown",
        "todo",
        "to_archive",
    ]);
    assert.equal(readFileSync(source, "utf8"), input);
    const exported = JSON.parse(readFileSync(output, "utf8"));
    assert.deepEqual(exported, {
        status_sections: { review: "live" },
        native_sections: true,
        data_dir: join(directory, "saved"),
        taskState: "migration",
        mode: "four",
        recentResults: true,
        recentReplySort: true,
        projectManagement: true,
    });
    await assert.rejects(run(), /EEXIST/);
});

test("CLI finds the receipt in the actual Enhancer state layout", async (test) => {
    const directory = isolated(test);
    const service = await startBoardServer({
        stateDir: join(directory, "session-board"),
        port: 0,
        request: async () => example,
    });
    test.after(() => service.close());
    const binary = join(assetsDirectory, "..", "bin", "codex-session-board.js");
    const result = await exec(process.execPath, [binary, "--state-dir", directory, "scan"]);
    assert.deepEqual(JSON.parse(result.stdout), example);
});

test("CLI migrate imports a live SQLite WAL and refuses an existing destination", async (test) => {
    const directory = isolated(test);
    const source = join(directory, "old");
    const config = join(directory, "old.json");
    const output = join(directory, "new");
    mkdirSync(source);
    writeFileSync(config, JSON.stringify({ data_dir: source }));
    const database = new DatabaseSync(join(source, "status.sqlite3"));
    test.after(() => database.close());
    database.exec(
        "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE fixture (note TEXT)",
    );
    database.prepare("INSERT INTO fixture VALUES (?)").run("saved");
    const binary = join(assetsDirectory, "..", "bin", "codex-session-board.js");
    const run = () =>
        exec(process.execPath, [
            binary,
            "--state-dir",
            directory,
            "migrate",
            "--source-config",
            config,
            "--output",
            output,
        ]);
    const migrated = JSON.parse((await run()).stdout);
    assert.equal(migrated.receipt.mainDatabase, true);
    assert.equal(migrated.directory, join(output, "snapshot"));
    const snapshot = join(migrated.directory, "status.sqlite3");
    const copy = new DatabaseSync(snapshot, { readOnly: true });
    test.after(() => copy.close());
    const { note: copiedNote } = copy.prepare("SELECT note FROM fixture").get() ?? {};
    assert.equal(copiedNote, "saved");
    const bytes = readFileSync(snapshot);
    await assert.rejects(run(), { code: 1, stdout: "" });
    assert.deepEqual(readFileSync(snapshot), bytes);
    const { note: originalNote } = database.prepare("SELECT note FROM fixture").get() ?? {};
    assert.equal(originalNote, "saved");
});

test("shared operation schemas describe actual navigation and only supported Codex intents", async (test) => {
    const calls: unknown[][] = [];
    const { directory } = await fixture(test, async (path, body) => {
        calls.push([path, body]);
        return { ok: true, opened: true };
    });
    const client = await connectBoard(directory);
    const answer = mcp(client.request);
    const { tools } = (await answer("tools/list")) as {
        tools: {
            name: string;
            title: string;
            annotations: { readOnlyHint: boolean };
            inputSchema: object;
        }[];
    };
    const find = (name: string) => tools.find((tool) => tool.name === name);
    assert.equal(find("board_open")?.annotations.readOnlyHint, false);
    assert.equal(find("board_connect")?.annotations.readOnlyHint, false);
    assert.equal(find("board_ssh_setup")?.annotations.readOnlyHint, false);
    assert.doesNotMatch(
        JSON.stringify(find("board_update")?.inputSchema),
        /cloudState|set-cloud-state/,
    );
    const call = (name: string, args: object) => answer("tools/call", { name, arguments: args });
    for (const action of ["status", "preview", "apply", "decline", "restore", "recheck"]) {
        await assert.rejects(client.request("/api/ssh-setup", { action }), /设置/);
        assert.equal(
            ((await call("board_ssh_setup", { action })) as { isError?: boolean }).isError,
            true,
        );
    }
    const cloud = { ...state, intent: "set-cloud-state", cloudState: "review" };
    await assert.rejects(client.request("/api/state", cloud), /参数无效/);
    assert.equal(((await call("board_update", cloud)) as { isError?: boolean }).isError, true);
    assert.deepEqual(calls, []);
    const opened = await call("board_ssh_setup", {});
    assert.deepEqual(opened, expectedToolResult("SshSetup", { ok: true, opened: true }));
    assert.deepEqual(calls, [["/api/ssh-setup", {}]]);
});

test("retired private routes and sort requests never reach an authorized board", async (test) => {
    let forwarded = 0;
    const { directory, url } = await fixture(test, async () => {
        forwarded++;
        return example;
    });
    const client = await connectBoard(directory);
    const answer = mcp(client.request);
    const { requestToken } = (await (await fetch(new URL("/api/info", url))).json()) as {
        requestToken: string;
    };
    const headers = { "X-CSRF-Token": requestToken };
    const retired = { id: "old", kind: "todo", recordKey: "todo.old" };
    const call = async (name: string, payload: object) => {
        const result = (await answer("tools/call", { name, arguments: payload })) as {
            isError?: boolean;
            content: { text: string }[];
        };
        assert.equal(result.isError, true);
        if (name === "board_priority") assert.equal(result.content[0]?.text, "Unknown board tool.");
        else assert.equal(result.content[0]?.text, retiredRequest);
    };
    for (const name of ["open", "options", "run", "delete", "delete-status", "reconcile"]) {
        const path = `/api/todo/${name}`;
        assert.equal((await post(url, path, retired)).status, 403);
        assert.equal((await post(url, path, retired, headers)).status, 410);
        await assert.rejects(client.request(path, retired), /已退役/);
        await call(`board_todo_${name.replaceAll("-", "_")}`, retired);
    }
    assert.equal((await post(url, "/api/priority", retired, headers)).status, 404);
    await call("board_priority", retired);
    const sort = { state: "todo", field: "updated_at", direction: "asc", version: 0 };
    await assert.rejects(client.request("/api/column-sort", sort), /已退役/);
    await call("board_sort", sort);
    assert.equal(forwarded, 0);
});

test("incompatible replies expose no draft text to HTTP, MCP metadata, MCP text or CLI scan", async (test) => {
    const legacy = { todos: [{ preview: "private-retired-draft" }], todoSupported: false };
    let extra: object = legacy;
    const { directory } = await fixture(test, async () => ({ ...example, ...extra }));
    const client = await connectBoard(directory);
    const direct = mcp(async () => ({ ...example, ...extra }));
    const binary = join(assetsDirectory, "..", "bin", "codex-session-board.js");
    for (const [locale, expected] of [
        ["zh-CN", "看板版本不兼容，请更新并重新打开增强窗口"],
        ["en-US", "Incompatible board version. Update and reopen the Enhancer window."],
    ] as const) {
        await assert.rejects(
            exec(process.execPath, [binary, "--state-dir", directory, "scan"], {
                env: { ...process.env, CODEX_ENHANCER_LANGUAGE: locale },
            }),
            { code: 1, stdout: "", stderr: expected + "\n" },
        );
    }
    for (const invalid of [
        legacy,
        { todoHandoffs: {} },
        { columnSorts: { todo: {} } },
        { states: { completed: "已完成" } },
        { sessions: [{ priorityRevision: { recordKey: "todo.old" } }] },
        { archivedSessions: [{ priority: "high" }] },
    ]) {
        extra = invalid;
        await assert.rejects(client.request("/api/sessions"), /不兼容/);
        await assert.rejects(client.request("/api/refresh", {}), /不兼容/);
        for (const name of ["board_snapshot", "board_refresh"]) {
            const response = (await direct("tools/call", { name })) as { isError?: boolean };
            assert.equal(response.isError, true);
            assert.deepEqual(Object.keys(response).sort(), ["content", "isError"]);
            assert.doesNotMatch(JSON.stringify(response), /private-retired-draft/);
        }
    }
});

test("MCP tool, resource and instruction translations preserve every operation and permission", async (t) => {
    const original = getLocale();
    t.after(() => setLocale(original));
    let previous: unknown;
    for (const [locale, board, close, settings] of [
        ["en-US", "Session board", /close the board/, /open.*settings/i],
        ["zh-CN", "会话看板", /关闭看板/, /打开.*设置/],
    ] as const) {
        setLocale(locale);
        const answer = mcp(async () => assert.fail("no operation during discovery"));
        const { tools } = (await answer("tools/list")) as {
            tools: { name: string; title: string; description: string }[];
        };
        const { resources } = (await answer("resources/list")) as { resources: { name: string }[] };
        const { instructions } = (await answer("initialize")) as { instructions: string };
        assert.equal(resources[0]?.name, board);
        assert.equal(tools[0]?.title, board);
        assert.equal(tools[0]?.description, instructions);
        const titles = new Map(tools.map((tool) => [tool.name, tool.title]));
        assert.match(titles.get("board_open") ?? "", close);
        for (const name of ["board_connect", "board_ssh_setup"])
            assert.match(titles.get(name) ?? "", settings);
        for (const operation of loadOperations()) {
            const title = titles.get(operation.tool);
            assert.ok(title && title !== "—");
            if (locale === "en-US") assert.doesNotMatch(title, /\p{Script=Han}/u);
            else assert.equal(title, operation.title);
        }
        const schema = tools.map(({ title: _title, description: _description, ...rest }) => rest);
        if (previous) assert.deepEqual(schema, previous);
        previous = schema;
    }
});
