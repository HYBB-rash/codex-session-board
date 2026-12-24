import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build as bundle } from "esbuild";
import { build } from "vite";

import "./board-sticky-drag.mjs";
import { browserFixture } from "./board-browser.mjs";
import {
    cardHelpers,
    continuousReview,
    reviewHelpers,
    runningHelpers,
    runningIndicator,
    runningStack,
    stackHelpers,
    stateCards,
} from "./board-cards.mjs";
import {
    arrivalHelpers,
    hiddenSearch,
    menuPlacement,
    narrowBoard,
    placementHelpers,
    queueHelpers,
    quietArrival,
    reviewRollback,
    rollbackHelpers,
    stackPlacement,
} from "./board-continuity.mjs";
import {
    boardHelp,
    connectionChecks,
    emptyDestinations,
    guidanceHelpers,
    hostDetails,
    incomingMatch,
    lastSync,
    pluginFeedback,
    scopedConnection,
    summarySearch,
    transientProjects,
    unavailableBoard,
} from "./board-guidance.mjs";
import { projectNavigation, scopedNewSession, stableProjectTargets } from "./board-navigation.mjs";
import { polishSettings } from "./board-polish-settings.mjs";
import { stickyBoard, stickyEdits, stickyRecovery, stickyWork } from "./board-sticky.mjs";
import { suggestedTitles } from "./board-titles.mjs";

const asset = await readFile(new URL("../dist/board-assets/mcp.html", import.meta.url));
const projectTools = Object.fromEntries(
    JSON.parse(
        await readFile(new URL("../dist/board-assets/board-operations.json", import.meta.url)),
    )
        .filter(({ path }) => path.startsWith("/api/projects"))
        .map(({ path, tool }) => [path, tool]),
);

function initialCard() {
    const id = "00000000-0000-4000-8000-000000000001";
    return {
        id,
        threadId: id,
        hostId: "local",
        title: "验收会话",
        state: "review",
        automaticState: "review",
        lifecycleManaged: true,
        note: "验收前备注",
        version: 3,
        inputVersion: 2,
        sectionVersion: "original-placement",
        readOnly: false,
        canOpen: true,
        presence: "present",
    };
}

function projectManagementFixture() {
    const projectId = 'project:["ssh","fixture"]';
    const hosts = [
        { id: "local", label: "本机", canCreate: true },
        { id: "remote-ssh:fixture", label: "测试主机", canCreate: true },
        {
            id: "remote-control:fixture",
            label: "仅远控",
            canCreate: false,
            reason: "连接同一台主机的 SSH 后可管理项目。",
        },
    ];
    const project = {
        id: projectId,
        hostId: hosts[1].id,
        name: "SSH 项目",
        roots: ["/tmp/fixture"],
        revision: "observed-project",
        actions: ["rename", "changeDirectory", "link", "remove"],
        native: "unlinked",
    };
    let removed = false;
    let operationId;
    let created;
    const result = (structuredContent) => ({ content: [], structuredContent });
    return {
        [projectTools["/api/projects"]]: () =>
            result({
                hosts,
                enabled: true,
                items: [
                    ...(created ? [created] : []),
                    ...(removed
                        ? []
                        : [
                              operationId
                                  ? {
                                        ...project,
                                        actions: ["continue"],
                                        native: "pending",
                                        operationId,
                                    }
                                  : project,
                          ]),
                ],
            }),
        [projectTools["/api/projects/remove-preview"]]: ({ projectId: id, revision }) => {
            requireInBrowser(
                id === projectId && revision === project.revision,
                "wrong removal preview",
            );
            return result({ token: "reviewed", active: 2, archived: 1 });
        },
        [projectTools["/api/projects/submit"]]: async (input) => {
            await sleep(350);
            if (input.action === "rename") {
                if (input.name === "回滚项目")
                    return result({ state: "conflict", message: "故意拒绝改名" });
                project.name = input.name;
                return result({ state: "applied" });
            }
            if (input.action === "changeDirectory") {
                project.roots = [input.path];
                return result({ state: "applied" });
            }
            if (input.action === "link") {
                project.native = "linked";
                return result({ state: "applied" });
            }
            if (input.action === "create") {
                created = {
                    ...project,
                    id: "created",
                    hostId: input.hostId,
                    name: input.name,
                    roots: [input.path],
                };
                return result({ state: "applied", projectId: "created" });
            }
            if (input.action === "remove") {
                requireInBrowser(
                    input.projectId === projectId &&
                        input.revision === project.revision &&
                        input.token === "reviewed",
                    "removal request did not carry the reviewed project",
                );
                operationId = input.operationId;
                return result({ state: "pending" });
            }
            requireInBrowser(
                input.action === "continue" && input.operationId === operationId,
                "resume changed the original operation ID",
            );
            removed = true;
            return result({ state: "applied" });
        },
    };
}

function boardHost(frame, result, scope) {
    const canDefer = scope !== "missing-deferred";
    const remoteHost =
        scope === "remote-ssh" || scope === "remote-control"
            ? { hostId: `${scope}:fixture`, hostLabel: "测试 MacBook" }
            : undefined;
    let session = { ...initialCard(), canDefer, canArchive: true };
    if (scope === "side-chat")
        Object.assign(session, { projectId: "fixture", cwd: "/tmp/fixture", catalogCurrent: true });
    if (scope === "cloud-placement")
        session = {
            ...session,
            cloudManaged: true,
            cloudSource: "work",
            source: "cloud",
            canArchive: false,
        };
    if (scope === "remote-ssh")
        session = {
            ...session,
            state: "deferred",
            ...remoteHost,
            id: JSON.stringify([remoteHost.hostId, session.threadId]),
            remote: true,
        };
    let nextUpdate;
    let columnSorts;
    let nextSort;
    let nextArchive;
    let nextRestore;
    let refreshed = false;
    let replyTimes = [70, undefined];
    const older = {
        ...session,
        id: "00000000-0000-4000-8000-000000000002",
        threadId: "00000000-0000-4000-8000-000000000002",
        title: "较早更新",
        createdAt: 100,
        updatedAt: 100,
    };
    const calls = [];
    const sortCards = [{ ...session, createdAt: 200, updatedAt: 200 }, older];
    function recoveringSessions() {
        if (scope === "remote-control")
            return [
                {
                    ...remoteHost,
                    id: JSON.stringify([remoteHost.hostId, session.threadId]),
                    title: "远控会话",
                    lastState: null,
                    reason: "远程控制尚未核实宿主账本，仅可查看",
                },
            ];
        if (scope === "archive-recovery")
            return [
                {
                    id: older.id,
                    title: older.title,
                    hostId: "local",
                    hostLabel: "本机",
                    lastState: "review",
                    reason: "会话执行状态待核对",
                    archiveTarget: older,
                },
            ];
        if (scope === "session-recovery" && !refreshed)
            return [
                {
                    id: older.id,
                    title: older.title,
                    hostId: "local",
                    hostLabel: "本机",
                    lastState: "blocked",
                    confirmedAt: 200,
                    reason: "宿主任务记录暂不可读取",
                },
            ];
        return [];
    }
    const snapshot = () => ({
        states: {
            in_progress: "进行中",
            review: "待审阅",
            deferred: "待处理",
            blocked: "已阻塞",
        },
        sessions:
            scope === "reply-sorting"
                ? sortCards.map((card, index) => ({ ...card, recentReplyAt: replyTimes[index] }))
                : scope === "sorting" ||
                    scope === "open-creation-order" ||
                    (scope === "session-recovery" && refreshed)
                  ? sortCards
                  : [session],
        recoveringSessions: recoveringSessions(),
        columnSorts,
        ...(scope === "reply-sorting"
            ? { accountScope: "a".repeat(64), recentReplySort: true }
            : {}),
        archivedSessions: session.archived ? [session] : [],
        health: {
            connected: true,
            nativeVerified: true,
            ...(remoteHost && {
                remoteRegistry: [remoteHost],
                remoteHosts: [remoteHost],
                remoteConnections: [{ ...remoteHost, connected: true, scanComplete: true }],
            }),
        },
        projectCatalog: {
            loaded: true,
            items:
                scope === "side-chat"
                    ? [{ id: "fixture", label: "验收项目", hostId: "local", paths: [session.cwd] }]
                    : [],
        },
    });
    const background = {
        board_snapshot: snapshot,
        board_refresh: () => {
            refreshed = true;
            return snapshot();
        },
        board_plugin_update_status: () => ({ available: false }),
        board_archive_batches: () => ({ batches: [] }),
    };
    const previewReply = { turnId: "fixture-turn", html: "<p>完整回复</p>", inProgress: false };
    const operations = {
        ...(scope === "project-management" ? projectManagementFixture() : {}),
        board_reply_sort_scope: () => ({ content: [], structuredContent: { ok: true } }),
        async board_sort({ state, field, direction, version }) {
            const rejected = await nextSort;
            if (rejected === "unconfirmed")
                return { content: [], structuredContent: { ok: false } };
            if (rejected === "silent") return { isError: true, content: [] };
            if (rejected)
                return { isError: true, content: [{ type: "text", text: "排序保存失败" }] };
            const preference = { field, direction, version: version + 1 };
            columnSorts = { ...columnSorts, [state]: preference };
            return { content: [], structuredContent: { ok: true, state, preference } };
        },
        board_preview_reply: () => ({ content: [], _meta: { previewReply } }),
        board_open: ({ id }) => {
            if (id === older.id) older.updatedAt = (older.updatedAt ?? 0) + 500;
            return { content: [], structuredContent: { ok: true } };
        },
        async board_archive() {
            const response = await nextArchive;
            nextArchive = undefined;
            if (response === "rejected")
                return {
                    content: [],
                    structuredContent: { item: { status: "rejected", message: "归档已拒绝" } },
                };
            session = { ...session, archived: true, canRestore: true };
            return { content: [], structuredContent: { item: { status: "archived" } } };
        },
        board_archive_read: () => ({
            content: [],
            _meta: {
                archivedConversation: {
                    turns: [
                        {
                            id: "fixture-turn",
                            messages: [
                                {
                                    id: "answer",
                                    text: "归档历史中的完整回复",
                                    role: "agentMessage",
                                },
                            ],
                        },
                    ],
                },
            },
        }),
        async board_archive_restore() {
            const response = await nextRestore;
            nextRestore = undefined;
            if (response === "rejected")
                return {
                    content: [],
                    structuredContent: { restored: false, message: "恢复已拒绝" },
                };
            session = { ...session, archived: false };
            return { content: [], structuredContent: { restored: true } };
        },
        async board_update({ intent, note = session.note, deferReason, ...args }) {
            requireInBrowser(!Object.hasOwn(args, "state"), "request assigned lifecycle state");
            const state =
                intent === "set-cloud-state"
                    ? args.cloudState
                    : intent === "defer"
                      ? "deferred"
                      : intent === "resume-automatic"
                        ? session.automaticState
                        : session.state;
            const response = await nextUpdate;
            nextUpdate = undefined;
            if (response === "stale")
                return { content: [], structuredContent: { ok: true, session } };
            session = { ...session, state, note, deferReason, version: session.version + 1 };
            return {
                content: [],
                structuredContent: response === "lost" ? { ok: true } : { ok: true, session },
            };
        },
    };
    window.addEventListener(
        "message",
        messageHandler(frame, result, (name, args) => {
            if (Object.hasOwn(background, name))
                return { content: [], structuredContent: background[name]() };
            calls.push({ name, args });
            if (Object.hasOwn(operations, name)) return operations[name](args);
        }),
    );
    return {
        calls,
        current: () => session,
        refreshed: () => refreshed,
        setPreviewResult(result) {
            operations.board_preview_reply = () => result;
        },
        holdUpdate() {
            const { promise, resolve } = Promise.withResolvers();
            nextUpdate = promise;
            return resolve;
        },
        holdArchive() {
            const { promise, resolve } = Promise.withResolvers();
            nextArchive = promise;
            return resolve;
        },
        holdRestore() {
            const { promise, resolve } = Promise.withResolvers();
            nextRestore = promise;
            return resolve;
        },
        holdSort() {
            const { promise, resolve } = Promise.withResolvers();
            nextSort = promise;
            return resolve;
        },
        sideChat(activity) {
            session = { ...session, sideChatActivity: activity };
        },
        setReplyTimes(times, accessId) {
            if (accessId) sortCards[0].accessId = accessId;
            replyTimes = times;
        },
    };
}

function messageHandler(frame, result, runTool) {
    return async ({ data, source, origin }) => {
        if (source !== frame.contentWindow || origin !== location.origin || data?.jsonrpc !== "2.0")
            return;
        if (data.id === undefined) return;
        let response;
        if (data.method === "ui/initialize") {
            response = {
                protocolVersion: data.params.protocolVersion,
                hostInfo: { name: "acceptance", version: "1" },
                hostCapabilities: { serverTools: {} },
                hostContext: { theme: "light", locale: "zh-Hans" },
            };
        } else if (data.method === "tools/call") {
            const { name, arguments: args } = data.params;
            response = await runTool(name, args);
        }
        if (response) source.postMessage({ jsonrpc: "2.0", id: data.id, result: response }, origin);
        else {
            result.textContent = `unexpected RPC ${data.method} ${data.params?.name ?? ""}`;
            source.postMessage(
                {
                    jsonrpc: "2.0",
                    id: data.id,
                    error: { code: -32601, message: "unexpected request" },
                },
                origin,
            );
        }
    };
}

function requireInBrowser(condition, message) {
    if (!condition) throw new Error(message);
}

function sleep(duration) {
    return new Promise((done) => setTimeout(done, duration));
}

async function until(read, message, attempts = 90) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        const value = read();
        if (value) return value;
        await sleep(40);
    }
    throw new Error(message);
}

function chooseCardCommand(card, id) {
    const trigger = card.querySelector(".card-more");
    trigger.click();
    const command = card.querySelector(`:popover-open [data-command="${id}"]:enabled`);
    requireInBrowser(command, `missing menu command ${id}`);
    command.click();
    return trigger;
}

function pageControls(frame) {
    const child = frame.contentWindow;
    const transfer = new child.DataTransfer();
    const find = (selector) => frame.contentDocument?.querySelector(selector);
    const drag = (element, kind) =>
        element.dispatchEvent(
            new child.DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
    const pointerClick = (element) =>
        element.dispatchEvent(
            new child.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
        );
    const title = () => find('article.card button[data-action="preview"]');
    return { child, transfer, find, drag, pointerClick, title };
}

async function checkMcpLanguage({ child, title, find }, { calls }) {
    const field = find("#language-filter");
    const session = title();
    const label = () => find("#column-review h2").textContent;
    const notify = (params) =>
        child.postMessage(
            {
                jsonrpc: "2.0",
                method: "ui/notifications/host-context-changed",
                params,
            },
            location.origin,
        );
    requireInBrowser(label() === "待审阅", "MCP host locale ignored");
    const before = calls.length;
    session.focus();
    notify({ locale: "en-GB" });
    await until(() => find(".board-page").lang === "en-US", "MCP locale notification ignored");
    requireInBrowser(label() === "To review", "MCP review label missing");
    requireInBrowser(child.document.activeElement === session, "host locale moved focus");
    notify({ theme: "dark" });
    await until(
        () =>
            child.document.documentElement.style.colorScheme === "dark" ||
            child.document.documentElement.dataset.theme === "dark",
        "host partial update missed",
    );
    requireInBrowser(label() === "To review", "partial context discarded host locale");
    chooseOption(field, "en-US");
    await until(() => field.dataset.value === "en-US", "MCP manual preference missing");
    notify({ locale: "zh-CN", theme: "light" });
    await until(
        () =>
            child.document.documentElement.style.colorScheme === "light" ||
            child.document.documentElement.dataset.theme === "light",
        "second host update missed",
    );
    requireInBrowser(label() === "To review", "host replaced explicit preference");
    chooseOption(field, "auto");
    await until(
        () => find(".board-page").lang === "zh-CN",
        "MCP did not restore the latest host locale",
    );
    requireInBrowser(label() === "待审阅", "MCP review label did not change back");
    requireInBrowser(
        title() === session && calls.length === before && !find("#in-progress-visibility"),
        "host locale changed identity, capability or tool traffic",
    );
}

async function checkMcpPreview({ title, find }, { setPreviewResult }) {
    const reply = (html) => ({ turnId: "fixture-turn", html, inProgress: false });
    const privateReply = reply("私有回复");
    const structured = reply("结构化回复");
    const content = [{ type: "text", text: JSON.stringify(reply("文本回复")) }];
    const cases = [
        [
            { _meta: { previewReply: privateReply }, structuredContent: structured, content },
            "私有回复",
        ],
        [{ _meta: { previewReply: false }, structuredContent: structured, content }, "结构化回复"],
        [{ _meta: { archivedConversation: privateReply }, content }, "文本回复"],
        [{ isError: true, _meta: { previewReply: privateReply }, content }, undefined],
        [{ content: [] }, undefined],
    ];
    for (const [result, expected] of cases) {
        setPreviewResult(result);
        title().click();
        await until(
            () =>
                expected
                    ? find("#reply-text").textContent === expected
                    : find("#reply-status").classList.contains("error"),
            `unexpected MCP preview for ${JSON.stringify(result)}`,
        );
        find("#reply-close").click();
        await until(() => find("#reply-reader").hidden, "preview did not close");
    }
}

async function checkNavigation({ title, pointerClick, find, drag }, { calls, current }) {
    const stillClosed = () => calls.length === 0 && find("#reply-reader").hidden;
    pointerClick(title());
    await sleep(80);
    requireInBrowser(stillClosed(), "dragging called preview or navigation");
    drag(title(), "dragend");
    pointerClick(title());
    await sleep(65);
    requireInBrowser(stillClosed(), "post-drag click opened the card");
    await sleep(450);
    find('article.card button[data-action="edit-note"]').click();
    await until(() => find("#editor[open]"), "note control did not open its form");
    requireInBrowser(stillClosed(), "note action also opened preview");
    find("#cancel").click();
    await until(() => !find("#editor[open]"), "cancel did not close the form");
    pointerClick(title());
    await until(
        () => find("#reply-text")?.textContent === "完整回复",
        "title did not open reply preview",
    );
    requireInBrowser(
        calls.length === 1 && calls[0].name === "board_preview_reply",
        "preview also navigated",
    );
    requireInBrowser(calls[0].args.id === current().id, "preview used the wrong card");
    find("#reply-open").click();
    await until(() => calls.length === 2, "explicit open control did not navigate");
    requireInBrowser(
        calls[1].name === "board_open" && calls[1].args.id === current().id,
        "open targeted the wrong card",
    );
}

function assertSavedCard({ name, args }, original) {
    requireInBrowser(
        name === "board_update" &&
            args.id === original.id &&
            args.intent === "defer" &&
            !Object.hasOwn(args, "state") &&
            !Object.hasOwn(args, "note") &&
            !Object.hasOwn(args, "deferReason") &&
            args.version === original.version &&
            args.inputVersion === original.inputVersion &&
            args.sectionVersion === original.sectionVersion,
        "drop must send only the deferral and original revisions",
    );
}

async function checkCloudPlacement({ find, drag, title }, { calls, current }) {
    for (const state of ["blocked", "in_progress", "deferred", "review"]) {
        if (calls.length) drag(title(), "dragstart");
        drag(find(`#column-${state}`), "drop");
        await until(
            () => current().state === state && find(`#column-${state} article.card`),
            `failed to move to ${state}`,
        );
        const { args } = calls.at(-1);
        requireInBrowser(
            !find("#editor[open]") &&
                args.cloudState === state &&
                !Object.hasOwn(args, "note") &&
                !Object.hasOwn(args, "deferReason"),
            "cloud move opened a form or included note fields",
        );
        requireInBrowser(
            !find('article.card button[data-action="archive"]:enabled'),
            "placement authorized archive",
        );
    }
    const text = () => find(".session-info[open]")?.textContent;
    const trigger = chooseCardCommand(find("article.card"), "session-info");
    await until(() => text()?.includes("执行状态未确认"), "missing conservative fallback");
    for (const [execution, caption] of [
        ["in_progress", "正在生成回复"],
        [undefined, "已收到回复，正在核对执行状态"],
        [undefined, "已收到回复，尚未确认本轮结束"],
        ["review", "本轮已结束"],
        ["blocked", "等待你回复"],
        ["blocked", "等待你批准"],
        [undefined, "客户端尚未加载最新一轮"],
        [undefined, "执行记录不一致，暂不能归档"],
    ]) {
        Object.assign(current(), {
            cloudExecution: execution,
            cloudStatus: caption,
            manual: true,
            reason: "unrelated",
        });
        find("#refresh").click();
        await until(() => text()?.includes(caption), `missing ${caption}`);
        requireInBrowser(
            !text().includes("执行状态未确认") && !text().includes("unrelated"),
            "conflicting caption",
        );
        requireInBrowser(
            find("#column-review article.card") &&
                !find('article.card button[data-action="archive"]:enabled'),
            "status changed manual placement or archive",
        );
        requireInBrowser(!find(".card-excerpt"), "manual placement invented a result");
    }
    find(".session-info").close();
    await until(
        () => !text() && find("article.card").getRootNode().activeElement === trigger,
        "session info did not restore focus",
    );
}

async function checkDeferral({ find, drag, child, title }, { calls, current }) {
    const initial = current();
    const drop = (state) => {
        const destination = find(`#board .column[data-state="${state}"] .column-heading`);
        requireInBrowser(destination, `${state} column is absent`);
        drag(destination, "dragover");
        drag(destination, "drop");
    };
    const column = () => find("article.card")?.closest(".column")?.dataset.state;
    const sticky = () =>
        find('article.card .sticky-paper > [data-action="edit-defer-reason"]:enabled');
    drop("deferred");
    await until(() => sticky() || find("#editor[open]"), "drop did not settle");
    requireInBrowser(!find("#editor[open]") && column() === "deferred", "drop opened a form");
    requireInBrowser(
        !find("#feedback").textContent.includes("松开鼠标"),
        "drag instruction survived drop",
    );
    requireInBrowser(calls.length === 1, "drop must write once");
    assertSavedCard(calls[0], initial);
    requireInBrowser(
        sticky().textContent.trim() &&
            sticky().closest(".sticky-strip") === find("article.card").firstElementChild &&
            sticky().classList.contains("sticky-empty") &&
            !current().deferReason &&
            current().note === initial.note &&
            !find('article.card [data-action="adjust"]'),
        "drop did not show a prompt above the card title",
    );
    const before = current();
    sticky().click();
    const field = await until(
        () => find("#editor[open] .sticky-sheet textarea"),
        "MCP sticky did not open",
    );
    const dialog = find("#editor");
    const placeholder = field.placeholder;
    requireInBrowser(!field.value && placeholder === sticky().textContent, "hint became input");
    field.value = " 重新核对后回复 ";
    field.dispatchEvent(new child.Event("input", { bubbles: true }));
    dialog.querySelector("#save").click();
    await until(() => {
        for (const animation of dialog.getAnimations()) animation.finish();
        return calls.length === 2 && !dialog.open;
    }, "MCP reason edit did not finish");
    const { name, args } = calls[1];
    requireInBrowser(
        name === "board_update" &&
            args.intent === "edit-defer-reason" &&
            args.version === before.version &&
            args.deferReason === "重新核对后回复" &&
            !Object.hasOwn(args, "note") &&
            current().note === initial.note &&
            sticky()?.textContent === args.deferReason,
        "MCP mixed a reason edit with placement or notes",
    );
    drag(title(), "dragstart");
    drop("blocked");
    requireInBrowser(calls.length === 2 && column() === "deferred", "blocked drop saved");
    requireInBrowser(!find("#editor[open]"), "blocked drop opened a reason form");
    drag(title(), "dragstart");
    drop("review");
    await until(
        () => calls.length === 3 && column() === "review",
        "automatic placement did not resume",
    );
    requireInBrowser(current().note === initial.note, "resuming lost the saved note");
    await until(() => find('article.card[draggable="true"]'), "resumed card unavailable");
    drag(title(), "dragstart");
    drop("deferred");
    await until(() => calls.length === 4 && sticky(), "second drop did not settle");
    requireInBrowser(
        sticky().textContent.trim() &&
            sticky().textContent !== placeholder &&
            !current().deferReason &&
            !find("#editor[open]") &&
            current().note === initial.note,
        "new deferral reused an old reason",
    );
    chooseCardCommand(find("article.card"), "edit-defer-reason");
    const next = await until(() => find("#editor[open] #defer-reason"), "missing second editor");
    requireInBrowser(
        !next.value &&
            next.placeholder === sticky().textContent &&
            next.placeholder !== placeholder,
        "new deferral reused the previous prompt",
    );
    find("#editor #cancel").click();
}

async function checkMissingDeferredSection({ find, drag, transfer, title }, { calls, current }) {
    const initial = current();
    const destination = find("#column-deferred .column-heading");
    requireInBrowser(destination, "deferred column is absent");
    requireInBrowser(
        !find("article.card").draggable &&
            !drag(title(), "dragstart") &&
            !transfer.getData("text/plain"),
        "a session with no valid destination initiated a drag",
    );
    drag(destination, "dragover");
    drag(destination, "drop");
    requireInBrowser(!find("#editor[open]"), "opened an editor for an unavailable destination");
    requireInBrowser(
        calls.length === 0 && current() === initial,
        "changed the card without a section",
    );
}

function requireQuietPlacement(find) {
    requireInBrowser(
        !find(".move-label,.move-origin,.move-pending,#move-feedback:not([hidden])") &&
            !/保存确认|临时落位|状态已保存|等待确认/u.test(find("#feedback").textContent),
        "board showed internal placement feedback",
    );
}

async function checkPlacementDraft({ find, child }, { calls, holdUpdate }) {
    find('article.card [data-action="edit-note"]').click();
    const dialog = await until(() => find("#editor[open]"), "editor did not open");
    const note = dialog.querySelector("#note");
    const draft = "尚待核对的备注草稿";
    note.value = draft;
    note.dispatchEvent(new child.Event("input", { bubbles: true }));
    const release = holdUpdate();
    dialog.querySelector("#save").click();
    await until(
        () =>
            calls.length === 3 &&
            !find("#editor[open]") &&
            !note.value &&
            find(".card").textContent.includes(draft),
        "optimistic edit did not close the form and show its note",
    );
    release("stale");
    await until(
        () =>
            find(".recent-bubble:popover-open")?.textContent.includes("草稿已保留") &&
            !find(".card").textContent.includes(draft),
        "failed edit did not restore its note",
    );
    find('article.card [data-action="edit-note"]').click();
    const reopened = await until(() => find("#editor[open]"), "failed draft could not be reopened");
    requireInBrowser(reopened.querySelector("#note").value === draft, "editor replaced the draft");
    requireQuietPlacement(find);
}

async function checkPlacement(controls, host) {
    const { find, drag, title } = controls;
    const { calls, holdUpdate, current } = host;
    const column = () => find("article.card")?.closest(".column")?.dataset.state;
    async function verifyMove(from, to, response, count) {
        const release = holdUpdate();
        drag(find(`#column-${to}`), "drop");
        await until(
            () => calls.length === count && column() === to,
            "card did not move immediately",
        );
        requireInBrowser(current().state === from, "fixture unexpectedly confirmed the move");
        const hint = find(".card > .sticky-strip .sticky-empty")?.textContent;
        requireInBrowser(
            !find("#editor[open]") && (to === "deferred" ? hint?.trim() : !hint),
            "missing immediate sticky",
        );
        requireInBrowser(
            find(`#column-${from} .column-count`).textContent.trim() === "0" &&
                find(`#column-${to} .column-count`).textContent.trim() === "1",
            "pending move did not change column counts",
        );
        requireQuietPlacement(find);
        release(response);
        await until(
            () =>
                current().state === to &&
                column() === to &&
                find('article.card [data-action="edit-note"]:enabled'),
            "confirmed move did not settle",
        );
        requireInBrowser(find(".sticky-empty")?.textContent === hint, "receipt changed the prompt");
        requireQuietPlacement(find);
    }
    await verifyMove("review", "deferred", "saved", 1);
    drag(title(), "dragstart");
    await verifyMove("deferred", "review", "lost", 2);
    requireInBrowser(calls.length === 2, "lost receipt triggered a second write");
    await checkPlacementDraft(controls, host);
}

async function checkRecoveryArchive({ find }, { calls, holdArchive }) {
    const section = await until(() => find(".session-summary"), "session missing");
    find("#unplaced-summary").click();
    requireInBrowser(section.checkVisibility(), "the archive action was hidden");
    const button = section.querySelector('[data-action="archive"]');
    requireInBrowser(button && !button.disabled, "verified recovery target was blocked");
    const release = holdArchive();
    button.click();
    button.click();
    await until(
        () => button.disabled && button.ariaBusy === "true" && calls.length,
        "missing recovery feedback",
    );
    requireInBrowser(
        calls.length === 1 &&
            calls[0].name === "board_archive" &&
            calls[0].args.id === "00000000-0000-4000-8000-000000000002",
        "wrong recovery target or duplicate",
    );
    release("rejected");
    await until(
        () =>
            !button.disabled &&
            button.ariaBusy !== "true" &&
            find(".recent-bubble:popover-open [role=alert]"),
        "missing rejection or retry",
    );
    requireInBrowser(
        find(".recent-bubble").textContent.includes("归档已拒绝"),
        "lost rejection details",
    );
}

async function checkSessionRecovery({ find }, { calls }) {
    const section = await until(() => find(".session-summary"), "summary missing");
    find("#unplaced-summary").click();
    requireInBrowser(
        section.checkVisibility() &&
            section.textContent.includes("较早更新") &&
            section.textContent.includes("本机") &&
            !section.textContent.includes("已阻塞") &&
            !section.querySelector("button") &&
            !find("#session-recovery"),
        "incomplete facts became a state or an action",
    );
    requireInBrowser(!find("#board").textContent.includes("较早更新"), "unconfirmed column");
    find("#refresh").click();
    await until(
        () => !find(".session-summary") && find("#column-review").textContent.includes("较早更新"),
        "confirmed session did not return to review",
    );
    requireInBrowser(calls.length === 0, "recovery issued a management operation");
}

async function checkRemoteControl({ find }, { calls, refreshed }) {
    find("#health-more").click();
    await until(() => find("#health-details[open]"), "connection details did not open");
    const host = find('[data-key="host:remote-control:fixture"]');
    requireInBrowser(host?.textContent.includes("测试 MacBook"), "missing Remote Control host");
    find("#health-more").click();
    const section = find(".session-summary");
    requireInBrowser(section?.textContent.includes("远控会话"), "missing remote session");
    requireInBrowser(!section.querySelector("button"), "remote write control");
    find("#refresh").click();
    await until(refreshed, "refresh not requested");
    requireInBrowser(find(".session-summary") && !calls.length, "refresh enabled a write");
}

async function checkRemoteSsh({ find, drag, title }, { calls, current }) {
    find("#health-more").click();
    await until(() => find("#health-details[open]"), "connection details did not open");
    const host = find('[data-key="host:remote-ssh:fixture"]');
    requireInBrowser(host?.textContent.includes("测试 MacBook"), "missing SSH host");
    find("#health-more").click();
    drag(title(), "dragstart");
    drag(find("#column-review .column-heading"), "drop");
    await until(() => current().state === "review", "remote card could not resume");
    const update = calls.find(({ name }) => name === "board_update");
    requireInBrowser(update?.args.id === current().id, "remote route was lost on save");
}

async function checkArchive({ find }, { calls, current, holdArchive, holdRestore }) {
    const button = find('.card-title-row [data-action="archive"]');
    requireInBrowser(
        button?.getAttribute("aria-label") === "归档会话",
        "missing title archive button",
    );
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    await sleep(20);
    requireInBrowser(
        !calls.some(({ name }) => name === "board_archive"),
        "repeat click reached a replacement card",
    );
    const releaseArchive = holdArchive();
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    button.click();
    await until(() => !find(".card"), "archive did not immediately remove the card");
    requireInBrowser(!current().archived, "fixture archived the card ahead of its receipt");
    requireInBrowser(
        calls.filter(({ name }) => name === "board_archive").length === 1,
        "duplicate write",
    );
    find("#archive-history-open").click();
    const row = `[data-archive-id="${current().id}"]`;
    await until(() => find(row), "archive history did not immediately show the card");
    releaseArchive("rejected");
    await until(() => !find(row) && find(".card"), "a rejected archive did not restore the card");
    find(".archive-heading button").click();
    const confirmArchive = holdArchive();
    find('.card-title-row [data-action="archive"]').click();
    await until(() => !find(".card"), "archive retry did not remove the card");
    confirmArchive("saved");
    await until(() => current().archived, "archive receipt did not settle");
    find("#archive-history-open").click();
    const search = find(".archive-history input");
    search.value = "no matching record";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => !find(row), "archive search didn't filter");
    search.value = current().title.slice(0, 3);
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => find(`${row} button:enabled`), "archive search didn't find the same card");
    find(`${row} [data-action="open"]`).click();
    await until(
        () => find(".archive-transcript")?.textContent.includes("归档历史中的完整回复"),
        "archived content missing",
    );
    find('.archive-history [data-action="back"]').click();
    await until(() => find(`${row} [data-action="restore"]`), "return to archive list failed");
    const releaseRestore = holdRestore();
    find(`${row} [data-action="restore"]`).click();
    await until(() => !find(row) && find(".card"), "restoring card didn't return immediately");
    requireInBrowser(current().archived, "fixture restored the card ahead of its receipt");
    releaseRestore("rejected");
    await until(
        () => find(`${row} [data-action="restore"]:enabled`) && !find(".card"),
        "rejected restore didn't roll back",
    );
    find(`${row} [data-action="restore"]`).click();
    await until(
        () => !find(row) && find(".card") && !current().archived,
        "restored card didn't settle",
    );
}

function checkCardProperties(card, toggle) {
    const properties = card.querySelector(".card-properties");
    const project = properties.querySelector(".project-tag");
    const summary = project.querySelector("summary");
    const view = card.ownerDocument.defaultView;
    requireInBrowser(properties.contains(toggle), "side chat is outside the card properties");
    requireInBrowser(
        view.getComputedStyle(summary).fontSize === "12px" &&
            view.getComputedStyle(summary).backgroundColor === "rgba(0, 0, 0, 0)" &&
            view.getComputedStyle(toggle).minHeight === "27px" &&
            view.getComputedStyle(toggle).borderRadius === "7px" &&
            view.getComputedStyle(toggle.querySelector(".side-chat-activity-icon"))
                .animationName === "none",
        "project identity or quiet side-chat action changed",
    );
    summary.focus();
    summary.click();
    requireInBrowser(
        project.open && project.querySelector(".project-info").textContent.includes("工作目录"),
        "project label did not open project details",
    );
    summary.click();
    card.style.width = "180px";
    requireInBrowser(
        toggle.getBoundingClientRect().top > summary.getBoundingClientRect().top,
        "properties overflowed instead of wrapping",
    );
    card.style.removeProperty("width");
}

async function checkSideChat({ child, find }, { calls, sideChat }) {
    const card = find("article.card");
    const column = card.closest(".column");
    const refresh = () => find("#refresh").click();
    const original = "未命名侧边会话";
    sideChat({
        items: [
            { threadId: "child", title: original, state: "running" },
            { threadId: "unnamed", title: original, titleMissing: true, state: "running" },
        ],
    });
    refresh();
    const toggle = await until(
        () => card.querySelector('[data-action="side-chat-activity"]'),
        "active side-chat summary did not appear",
    );
    requireInBrowser(toggle.dataset.tone === "running", "running side chat has wrong tone");
    checkCardProperties(card, toggle);
    requireInBrowser(
        !card.querySelector('[data-action="archive"]').disabled,
        "running side chat disabled archive",
    );
    toggle.focus();
    toggle.click();
    const details = find(`#${toggle.getAttribute("aria-controls")}`);
    await until(() => toggle.getAttribute("aria-expanded") === "true", "did not expand details");
    const [named, unnamed] = details.querySelectorAll("li > span:first-child");
    for (const [locale, fallback] of [
        ["en-US", "Untitled side chat"],
        ["zh-CN", original],
    ]) {
        child.postMessage(
            {
                jsonrpc: "2.0",
                method: "ui/notifications/host-context-changed",
                params: { locale },
            },
            location.origin,
        );
        await until(() => find(".board-page").lang === locale, "side chat language did not switch");
        requireInBrowser(
            named.textContent === original && unnamed.textContent === fallback,
            "side chat title translated the original or missed the fallback",
        );
        requireInBrowser(
            toggle.matches(":focus") &&
                toggle.ariaExpanded === "true" &&
                !details.inert &&
                details.contains(unnamed) &&
                !card.querySelector('[data-action="archive"]').disabled,
            "language change affected side chat, focus or archive eligibility",
        );
    }
    requireInBrowser(
        !/状态待确认|unconfirmed status/.test(card.textContent),
        "internal side-chat coverage leaked",
    );
    requireInBrowser(
        card.closest(".column") === column && calls.length === 0,
        "side-chat toggle moved or opened the main chat",
    );
    sideChat({ items: [] });
    refresh();
    await until(
        () => toggle.closest(".side-chat-activity-reveal").inert,
        "idle side chat remained visible",
    );
    const archive = card.querySelector('[data-action="archive"]');
    requireInBrowser(!archive.disabled, "archive was disabled after the side-chat status cleared");
}

async function checkProjectManagement({ find, child }, { calls }) {
    const manager = () => find("#project-manager[open]");
    const create = () => find(".project-manager-bar button.primary");
    const submit = () => find(".project-manager-form button[type=submit]");
    const operations = () =>
        calls.filter(({ name }) => name === projectTools["/api/projects/submit"]);
    const changeHost = (id) => chooseOption(find("#project-manager-host"), id);
    const switchLanguage = async (locale) => {
        const before = calls.length;
        child.postMessage(
            { jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: { locale } },
            location.origin,
        );
        await until(() => find(".board-page").lang === locale, "project language did not change");
        requireInBrowser(calls.length === before, "project language triggered another request");
    };

    find("#project-filter").click();
    find("#manage-projects").click();
    await until(
        () => manager() && choiceValues(find("#project-manager-host")).length,
        "project manager did not open",
    );
    const fill = (position, value) => {
        const input = manager().querySelectorAll(".project-manager-form input")[position];
        input.value = value;
        input.dispatchEvent(new child.Event("input", { bubbles: true }));
    };
    const selectAction = async (id) => {
        find(".project-more").click();
        const button = await until(
            () => find(`.dropdown-panel:popover-open [data-command="${id}"]`),
            "project menu action unavailable",
        );
        button.click();
        return until(submit, "action form did not open");
    };
    create().click();
    await until(submit, "create did not open");
    fill(0, "新增项目");
    fill(1, "/tmp/created");
    const field = find(".project-manager-form input");
    field.focus();
    field.setSelectionRange(0, 2);
    await switchLanguage("en-US");
    requireInBrowser(
        field === child.document.activeElement &&
            field.selectionEnd === 2 &&
            field.value === "新增项目" &&
            find(".project-host").textContent === "This device" &&
            find("#project-manager-title").textContent === "New project",
        "project draft or host label lost",
    );
    find(".project-manager-header button").click();
    requireInBrowser(
        manager()?.getAttribute("closedby") === "closerequest" &&
            find(".project-manager-form input").value === "新增项目",
        "the panel close bypassed project editing",
    );
    submit().click();
    await until(
        () => find(".project-manager-row")?.textContent.includes("新增项目") && create()?.disabled,
        "create did not immediately show the new row",
    );
    await until(() => !create().disabled, "create did not settle");
    changeHost("remote-control:fixture");
    await until(
        () => create().disabled && manager().textContent.includes("SSH"),
        "read-only reason missing",
    );
    changeHost("remote-ssh:fixture");
    await until(() => find(".project-more"), "SSH project did not appear");
    await selectAction("rename");
    fill(0, "回滚项目");
    submit().click();
    await until(
        () => find(".project-manager-row")?.textContent.includes("回滚项目") && create()?.disabled,
        "rename waited for rejection",
    );
    await until(() => manager().textContent.includes("故意拒绝改名"), "expected rename conflict");
    requireInBrowser(
        find(".project-manager-form input").value === "回滚项目",
        "rename discarded the draft",
    );
    find("[data-project-cancel]").click();
    await until(
        () => find(".project-manager-row")?.textContent.includes("SSH 项目"),
        "rename did not restore the confirmed row",
    );
    await selectAction("rename");
    fill(0, "完成改名");
    submit().click();
    await until(
        () => find(".project-manager-row")?.textContent.includes("完成改名") && create()?.disabled,
        "rename waited for success",
    );
    await until(() => !create().disabled, "rename did not settle");
    await selectAction("changeDirectory");
    fill(0, "/tmp/relocated");
    submit().click();
    await until(
        () =>
            find(".project-manager-row")?.textContent.includes("/tmp/relocated") &&
            create()?.disabled,
        "directory change waited for success",
    );
    await until(() => !create().disabled, "directory modification did not settle");
    await selectAction("link");
    submit().click();
    await until(
        () =>
            find(
                '.project-manager-row[data-native="linked"] .project-status',
            )?.textContent.trim() && create()?.disabled,
        "link waited for success",
    );
    await until(() => !create().disabled, "link did not settle");
    const completed = operations().length;
    await selectAction("remove");
    requireInBrowser(
        manager().textContent.includes("2 active sessions") &&
            manager().textContent.includes("1 archived session"),
        "removal counts or plurals incorrect",
    );
    await switchLanguage("zh-CN");
    requireInBrowser(
        manager().textContent.includes("2 个活动会话") &&
            manager().textContent.includes("1 个已归档会话"),
        "removal impact was not shown",
    );
    find("[data-project-cancel]").click();
    await until(() => find(".project-more"), "cancelling did not return to the project");
    requireInBrowser(
        operations().length === completed,
        "opening or cancelling confirmation submitted deletion",
    );
    (await selectAction("remove")).click();
    await until(
        () => !find(".project-manager-row") && create()?.disabled,
        "remove did not hide the row before its response",
    );
    await until(
        () =>
            find('.project-manager-row[data-native="pending"] .project-status')?.textContent.trim(),
        "pending project disappeared",
    );
    (await selectAction("continue")).click();
    await until(
        () => operations().length === completed + 2 && find("[data-empty-projects]"),
        "confirmed removal did not refresh the list",
    );
}

async function checkSortMenuFocus(child, menu, current, next) {
    current.addEventListener("focusout", (event) => event.stopPropagation(), { once: true });
    current.blur();
    current.dispatchEvent(new child.FocusEvent("focusout", { bubbles: true, relatedTarget: next }));
    await sleep(0);
    requireInBrowser(
        menu.matches(":popover-open"),
        "focus transfer inside the sort menu closed it",
    );
}

function checkScopedBoardStyles({ child, find }) {
    const cases = [
        [".page-header", "marginBottom", "16px"],
        [".page-header h1", "fontSize", "20px"],
        ["#column-review .column-sort", "padding", "3px 6px"],
    ];
    for (const [selector, property, expected] of cases) {
        const element = find(selector);
        requireInBrowser(
            child.getComputedStyle(element)[property] === expected,
            `${selector} style is absent`,
        );
        const copy = element.cloneNode(false);
        const scopeAttributes = copy
            .getAttributeNames()
            .filter((name) => name.startsWith("data-v-"));
        for (const attribute of scopeAttributes) copy.removeAttribute(attribute);
        element.after(copy);
        const copiedStyle = child.getComputedStyle(copy)[property];
        copy.remove();
        requireInBrowser(copiedStyle !== expected, `${selector} style escaped its scope`);
    }
}

async function checkColumnSort({ child, find }, { calls, holdSort, current }) {
    checkScopedBoardStyles({ child, find });
    const trigger = find("#column-review .column-sort");
    const menu = find("#sort-review");
    const option = (direction) => menu.querySelector(`[data-direction="${direction}"]`);
    const newer = current().id;
    const older = "00000000-0000-4000-8000-000000000002";
    const firstId = () => find("#column-review article.card")?.dataset.id;
    const expectOrder = (direction, first) => {
        requireInBrowser(trigger.value === direction, "sort trigger shows the wrong direction");
        requireInBrowser(
            menu.querySelector('[aria-checked="true"]') === option(direction),
            "sort menu checked the wrong direction",
        );
        requireInBrowser(firstId() === first, "first card is in the wrong order");
    };

    expectOrder("desc", newer);
    const acceptSort = holdSort();
    trigger.click();
    const press = (key) =>
        menu.dispatchEvent(
            new child.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        );
    const focused = () => menu.getRootNode().activeElement;
    option("asc").focus();
    press("ArrowUp");
    requireInBrowser(focused() === option("desc"), "ArrowUp did not move to the preceding option");
    press("ArrowDown");
    requireInBrowser(
        focused() === option("asc") && calls.length === 0,
        "arrows committed a sort or moved in the wrong direction",
    );
    expectOrder("desc", newer);
    option("desc").focus();
    await checkSortMenuFocus(child, menu, option("desc"), option("asc"));
    option("asc").click();
    await until(() => calls.length === 1, "ascending sort was not sent");
    expectOrder("asc", older);
    requireInBrowser(trigger.disabled, "another sort is allowed while saving");
    acceptSort(false);
    await until(() => !trigger.disabled, "ascending sort did not settle");
    expectOrder("asc", older);

    const rejectSort = holdSort();
    trigger.click();
    option("desc").click();
    await until(() => calls.length === 2, "descending sort was not sent");
    requireInBrowser(calls[1].args.version === 1, "sort lost the confirmed version");
    expectOrder("desc", newer);
    rejectSort(true);
    await until(() => !trigger.disabled, "rejected sort did not settle");
    expectOrder("asc", older);
    requireInBrowser(
        find(".recent-bubble:popover-open")?.textContent.includes("排序保存失败"),
        "sort failure was not shown",
    );

    async function change(locale, expected) {
        const original = find(".recent-bubble:popover-open");
        const requests = calls.length;
        child.postMessage(
            {
                jsonrpc: "2.0",
                method: "ui/notifications/host-context-changed",
                params: { locale },
            },
            location.origin,
        );
        await until(() => find(".board-page").lang === locale, "MCP language did not change");
        requireInBrowser(
            find(".recent-bubble:popover-open") === original && calls.length === requests,
            "sorting was repeated",
        );
        expectOrder("asc", older);
        requireInBrowser(
            original.querySelector(".recent-reason").textContent === expected,
            "stale sort error after switching to " + locale + ": " + original.textContent,
        );
    }
    await change("en-US", "排序保存失败");
    for (const [outcome, translated, original] of [
        ["silent", "看板操作失败", "Board operation failed."],
        [
            "unconfirmed",
            "排序回执无法确认，请刷新核对。",
            "Couldn’t confirm the sort order. Refresh to check.",
        ],
    ]) {
        const requests = calls.length;
        const reject = holdSort();
        trigger.click();
        option("desc").click();
        await until(() => calls.length === requests + 1, "sort retry not sent");
        reject(outcome);
        await until(
            () => !trigger.disabled && find(".recent-bubble:popover-open"),
            "sort retry not settled",
        );
        await change("zh-CN", translated);
        await change("en-US", original);
    }
}

function replySortControls(find) {
    const trigger = () => find("#column-review .column-sort");
    const first = () =>
        find('#column-review article.card button[data-action="preview"]').textContent.trim();
    const date = () => {
        requireInBrowser(!find("#column-review article.card time"), "date leaked into card");
        return trigger().dataset.sortField;
    };
    const refresh = async () => {
        const button = find("#refresh");
        button.click();
        await Promise.resolve();
        requireInBrowser(button.getAttribute("aria-disabled") === "true", "refresh did not start");
        await until(
            () => button.getAttribute("aria-disabled") === "false",
            "refresh did not settle",
        );
    };
    async function choose(id) {
        await until(() => !trigger().disabled, "sort save did not settle");
        trigger().click();
        const option = find(`#sort-review [data-option-id="${id}"]`);
        option.click();
    }
    return { trigger, first, date, refresh, choose };
}

async function checkReplySort({ find }, { calls, setReplyTimes }) {
    const { trigger, first, date, refresh, choose } = replySortControls(find);
    await choose("asc");
    await until(() => first() === "较早更新", "creation order did not update");
    await choose("recent_reply_at");
    const scope = await until(
        () => calls.find(({ name }) => name === "board_reply_sort_scope"),
        "history scope was not reported",
    );
    requireInBrowser(JSON.parse(scope.args.ids).length === 2, "history scope is incomplete");
    requireInBrowser(trigger().value === "asc", "changing basis reset the direction");
    requireInBrowser(
        first() === "较早更新" && date() === "created_at",
        "partial history moved a card",
    );
    setReplyTimes([70, 90]);
    await refresh();
    await until(
        () => first() === "验收会话" && date() === "recent_reply_at",
        "confirmed history did not take over",
    );
    setReplyTimes([undefined, 40]);
    await refresh();
    requireInBrowser(
        first() === "验收会话" && date() === "recent_reply_at",
        "partial refresh discarded confirmed order",
    );
    const reports = () => calls.filter(({ name }) => name === "board_reply_sort_scope");
    requireInBrowser(reports().length === 1, "same client visit kept reporting the same rows");
    setReplyTimes([undefined, 40], "reconnected");
    await refresh();
    requireInBrowser(
        first() === "较早更新" && date() === "created_at",
        "an old client visit leaked reply timing into its replacement",
    );
    await until(() => reports().length === 2, "replacement client did not renew reply scope");
    requireInBrowser(
        reports()[1].args.ids === scope.args.ids,
        "client access keys entered the wire IDs",
    );
    setReplyTimes([null, 90]);
    await refresh();
    await until(
        () => first() === "较早更新" && date() === "recent_reply_at",
        "missing reply did not sort last",
    );
    await choose("desc");
    await until(() => trigger().value === "desc", "descending reply order did not settle");
    requireInBrowser(first() === "较早更新", "descending order moved a missing date first");
    setReplyTimes([110, 90]);
    await refresh();
    await until(() => first() === "验收会话", "completed reply did not move to the front");
    await choose("created_at");
    setReplyTimes([110, 130]);
    await refresh();
    requireInBrowser(first() === "验收会话", "completed reply moved a creation-ordered card");
}

async function checkOpenKeepsCreationOrder({ child, find, pointerClick }, { calls }) {
    const trigger = () => find("#column-review .column-sort");
    const cards = () =>
        Array.from(child.document.querySelectorAll('#column-review button[data-action="preview"]'));
    for (const [direction, position] of [
        ["desc", 1],
        ["asc", 0],
    ]) {
        if (trigger().value !== direction) {
            trigger().click();
            find(`#sort-review [data-direction="${direction}"]`).click();
            await until(() => trigger().value === direction && !trigger().disabled, "sort failed");
        }
        const older = cards()[position];
        requireInBrowser(older.textContent.trim() === "较早更新", "wrong initial order");
        pointerClick(older);
        await until(() => find("#reply-text")?.textContent === "完整回复", "preview did not open");
        const beforeOpen = calls.length;
        find("#reply-open").click();
        await until(() => calls[beforeOpen]?.name === "board_open", "session did not open");
        await until(() => find("#reply-reader").hidden, "preview did not close");
        await replySortControls(find).refresh();
        requireInBrowser(
            cards()[position].textContent.trim() === "较早更新",
            "opening moved the card",
        );
    }
}

async function fixture(scope) {
    const result = document.querySelector("output");
    const frame = document.querySelector("iframe");
    const host = boardHost(frame, result, scope);
    frame.src = "/mcp.html";
    const controls = pageControls(frame);
    try {
        const title = await until(controls.title, "installed MCP card is absent");
        requireInBrowser(!controls.find("#in-progress-visibility"), "MCP has a visibility toggle");
        const shell = controls.find(".shell");
        const style = frame.contentWindow.getComputedStyle(shell);
        requireInBrowser(
            style.display === "flex" && style.getPropertyValue("--bg"),
            "offline board styles are absent",
        );
        const directCheck = {
            "project-management": checkProjectManagement,
            "mcp-preview": checkMcpPreview,
            "mcp-language": checkMcpLanguage,
            sorting: checkColumnSort,
            "reply-sorting": checkReplySort,
            "open-creation-order": checkOpenKeepsCreationOrder,
            "remote-ssh": checkRemoteSsh,
            "remote-control": checkRemoteControl,
            "archive-recovery": checkRecoveryArchive,
            "session-recovery": checkSessionRecovery,
            "missing-deferred": checkMissingDeferredSection,
        }[scope];
        if (directCheck) {
            await directCheck(controls, host);
            result.textContent = "passed";
            return;
        }
        if (scope === "archive" || scope === "side-chat") {
            await (scope === "archive" ? checkArchive : checkSideChat)(controls, host);
            result.textContent = "passed";
            return;
        }
        controls.drag(title, "dragstart");
        requireInBrowser(
            controls.transfer.getData("text/plain") === host.current().id,
            "title did not initiate a card drag",
        );
        await until(() => controls.find(".drag-active"), "board did not enter drag state");
        const checks = {
            navigation: checkNavigation,
            deferral: checkDeferral,
            placement: checkPlacement,
            "cloud-placement": checkCloudPlacement,
        };
        await checks[scope](controls, host);
        if (result.textContent === "waiting") result.textContent = "passed";
    } catch (error) {
        result.textContent = `${error.message}; tools: ${host.calls.map(({ name }) => name).join(", ")}`;
    }
}

async function check(context, scope) {
    const browser = browserFixture(context);
    const source = [
        initialCard,
        projectManagementFixture,
        boardHost,
        messageHandler,
        requireInBrowser,
        sleep,
        until,
        pageControls,
        chooseCardCommand,
        checkMcpPreview,
        checkMcpLanguage,
        checkNavigation,
        assertSavedCard,
        checkDeferral,
        checkMissingDeferredSection,
        requireQuietPlacement,
        checkCloudPlacement,
        checkPlacementDraft,
        checkPlacement,
        checkRemoteSsh,
        checkRemoteControl,
        checkRecoveryArchive,
        checkSessionRecovery,
        checkArchive,
        checkCardProperties,
        checkSideChat,
        checkProjectManagement,
        choices,
        chooseOption,
        choiceValues,
        checkSortMenuFocus,
        checkScopedBoardStyles,
        checkColumnSort,
        replySortControls,
        checkReplySort,
        checkOpenKeepsCreationOrder,
        fixture,
    ].join("\n");
    const html = `<!doctype html><meta charset="utf-8"><title>Board interaction fixture</title>
${browser.waiting}<iframe style="width:100%;height:720px;border:0"></iframe>
<script>const projectTools = ${JSON.stringify(projectTools)};\n${source}\nfixture(${JSON.stringify(scope)})</script>`;
    const server = createServer((request, response) => {
        if (request.url === "/")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(html);
        if (request.url === "/mcp.html")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(asset);
        return response.writeHead(404).end();
    });
    await browser.run(server);
}

async function earlyCloudTurnFixture(observeCloudTurn) {
    const surface = document.querySelector("main");
    const transcript = surface.querySelector("[data-thread-find-target]");
    const hints = [];
    const inspections = [];
    const flush = async () => {};
    const append = (number, body) => {
        const id = `00000000-0000-4000-8000-00000000000${number}`;
        transcript.insertAdjacentHTML(
            "beforeend",
            `<article data-turn-key="${id}"><div data-user-message-bubble></div>${body}</article>`,
        );
        return id;
    };
    append(1, '<div data-talvt-turn-state="complete" data-final-response></div>');
    const stop = observeCloudTurn(
        surface,
        (hint) => hints.push(hint),
        (turnId, previouslyRunning) => inspections.push({ turnId, previouslyRunning }),
    );
    await flush();
    requireInBrowser(!hints.length, "opening a completed chat requested a turn");
    requireInBrowser(!inspections.length, "opening a completed chat probed its old turn");
    const finished = append(2, '<div data-talvt-turn-state="complete" data-final-response></div>');
    await flush();
    requireInBrowser(!hints.length, "rendering history requested an old turn");
    requireInBrowser(
        inspections.length === 1 &&
            inspections[0].turnId === finished &&
            !inspections[0].previouslyRunning,
        "an appended finished turn was not limited to an App inspection",
    );
    const next = append(3, '<div data-talvt-turn-state="complete"></div>');
    await flush();
    requireInBrowser(
        hints.length === 1 && hints[0].turnId === next && !hints[0].terminal,
        "the new user message did not request its turn before generation started",
    );
    const state = transcript.lastElementChild.querySelector("[data-talvt-turn-state]");
    state.setAttribute("data-talvt-turn-state", "in_progress");
    await flush();
    state.setAttribute("data-talvt-turn-state", "complete");
    await flush();
    requireInBrowser(hints.length === 1, "a transient completion requested a terminal detail read");
    requireInBrowser(
        inspections.length === 2 &&
            inspections[1].turnId === next &&
            inspections[1].previouslyRunning,
        "a possibly failed turn did not request an App-only check",
    );
    stop();
    transcript.lastElementChild
        .querySelector("[data-talvt-turn-state]")
        .setAttribute("data-talvt-turn-state", "in_progress");
    await flush();
    requireInBrowser(hints.length === 1, "closed overlay kept observing the transcript");
}

test("a cloud turn can be read when the overlay closes before generation starts", async (context) => {
    const browser = browserFixture(context);
    const { outputFiles } = await bundle({
        entryPoints: [
            fileURLToPath(
                new URL("../src/extensions/desktop/cloud-turn-watch.ts", import.meta.url),
            ),
        ],
        bundle: true,
        write: false,
        format: "esm",
    });
    const html = `<!doctype html><meta charset="utf-8">${browser.waiting}
<main><div data-thread-find-target="conversation"></div></main>
<script type="module">
${requireInBrowser}
${earlyCloudTurnFixture}
import { observeCloudTurn } from "/observer.js";
earlyCloudTurnFixture(observeCloudTurn).then(
    () => document.querySelector("output").textContent = "passed",
    (cause) => document.querySelector("output").textContent = cause.message,
);
</script>`;
    const server = createServer((request, response) => {
        if (request.url === "/")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(html);
        if (request.url === "/observer.js")
            return response.setHeader("Content-Type", "text/javascript").end(outputFiles[0].text);
        return response.writeHead(404).end();
    });
    await browser.run(server);
});

function visibilitySnapshot(stage) {
    const session = (index, state) => {
        const id = `00000000-0000-4000-8000-00000000000${index}`;
        return {
            ...initialCard(),
            id,
            threadId: id,
            state,
            source: "codex",
            automaticState: state,
            catalogCurrent: true,
            canDefer: state === "review",
            title: `夹具会话 ${index}`,
            projectId: index <= 2 ? "fixture" : null,
        };
    };
    const remote = { hostId: "remote-ssh:fixture", hostLabel: "测试主机", remote: true };
    return {
        states: { in_progress: "进行中", review: "待审阅", deferred: "待处理", blocked: "已阻塞" },
        sessions: [
            session(1, stage === 2 ? "review" : "in_progress"),
            session(2, "review"),
            ...(stage === 0
                ? []
                : [
                      { ...session(3, stage === 2 ? "blocked" : "in_progress"), ...remote },
                      session(4, "in_progress"),
                  ]),
            {
                ...session(5, "in_progress"),
                ...remote,
                presence: "cachedUnknown",
                catalogCurrent: false,
            },
        ],
        health: { connected: true, nativeVerified: true },
        projectCatalog: {
            loaded: true,
            items: [{ id: "fixture", label: "夹具项目", paths: ["/tmp/fixture"] }],
        },
    };
}

function requireStatusCounts(find, expected) {
    const counts = [...find("#jump").querySelectorAll("[data-state]")].map((item) => [
        item.dataset.state,
        Number(item.dataset.count),
    ]);
    const states = ["in_progress", "review", "deferred", "blocked"];
    requireInBrowser(
        counts.length === states.length &&
            counts.every(([id, count], index) => id === states[index] && count === expected[index]),
        `expected status counts ${expected}, got ${counts}`,
    );
}

async function checkHiddenActivity({ find }, hidden) {
    const fourSessions = () =>
        find("#count").dataset.count === "4" && find("#count").dataset.total === "4";
    await fetch("/stage/1");
    await until(fourSessions, "new sessions were not read", 160);
    requireStatusCounts(find, [3, 1, 0, 0]);
    requireInBrowser(hidden() && !find("#unplaced .card"), "new running sessions became visible");
    await fetch("/stage/2");
    await until(
        () =>
            find("#column-review").textContent.includes("夹具会话 1") &&
            find("#column-blocked").textContent.includes("夹具会话 3"),
        "transitioned sessions did not reach visible columns",
        160,
    );
    requireStatusCounts(find, [1, 2, 0, 1]);
    requireInBrowser(hidden() && fourSessions(), "poll reset hidden state or count");
}

function choices(trigger) {
    const panel = trigger?.matches("fieldset")
        ? trigger
        : trigger?.getRootNode().getElementById(trigger.getAttribute("aria-controls") ?? "");
    return [...(panel?.querySelectorAll("[data-option-id]") ?? [])];
}

function chooseOption(trigger, id) {
    if (trigger.matches("fieldset")) {
        const panel = trigger.closest("[popover]");
        if (!panel.matches(":popover-open"))
            trigger.getRootNode().querySelector(`[aria-controls="${panel.id}"]`).click();
    } else if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
    const option = choices(trigger).find((node) => node.getAttribute("data-option-id") === id);
    requireInBrowser(
        option &&
            !option.disabled &&
            option.getAttribute("aria-disabled") !== "true" &&
            option.checkVisibility(),
        `missing available option ${id}`,
    );
    option.click();
}

function choiceValues(trigger) {
    return choices(trigger).map((option) => option.getAttribute("data-option-id"));
}

async function checkFilteredCounts({ child, find }) {
    const select = async (field, value) => {
        const menu = find(`#${field}-filter`);
        chooseOption(menu, value);
        await Promise.resolve();
    };
    await select("host", "local");
    requireStatusCounts(find, [1, 2, 0, 0]);
    await select("project", "project:fixture");
    requireStatusCounts(find, [0, 2, 0, 0]);
    find("#filter-toggle").click();
    const search = find("#search");
    await until(() => child.document.activeElement === search, "search did not receive focus");
    search.value = "夹具会话 4";
    search.dispatchEvent(new child.Event("input", { bubbles: true }));
    requireStatusCounts(find, [0, 0, 0, 0]);
    find("#search-all-projects").click();
    requireInBrowser(search.value === "夹具会话 4", "widening search lost the query");
    requireStatusCounts(find, [1, 0, 0, 0]);
    await until(
        () => find("#count").dataset.count === "1" && find("#count").dataset.total === "3",
        "wrong search total",
    );
    find("#filter-toggle").click();
    await select("host", "host:remote-ssh:fixture");
    requireStatusCounts(find, [0, 0, 0, 1]);
    await select("history", "cached");
    requireStatusCounts(find, [1, 0, 0, 0]);
    await select("history", "active");
    await select("host", "all");
    requireStatusCounts(find, [1, 2, 0, 1]);
    requireInBrowser(!find("#column-in_progress"), "a filter restored the hidden column");
}

async function checkVisibilityPersistence(frame, { find }, hidden) {
    const oldToggle = find("#in-progress-visibility");
    frame.contentWindow.location.reload();
    await until(
        () => find("#in-progress-visibility") !== oldToggle && hidden() && find("#column-review"),
        "reload lost hidden state",
    );
    const replacement = frame.cloneNode();
    frame.replaceWith(replacement);
    const reopened = pageControls(replacement).find;
    const toggle = await until(
        () => reopened("#column-review") && reopened("#in-progress-visibility"),
        "reopened board did not mount",
    );
    requireInBrowser(!reopened("#column-in_progress"), "reopen lost hidden state");
    requireInBrowser(
        reopened("#language-filter").dataset.value === "zh-CN" &&
            toggle.textContent === "显示进行中",
        "reopen lost language or visibility",
    );
    chooseOption(reopened("#language-filter"), "en-US");
    await until(() => reopened(".board-page").lang === "en-US", "English choice ignored on reopen");
    requireInBrowser(
        toggle.textContent === "Show sessions in progress",
        "English hidden action missing",
    );
    chooseOption(reopened("#language-filter"), "auto");
    await until(() => reopened("#language-filter").dataset.value === "auto", "follow failed");
    const child = replacement.contentWindow;
    for (const [language, expected] of [
        ["en-GB", "en-US"],
        ["zh-SG", "zh-CN"],
    ]) {
        Object.defineProperty(child.navigator, "language", { configurable: true, value: language });
        child.dispatchEvent(new child.Event("languagechange"));
        await until(() => reopened(".board-page").lang === expected, "browser change ignored");
    }
    localStorage.setItem("codex-enhancer.language", "en-US");
    await until(
        () => reopened(".board-page").lang === "en-US",
        "preference from another tab ignored",
    );
    localStorage.removeItem("codex-enhancer.language");
    await until(
        () => reopened(".board-page").lang === "zh-CN",
        "deleting preference lost system language",
    );
    requireStatusCounts(reopened, [1, 2, 0, 1]);
    reopened("#view-open").click();
    toggle.focus();
    toggle.click();
    const column = reopened("#column-in_progress");
    requireInBrowser(
        replacement.contentDocument.activeElement === reopened("#view-open") &&
            column.querySelectorAll(".card").length === 1 &&
            column.textContent.includes("夹具会话 4"),
        "restore lost focus or showed stale placement",
    );
    requireInBrowser(
        column.querySelector(".running-ring") &&
            !reopened(".column:not(.in_progress) .running-ring"),
        "restoring the column lost the running status or marked completed work",
    );
    requireStatusCounts(reopened, [1, 2, 0, 1]);
    requireInBrowser(
        reopened('#jump button[data-state="in_progress"]'),
        "restored jump is missing",
    );
    reopened("#view-open").click();
    toggle.click();
    replacement.src = "/blocked-storage";
    await until(
        () => reopened("#column-in_progress") && reopened("#in-progress-visibility") !== toggle,
        "default visibility was not restored with storage blocked",
    );
    for (const choice of ["zh-CN", "en-US", "auto"]) {
        chooseOption(reopened("#language-filter"), choice);
        await until(
            () => reopened("#language-filter").dataset.value === choice,
            "blocked storage prevented language selection",
        );
    }
    reopened("#view-open").click();
    reopened("#in-progress-visibility").click();
    requireInBrowser(!reopened("#column-in_progress"), "storage failure prevented toggle");
    reopened("#view-open").click();
    reopened("#in-progress-visibility").click();
    requireInBrowser(reopened("#column-in_progress"), "storage failure prevented restore");
}

async function checkNarrowVisibility(frame, find) {
    const previous = frame.style.width;
    for (const width of [360, 320, 294]) {
        frame.style.width = width + "px";
        const jump = find("#jump");
        await until(
            () => jump.offsetHeight && frame.contentWindow.innerWidth === width,
            "narrow column shortcuts missing",
        );
        requireInBrowser(
            jump.scrollWidth === jump.clientWidth,
            "status counts overflow at " + width,
        );
        const action = find("#view-open");
        action.click();
        const toggle = find("#in-progress-visibility");
        const choices = find("#language-filter");
        await until(
            () => toggle.checkVisibility() && choices.checkVisibility(),
            "visibility or language options missing",
        );
        for (const option of choices.querySelectorAll("[data-option-id]")) {
            const id = option.dataset.optionId;
            requireInBrowser(
                option.closest("[lang]")?.lang === (id === "auto" ? find(".board-page").lang : id),
                "language name has the wrong reading language for " + id,
            );
        }
        for (const control of [toggle, ...choices.querySelectorAll("[data-option-id]")]) {
            const bounds = control.getBoundingClientRect();
            requireInBrowser(
                bounds.width > 0 &&
                    bounds.left >= 0 &&
                    bounds.right <= width &&
                    control.scrollWidth <= control.clientWidth + 1,
                "view action overflow at " + width + " " + control.textContent,
            );
        }
        action.click();
    }
    frame.style.width = previous;
}

async function visibilityFixture() {
    const frame = document.querySelector("iframe");
    const result = document.querySelector("output");
    frame.src = "/board";
    const controls = pageControls(frame);
    const { find, drag } = controls;
    const hidden = () => !!find('#jump span[data-state="in_progress"]');
    try {
        const running = await until(() => find("#column-in_progress"), "default column missing");
        requireInBrowser(running.querySelector(".running-ring"), "running status missing");
        checkScopedBoardStyles(controls);
        requireStatusCounts(find, [1, 1, 0, 0]);
        requireInBrowser(!find("#jump").offsetHeight, "redundant wide status counts");
        requireInBrowser(!find("#count").offsetHeight, "search total outside search");
        const language = find("#language-filter");
        requireInBrowser(language.dataset.value === "auto", "manual language on first load");
        chooseOption(language, "en-US");
        await until(
            () => find(".board-page").lang === "en-US" && language.dataset.value === "en-US",
            "English choice ignored",
        );
        requireInBrowser(
            find("#in-progress-visibility").textContent === "Hide sessions in progress",
            "English action missing",
        );
        requireInBrowser(
            [...find("#jump").children].map((item) => item.textContent.trim()).join("|") ===
                "In progress 1|To review 1|Deferred 0|Blocked 0",
            "English counts missing",
        );
        requireInBrowser(
            find("#column-review .column-count").ariaLabel === "1 session" &&
                find("#column-blocked .column-count").ariaLabel === "0 sessions",
            "English plural missing",
        );
        await checkNarrowVisibility(frame, find);
        chooseOption(language, "zh-CN");
        await until(() => find(".board-page").lang === "zh-CN", "Chinese choice ignored");
        requireInBrowser(
            find("#in-progress-visibility").textContent === "隐藏进行中",
            "Chinese action missing",
        );
        requireInBrowser(
            find("#column-in_progress") === running && find("#language-filter") === language,
            "changing language remounted the board or the menu",
        );
        requireInBrowser(
            [...find("#jump").children].map((item) => item.textContent.trim()).join("|") ===
                "进行中 1|待审阅 1|待处理 0|已阻塞 0",
            "Chinese counts missing",
        );
        const width = find("#column-review").offsetWidth;
        const toggle = find("#in-progress-visibility");
        const draggable = find("#column-review .card-title");
        find("#view-open").click();
        drag(draggable, "dragstart");
        toggle.click();
        requireInBrowser(find("#column-in_progress") === running, "toggle interrupted a drag");
        drag(draggable, "dragend");
        find("#view-open").click();
        toggle.click();
        await Promise.resolve();
        requireInBrowser(
            hidden() &&
                !find("#column-in_progress") &&
                !find('#jump button[data-state="in_progress"]') &&
                find("#column-review").offsetWidth > width,
            "hiding did not remove the column and jump or free space",
        );
        requireStatusCounts(find, [1, 1, 0, 0]);
        await until(
            () => find("#count").dataset.count === "2" && find("#count").dataset.total === "2",
            "hiding changed the match total",
        );
        requireInBrowser(
            find("#count").title === "当前主机范围共 2 条",
            "hidden count description incorrect",
        );
        await checkNarrowVisibility(frame, find);
        frame.style.width = "360px";
        await checkHiddenActivity(controls, hidden);
        await checkFilteredCounts(controls);
        await checkVisibilityPersistence(frame, controls, hidden);
        result.textContent = "passed";
    } catch (error) {
        result.textContent = error.message;
    }
}

function visibilityFixturePage(browser) {
    const source = [
        requireInBrowser,
        sleep,
        until,
        pageControls,
        requireStatusCounts,
        checkHiddenActivity,
        checkFilteredCounts,
        choices,
        chooseOption,
        checkVisibilityPersistence,
        checkNarrowVisibility,
        checkScopedBoardStyles,
        visibilityFixture,
    ].join("\n");
    return `<!doctype html><meta charset="utf-8">${browser.waiting}
<iframe style="width:1200px;height:720px;border:0"></iframe><script>${source}\nvisibilityFixture()</script>`;
}

test("standalone board hides the running column while session snapshots and local preference keep updating", async (context) => {
    const browser = browserFixture(context);
    const assets = new URL("../dist/board-assets/", import.meta.url);
    const [board, script] = await Promise.all([
        readFile(new URL("index.html", assets), "utf8"),
        readFile(new URL("board.js", assets)),
    ]);
    const blockedStorage = board.replace(
        '<script src="/board.js"',
        '<script>Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error("blocked"); }</script><script src="/board.js"',
    );
    let stage = 0;
    const writes = [];
    const files = {
        "/": ["text/html; charset=utf-8", visibilityFixturePage(browser)],
        "/board": ["text/html; charset=utf-8", board],
        "/blocked-storage": ["text/html; charset=utf-8", blockedStorage],
        "/board.js": ["text/javascript", script],
    };
    const server = createServer((request, response) => {
        if (request.method !== "GET") writes.push(request.url);
        if (Object.hasOwn(files, request.url)) {
            const [type, content] = files[request.url];
            return response.setHeader("Content-Type", type).end(content);
        }
        if (request.url === "/api/sessions")
            return response
                .setHeader("Content-Type", "application/json")
                .end(JSON.stringify(visibilitySnapshot(stage)));
        if (request.url === "/stage/1" || request.url === "/stage/2") {
            stage = Number(request.url.at(-1));
            return response.end();
        }
        return response.writeHead(404).end();
    });
    await browser.run(server, 16_000);
    assert.deepEqual(writes, []);
});

test("an offline snapshot retires the open editor and preserves its account-bound draft", async (context) => {
    const browser = browserFixture(context);
    const assets = new URL("../dist/board-assets/", import.meta.url);
    const [board, script] = await Promise.all([
        readFile(new URL("index.html", assets), "utf8"),
        readFile(new URL("board.js", assets)),
    ]);
    async function offlineFixture() {
        const frame = document.querySelector("iframe");
        const output = document.querySelector("output");
        frame.src = "/board";
        const { child, find } = pageControls(frame);
        const editNote = () => find('article.card [data-action="edit-note"]');
        try {
            (await until(editNote, "board did not load")).click();
            const input = await until(() => find("#editor[open] #note"), "editor did not open");
            input.value = "离线前的备注草稿";
            input.dispatchEvent(new child.Event("input", { bubbles: true }));
            await fetch("/stage/offline");
            await until(() => !find("article.card"), "offline session was retained", 165);
            requireInBrowser(!find("#editor[open]"), "offline editor stayed visible");
            await fetch("/stage/online");
            (await until(editNote, "reconnected board did not load", 165)).click();
            const reopened = await until(
                () => find("#editor[open] #note"),
                "editor did not reopen",
            );
            requireInBrowser(reopened.value === input.value, "account draft was lost");
            output.textContent = "passed";
        } catch (error) {
            output.textContent = error.message;
        }
    }
    const source = [requireInBrowser, sleep, until, pageControls, offlineFixture].join("\n");
    const home = `<!doctype html><meta charset="utf-8">${browser.waiting}<iframe></iframe>
<script>${source}\nofflineFixture()</script>`;
    const accountScope = "test-account";
    const online = {
        ...visibilitySnapshot(0),
        accountScope,
        sessions: [{ ...initialCard(), accountScope }],
    };
    const offline = {
        offline: true,
        states: {},
        health: { connected: false },
        projectCatalog: { loaded: false, items: [] },
        sessions: [],
    };
    let current = online;
    const writes = [];
    const files = {
        "/": ["text/html", home],
        "/board": ["text/html", board],
        "/board.js": ["text/javascript", script],
    };
    const server = createServer((request, response) => {
        if (request.method !== "GET") writes.push(request.url);
        if (Object.hasOwn(files, request.url)) {
            const [type, content] = files[request.url];
            return response.setHeader("Content-Type", type).end(content);
        }
        if (request.url === "/api/sessions")
            return response
                .setHeader("Content-Type", "application/json")
                .end(JSON.stringify(current));
        if (request.url === "/stage/offline" || request.url === "/stage/online") {
            current = request.url.endsWith("/offline") ? offline : online;
            return response.end();
        }
        return response.writeHead(404).end();
    });
    await browser.run(server, 14_000);
    assert.deepEqual(writes, []);
});

test("a browser board clears sessions when its HTTP listener stops and reopens on the same port", async (context) => {
    const browser = browserFixture(context);
    const assets = new URL("../dist/board-assets/", import.meta.url);
    const [board, script] = await Promise.all([
        readFile(new URL("index.html", assets), "utf8"),
        readFile(new URL("board.js", assets)),
    ]);
    async function verifyListener(control) {
        const frame = document.querySelector("iframe");
        const output = document.querySelector("output");
        frame.src = "/board";
        const { child, find } = pageControls(frame);
        const editNote = () => find('article.card [data-action="edit-note"]');
        try {
            (await until(editNote, "online board did not load")).click();
            const note = await until(() => find("#editor[open] #note"), "editor did not open");
            note.value = "退出服务前的草稿";
            note.dispatchEvent(new child.Event("input", { bubbles: true }));
            requireInBrowser((await fetch(`${control}/stop`)).ok, "listener did not stop");
            await until(
                () => !find("article.card"),
                "stopped listener left an old session visible",
                165,
            );
            requireInBrowser(!find("#editor[open]"), "stopped listener left the editor visible");
            const summary = find("#health-summary");
            for (const [locale, message] of [
                ["en-US", "The local board service is disconnected."],
                ["zh-CN", "本地看板服务未连接"],
            ]) {
                child.localStorage.setItem("codex-enhancer.language", locale);
                child.dispatchEvent(
                    new child.StorageEvent("storage", { key: "codex-enhancer.language" }),
                );
                await until(
                    () => find(".board-page").lang === locale,
                    "offline locale did not change",
                );
                requireInBrowser(
                    find("#health.error") &&
                        !find("article.card") &&
                        find("#health-summary") === summary,
                    "offline status changed",
                );
                requireInBrowser(
                    summary.textContent === message,
                    "offline notice missing in " + locale,
                );
            }
            requireInBrowser((await fetch(`${control}/start`)).ok, "listener did not restart");
            (await until(editNote, "restarted board did not load", 165)).click();
            const reopened = await until(
                () => find("#editor[open] #note"),
                "editor did not reopen",
            );
            requireInBrowser(reopened.value === note.value, "reconnecting lost the account draft");
            output.textContent = "passed";
        } catch (error) {
            output.textContent = error.message;
        }
    }
    const source = [requireInBrowser, sleep, until, pageControls, verifyListener].join("\n");
    const accountScope = "test-account";
    const online = {
        ...visibilitySnapshot(0),
        accountScope,
        sessions: [{ ...initialCard(), accountScope }],
    };
    let boardPort;
    const server = createServer((request, response) => {
        const files = {
            "/": [
                "text/html",
                `<!doctype html><meta charset="utf-8">${browser.waiting}<iframe></iframe>
                <script>${source}\nverifyListener("http://127.0.0.1:${control.address().port}")</script>`,
            ],
            "/board": ["text/html", board],
            "/board.js": ["text/javascript", script],
            "/api/sessions": ["application/json", JSON.stringify(online)],
        };
        if (!Object.hasOwn(files, request.url)) return response.writeHead(404).end();
        const [type, content] = files[request.url];
        return response.setHeader("Content-Type", type).end(content);
    });
    const control = createServer((request, response) => {
        if (request.headers.origin !== `http://127.0.0.1:${boardPort ?? server.address()?.port}`)
            return response.writeHead(403).end();
        response.setHeader("Access-Control-Allow-Origin", request.headers.origin);
        if (request.url === "/stop") {
            boardPort = server.address().port;
            server.close(() => response.end());
            server.closeAllConnections();
        } else if (request.url === "/start") {
            server.listen(boardPort, "127.0.0.1", () => response.end());
        } else response.writeHead(404).end();
    });
    await new Promise((ready, fail) => control.once("error", fail).listen(0, "127.0.0.1", ready));
    context.after(() => new Promise((done) => control.close(done)));
    await browser.run(server, 14_000);
});

test("MCP locale follows host context, preserves manual choice and never calls a tool", (context) =>
    check(context, "mcp-language"));

test("MCP preview respects private and public reply priority and rejects tool errors and empty results", (context) =>
    check(context, "mcp-preview"));
test("dragging the card title suppresses preview and navigation without disabling nearby controls", (context) =>
    check(context, "navigation"));
test("cloud placement supports all four columns without execution authority", (context) =>
    check(context, "cloud-placement"));
test("deferral shows a fresh sticky on drop and opens its editor only on demand", (context) =>
    check(context, "deferral"));
test("session placement updates immediately and reconciles without internal status feedback", (context) =>
    check(context, "placement"));
test("dropping an ineligible card onto deferred leaves the card unchanged", (context) =>
    check(context, "missing-deferred"));
test("unverified Remote Control sessions remain visible without actions after a refresh", (context) =>
    check(context, "remote-control"));
test("the board displays the SSH host and saves a card move on its verified route", (context) =>
    check(context, "remote-ssh"));
test("archive and restore move between the board and history before confirmation and roll back on rejection", (context) =>
    check(context, "archive"));
test("side-chat status expands without opening or moving the main card and clears when idle", (context) =>
    check(context, "side-chat"));
test("project changes appear before acknowledgement and removal resumes the same operation", (context) =>
    check(context, "project-management"));
test("column sorting keeps intra-menu focus and reorders before saving, then rolls back on rejection", (context) =>
    check(context, "sorting"));
test("reply sorting keeps creation order until the whole column has been confirmed", (context) =>
    check(context, "reply-sorting"));
test("opening an old session preserves its position in both creation sort directions", (context) =>
    check(context, "open-creation-order"));
test("recovery archives only its verified target once and shows rejection", (context) =>
    check(context, "archive-recovery"));
test("unconfirmed sessions stay visible without write controls until verified for a column", (context) =>
    check(context, "session-recovery"));

function isolatedWebHost() {
    const card = initialCard();
    const sessions = [card];
    const newSessions = [];
    const cloud = {
        enabled: undefined,
        projects: undefined,
        loading: false,
        issues: [],
        drafts: [],
        projectRequests: [],
    };
    const projects = [];
    const health = { connected: true };
    const account = { scope: "f".repeat(64) };
    const previewReads = [];
    const renames = [];
    let snapshotFailure = false;
    const routes = {
        "/api/info": () => ({ requestToken: "fixture" }),
        "/api/plugin-update": () => ({ available: false }),
        "/api/refresh": () => ({}),
        "/api/sessions": () => {
            if (snapshotFailure) throw new Error("snapshot unavailable");
            return {
                accountScope: account.scope,
                states: { review: "待审阅", in_progress: "进行中" },
                sessions,
                health,
                projectCatalog: { loaded: true, items: projects },
                cloudEnabled: cloud.enabled,
                recoveringSessions: cloud.recovering,
                cloudActiveStatus: cloud.coverage,
                ...(cloud.projects && { cloudProjects: cloud.projects, cloudIssues: cloud.issues }),
                ...(cloud.loading && { cloudLoading: true, cloudIssues: [] }),
            };
        },
        "/api/new": (body) => {
            newSessions.push(body);
            return { ok: true };
        },
        "/api/cloud-new": (body) => {
            cloud.drafts.push(body);
            return true;
        },
        "/api/cloud-project-targets": (body) => cloud.projectRequests.push(body),
        "/api/cloud-project-move": (body) => cloud.projectRequests.push(body),
        "/api/cloud-rename": (body) => {
            const request = Promise.withResolvers();
            renames.push({ ...request, body });
            return request.promise;
        },
        "/api/preview-reply": (body) => {
            requireInBrowser(body.id === card.id, "preview requested another card");
            const request = Promise.withResolvers();
            previewReads.push(request);
            return request.promise;
        },
    };
    const original = window.fetch;
    window.fetch = async (path, options) => {
        if (!Object.hasOwn(routes, path)) return original(path, options);
        const body = options?.body && JSON.parse(options.body);
        const result = routes[path](body);
        if (path === "/api/preview-reply") previewReads.at(-1).signal = options.signal;
        return Response.json(await result);
    };
    return {
        card,
        account,
        health,
        sessions,
        newSessions,
        cloud,
        projects,
        previewReads,
        renames,
        failSnapshots(failing) {
            snapshotFailure = failing;
        },
    };
}

async function boardDefaults(host) {
    const find = (query) => document.querySelector(query);
    host.sessions.push({
        ...host.card,
        id: "remote-card",
        hostId: "remote-ssh:fixture",
        remote: true,
        title: "远程会话",
        projectId: "remote-project",
    });
    await until(
        () => find("#column-review")?.textContent.includes(host.card.title),
        "missing local",
    );
    find("#refresh").click();
    await until(() => find("#column-review")?.textContent.includes("远程会话"), "missing remote");
    requireInBrowser(
        find("#host-filter").dataset.value === "all" &&
            find("#project-filter").dataset.value === "all" &&
            find("#column-review").textContent.includes(host.card.title),
        "board did not open with both hosts",
    );
    find("#new-session").click();
    await until(() => find("#new-target[open]"), "missing target picker");
    requireInBrowser(
        find("#new-host").dataset.value === "local" && find("#new-project").dataset.value === "",
        "new session did not default to the local workspace",
    );
    const project = find("#new-project");
    const hostPicker = find("#new-host");
    project.focus();
    for (const [locale, workspace, action] of [
        ["en-US", "Default workspace on this device", "Open new session"],
        ["zh-CN", "本机默认工作区", "打开新会话"],
        ["en-US", "Default workspace on this device", "Open new session"],
    ]) {
        const key = "codex-enhancer.language";
        localStorage.setItem(key, locale);
        window.dispatchEvent(new StorageEvent("storage", { key }));
        await until(
            () => find(".board-page").lang === locale,
            "session picker language did not change",
        );
        requireInBrowser(
            find("#new-target[open]") &&
                project === document.activeElement &&
                project.dataset.value === "" &&
                hostPicker.dataset.value === "local" &&
                host.newSessions.length === 0 &&
                !find("#new-target-open").disabled,
            "picker lost the selected workspace or opened a session",
        );
        requireInBrowser(
            project.textContent.trim() === workspace &&
                find("#new-target-open").textContent.trim() === action,
            "picker translation missing",
        );
    }
    find("#new-target-open").click();
    await until(() => host.newSessions.length === 1, "missing new session request");
    requireInBrowser(
        Object.keys(host.newSessions[0]).length === 0 &&
            find("#host-filter").dataset.value === "all",
        "local composer inherited a project or changed the list",
    );
    const hostFilter = find("#host-filter");
    await until(
        () => !find("#filters-open").disabled,
        "filters stayed locked after opening composer",
    );
    chooseOption(hostFilter, "local");
    host.card.title = "刷新后的本机会话";
    find("#refresh").click();
    await until(() => find("#column-review").textContent.includes(host.card.title), "no refresh");
    requireInBrowser(
        hostFilter.dataset.value === "local" &&
            !find("#column-review").textContent.includes("远程会话"),
        "refresh discarded the selected host",
    );
}

async function previewLanguage(host, locale, status, label) {
    const find = (query) => document.querySelector(query);
    const node = find("#reply-body");
    const content = find("#reply-text").firstChild;
    const top = node.scrollTop;
    const reads = host.previewReads.length;
    const active = document.activeElement;
    const key = "codex-enhancer.language";
    localStorage.setItem(key, locale);
    window.dispatchEvent(new StorageEvent("storage", { key }));
    await until(() => find(".board-page").lang === locale, "preview language not updated");
    requireInBrowser(
        active === document.activeElement &&
            node === find("#reply-body") &&
            node.scrollTop === top &&
            content === find("#reply-text").firstChild &&
            find("#reply-title").textContent === host.card.title &&
            !host.previewReads.at(-1).signal.aborted &&
            reads === host.previewReads.length,
        "language change reset reply content, focus, scroll or request",
    );
    requireInBrowser(
        find("#reply-status").textContent.trim() === status && node.ariaLabel === label,
        "untranslated preview controls",
    );
}

async function previewLifecycle(host) {
    const find = (query) => document.querySelector(query);
    const title = () => find('button[data-action="preview"]');
    const status = () => find("#reply-status").dataset.replyState;
    const busy = () => find("#reply-body").getAttribute("aria-busy") === "true";
    const action = () => find("#reply-refresh");
    const old = { turnId: "old", html: "<p>过期回执</p>", inProgress: false };
    const empty = { turnId: null, html: null, inProgress: false };
    (await until(title, "missing session")).click();
    const first = await until(() => host.previewReads[0], "missing preview request");
    requireInBrowser(busy() && action().hidden, "pending preview offered an action");
    await previewLanguage(host, "zh-CN", "正在读取回复…", "助手回复正文");
    await previewLanguage(host, "en-US", "Loading reply…", "Assistant reply");
    first.resolve(empty);
    await until(() => !busy() && status() === "empty", "empty result did not settle");
    host.card.previewTurnId = "next";
    find("#refresh").click();
    await until(() => status() === "first" && !action().hidden, "new turn after empty reply lost");
    action().click();
    const retry = await until(() => host.previewReads[1], "missing preview refresh");
    host.card.previewTurnId = "later";
    host.card.title = "更新后的标题";
    find("#refresh").click();
    await until(
        () => find("#reply-title").textContent === host.card.title,
        "snapshot did not arrive",
    );
    requireInBrowser(
        busy() && action().hidden && status() === "loading",
        "snapshot overrode pending preview",
    );
    retry.reject(new Error("connection interrupted"));
    await until(
        () => !busy() && status() === "failed" && !action().hidden,
        "failed preview not retryable",
    );
    requireInBrowser(
        find("#reply-status").classList.contains("error"),
        "failed preview has no error status",
    );
    requireInBrowser(action().textContent.trim() === "Retry", "untranslated retry button");
    action().click();
    const stale = await until(() => host.previewReads[2], "retry was not sent");
    find("#reply-close").click();
    await until(() => find("#reply-reader").hidden, "preview did not close");
    title().click();
    const current = await until(
        () => host.previewReads[3],
        "reopened preview did not request a new result",
    );
    const reply = "<p>当前回执</p>".repeat(55);
    current.resolve({ turnId: "later", html: reply, inProgress: false });
    await until(
        () => !busy() && find("#reply-text").innerHTML === reply,
        "current preview did not settle",
    );
    find("#reply-body").focus();
    find("#reply-body").scrollTop = 96;
    requireInBrowser(find("#reply-body").scrollTop === 96, "reply was not scrollable");
    await previewLanguage(host, "zh-CN", "最近一条完整回复", "助手回复正文");
    await previewLanguage(host, "en-US", "Latest complete reply", "Assistant reply");
    stale.resolve(old);
    await sleep(40);
    requireInBrowser(
        !busy() && find("#reply-text").innerHTML === reply && action().hidden,
        "closed preview overwrote current result",
    );
}

async function previewReadbackAndOpen(host) {
    const find = (query) => document.querySelector(query);
    const status = () => find("#reply-status").dataset.replyState;
    const action = () => find("#reply-refresh");
    const original = window.fetch;
    const jumps = [];
    window.fetch = async (path, options) => {
        if (path !== "/api/open") return original(path, options);
        const request = Promise.withResolvers();
        jumps.push({ ...request, target: JSON.parse(options.body) });
        return request.promise;
    };

    async function openAfterReadback() {
        const open = find("#reply-open");
        open.click();
        open.click();
        const pending = await until(() => jumps[0], "no session navigation");
        requireInBrowser(
            jumps.length === 1 &&
                pending.target.id === host.card.id &&
                !find("#reply-reader").hidden &&
                !!find("#feedback").textContent.trim(),
            "pending session navigation was duplicated or closed the preview",
        );
        pending.resolve(Response.json({ error: "宿主暂不可用" }, { status: 503 }));
        await until(
            () => find(".recent-bubble:popover-open")?.textContent.includes("宿主暂不可用"),
            "missing open error",
        );
        requireInBrowser(!find("#reply-reader").hidden, "failed navigation closed the preview");
        open.click();
        (await until(() => jumps[1], "navigation failed to retry")).resolve(
            Response.json({ ok: true }),
        );
        await until(() => find("#reply-reader").hidden, "confirmed navigation left preview open");
    }

    (await until(() => find('button[data-action="preview"]'), "missing card")).click();
    const preview = await until(() => host.previewReads[0], "missing preview request");
    preview.resolve({ turnId: "current", html: "<p>旧回复</p>", inProgress: true });
    await until(() => status() === "running", "running session lost the previous reply status");
    host.card.previewTurnId = "newer";
    find("#refresh").click();
    await until(
        () => status() === "newer" && !action().hidden,
        "a completed reply did not offer readback",
    );
    host.card.previewTurnId = "current";
    host.card.title = "回退后的目录";
    find("#refresh").click();
    await until(
        () => find("#reply-title").textContent === host.card.title,
        "no refreshed directory",
    );
    requireInBrowser(
        status() === "newer" && !action().hidden && find("#reply-text").textContent === "旧回复",
        "a stale directory removed the newer reply offer",
    );
    await previewLanguage(
        host,
        "en-US",
        "A new reply is ready. You’re reading the previous one.",
        "Assistant reply",
    );
    requireInBrowser(action().textContent.trim() === "View new reply", "untranslated readback");
    await openAfterReadback();
}

async function installLifecycle() {
    const install = await until(
        () => document.querySelector("#install-app"),
        "missing top-level install control",
    );
    const pending = Promise.withResolvers();
    let calls = 0;
    function offer() {
        const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
            prompt: async () => {
                calls++;
            },
            userChoice: pending.promise,
        });
        window.dispatchEvent(event);
        requireInBrowser(event.defaultPrevented, "install prompt was not claimed");
    }
    requireInBrowser(install.hidden, "installation offered without a browser event");
    offer();
    await until(() => !install.hidden, "browser install offer was not displayed");
    install.click();
    install.click();
    await until(
        () => install.hidden,
        "install event remained available while user choice was pending",
    );
    requireInBrowser(calls === 1, "install event was consumed more than once");
    pending.resolve({ outcome: "dismissed" });
    await sleep(40);
    requireInBrowser(install.hidden, "dismissal reused an already consumed install event");
    offer();
    await until(() => !install.hidden, "second independent offer was not displayed");
    window.dispatchEvent(new Event("appinstalled"));
    await until(() => install.hidden, "installation notification did not clear the offer");
    install.click();
    requireInBrowser(calls === 1, "installed client reused an invalid offer");
}

async function cardBindings(host) {
    const find = (selector) => document.querySelector(selector);
    const title = await until(() => find('[data-action="preview"]'), "session card missing");
    const card = title.closest(".card");
    requireInBrowser(!card.querySelector(".project-tag"), "made up a project for daily work");
    const trigger = chooseCardCommand(card, "session-info");
    const dialog = await until(() => card.querySelector(".session-info[open]"), "info missing");
    dialog.close();
    await until(() => document.activeElement === trigger, "info lost card focus");
    await sleep(30);
    requireInBrowser(!host.previewReads.length, "a protected click read the session");
    title.focus();
    card.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    const preview = await until(() => host.previewReads[0], "background click did not read");
    requireInBrowser(
        host.previewReads.length === 1 && document.activeElement === title,
        "the pointer read duplicated the request or stole focus",
    );
    preview.resolve({ turnId: null, html: null, inProgress: false });
    find("#reply-close").click();
    await until(() => find("#reply-reader").hidden, "preview did not close");
    title.click();
    await until(
        () => document.activeElement === find("#reply-close") && host.previewReads.length === 2,
        "keyboard click did not move focus into the preview",
    );
    host.previewReads[1].resolve({ turnId: null, html: null, inProgress: false });
    find("#reply-close").click();

    requireInBrowser(!find('[data-action="todo-edit"]'), "draft editor rebounded to a session");
}

function isolatedWebCheck(context, scenario, ...args) {
    return webScenarioCheck(context, scenario, [], ...args);
}

async function webScenarioCheck(context, scenario, helpers, ...args) {
    const browser = browserFixture(context);
    const assets = new URL("../dist/board-assets/", import.meta.url);
    const [board, script, worker] = await Promise.all([
        readFile(new URL("index.html", assets), "utf8"),
        readFile(new URL("board.js", assets)),
        readFile(new URL("sw.js", assets)),
    ]);
    const setup = `
        ${[requireInBrowser, initialCard, until, sleep, isolatedWebHost, chooseCardCommand, choices, chooseOption, choiceValues, ...helpers, scenario].join("\n")}
        const host = isolatedWebHost();
        addEventListener("DOMContentLoaded", () => ${scenario.name}(host, ...${JSON.stringify(args)}).then(
            () => document.querySelector("output").textContent = "passed",
            (cause) => document.querySelector("output").textContent = cause.message,
        ));
    `;
    const fixture = board.replace("<body>", `<body>${browser.waiting}<script>${setup}</script>`);
    const server = createServer((request, response) => {
        if (request.url === "/")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(fixture);
        if (request.url === "/board.js")
            return response.setHeader("Content-Type", "text/javascript").end(script);
        if (request.url === "/sw.js")
            return response.setHeader("Content-Type", "text/javascript").end(worker);
        return response.writeHead(404).end();
    });
    await browser.run(server, 12000);
}

test("board searches count visible session summaries once within the active scope", (context) =>
    desktopBoardCheck(context, summarySearch, guidanceHelpers));

test("empty board actions preserve other filters, focus and hidden running intent", (context) =>
    desktopBoardCheck(context, emptyDestinations, guidanceHelpers));

test("empty board distinguishes pending reads and failures within the selected source", (context) =>
    desktopBoardCheck(context, unavailableBoard, guidanceHelpers));

test("loading project directories cannot widen scope or announce project removal", (context) =>
    desktopBoardCheck(context, transientProjects, guidanceHelpers));

test("matches arriving on an empty board preserve keyboard focus without taking it", (context) =>
    desktopBoardCheck(context, incomingMatch, guidanceHelpers));

test("connection details prioritize current failures on open and preserve positions until closed", (context) =>
    desktopBoardCheck(context, hostDetails, guidanceHelpers));

test("connection details identify the selected owner and open the relevant failing source", (context) =>
    desktopBoardCheck(context, scopedConnection, guidanceHelpers));

test("connection rechecks retain focus and surface failure inside the active dialog without syncing history", (context) =>
    desktopBoardCheck(context, connectionChecks, guidanceHelpers));

test("plugin feedback keeps one in-flight update and translates the same receipt", (context) =>
    desktopBoardCheck(context, pluginFeedback, guidanceHelpers));

test("board help explains the four states without moving its trigger, fetching or resetting search", (context) =>
    desktopBoardCheck(context, boardHelp, guidanceHelpers));

test("Work keeps sync counts visible, discloses coverage on demand and always explains pauses", (context) =>
    desktopBoardCheck(context, lastSync, guidanceHelpers));

test("sticky polish settings are lazy, per account, and preserve an unavailable selection", (context) =>
    desktopBoardCheck(context, polishSettings, [], 14000, "acceptance/board-title-entry.mjs"));

test("AI title suggestions stay editable until explicitly confirmed", (context) =>
    desktopBoardCheck(context, suggestedTitles, [], 14000, "acceptance/board-title-entry.mjs"));

async function desktopBoardCheck(
    context,
    fixture,
    helpers,
    budget,
    entry = "src/ui/entry/desktop/mount.ts",
) {
    const browser = browserFixture(context);
    const built = await build({
        configFile: fileURLToPath(
            new URL("../src/ui/entry/desktop/vite.config.mts", import.meta.url),
        ),
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        logLevel: "error",
        build: {
            write: false,
            lib: { entry, formats: ["es"] },
        },
    });
    const { output } = [built].flat().at(-1);
    const script = output.find((entry) => entry.type === "chunk").code;
    const source = [
        requireInBrowser,
        initialCard,
        until,
        sleep,
        isolatedWebHost,
        choices,
        chooseOption,
        choiceValues,
        ...helpers,
        fixture,
    ].join("\n");
    const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">${browser.waiting}<main></main>
<script type="module">
${source}
import("/desktop-board.js").then((board) => ${fixture.name}(board.mountEnhancerBoard, board.connectRecentResults)).then(
    () => document.querySelector("output").textContent = "passed",
    (cause) => document.querySelector("output").textContent = cause.message,
);
</script>`;
    const server = createServer((request, response) => {
        if (request.url === "/")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(html);
        if (request.url === "/desktop-board.js")
            return response.setHeader("Content-Type", "text/javascript").end(script);
        return response.writeHead(404).end();
    });
    await browser.run(server, budget);
}

for (const [name, fixture] of [
    ["sticky edits preserve note drafts, focus and tone", stickyEdits],
    ["sticky failures reconcile receipts and block stale saves", stickyRecovery],
    ["sticky Work metadata stays separate from automatic placement", stickyWork],
])
    test(name, (context) => desktopBoardCheck(context, fixture, [stickyBoard], 14000));

async function pendingEditFixture(mount) {
    const card = { ...initialCard(), accountScope: "d".repeat(64) };
    const writes = [];
    const panel = document.querySelector("main");
    const request = async (path, body) => {
        if (path === "/api/state") {
            const pending = Promise.withResolvers();
            writes.push({ body, ...pending });
            return pending.promise;
        }
        if (path === "/api/sessions")
            return {
                accountScope: card.accountScope,
                states: { review: "待审阅", deferred: "待处理" },
                sessions: [{ ...card }],
                health: { connected: true, nativeVerified: true },
                projectCatalog: { loaded: true, items: [] },
            };
        return {};
    };
    const unmount = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const open = async () => {
        (await until(() => find('[data-action="edit-note"]:enabled'), "note missing")).click();
        return until(() => find("#editor[open] #note"), "editor missing");
    };
    try {
        const note = await open();
        note.value = "等待回执的编辑";
        note.dispatchEvent(new Event("input", { bubbles: true }));
        const dialog = find("#editor");
        find("#save").click();
        find("#edit-form").requestSubmit();
        await until(
            () => writes.length && dialog.ariaBusy === "true",
            "save released the editor before its receipt",
        );
        dialog.requestClose();
        find("#cancel").click();
        const esc = new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
        });
        requireInBrowser(
            !note.dispatchEvent(esc) && dialog.open && note.readOnly && writes.length === 1,
            "cancel or duplicate submit bypassed saving",
        );
        writes[0].reject(Error("故障回执"));
        await until(
            () => find("#notice").textContent.includes("故障回执"),
            "receipt failure missing",
        );
        requireInBrowser(
            dialog.open && !note.readOnly && note.value === "等待回执的编辑",
            "lost failed edit",
        );
        find("#cancel").click();
        requireInBrowser(
            !dialog.open && (await open()).value === card.note,
            "cancel leaked the rejected draft",
        );
        note.value = "仅保存一次";
        note.dispatchEvent(new Event("input", { bubbles: true }));
        find("#save").click();
        await until(
            () => writes.length === 2 && dialog.open,
            "retry did not await its own receipt",
        );
        card.note = writes[1].body.note;
        card.version++;
        writes[1].resolve({ ok: true, session: card });
        await until(() => !dialog.open, "a confirmed save did not release the editor");
        requireInBrowser(
            (await open()).value === "仅保存一次" && writes.length === 2,
            "saved note was replaced",
        );
    } finally {
        unmount();
    }
}

test("desktop editor retains ownership through failure, cancel and a single confirmed save", (context) =>
    desktopBoardCheck(context, pendingEditFixture, []));

async function retiredEditFixture(mount) {
    const card = { ...initialCard(), accountScope: "e".repeat(64) };
    const writes = [];
    const other = { ...card, id: "other", threadId: "other", title: "另一条会话" };
    let online = true;
    const panel = document.querySelector("main");
    const request = async (path) => {
        if (path === "/api/state") {
            const pending = Promise.withResolvers();
            writes.push(pending);
            return pending.promise;
        }
        if (path === "/api/sessions")
            return {
                accountScope: card.accountScope,
                states: { review: "待审阅", deferred: "待处理" },
                sessions: online ? [{ ...card }, other] : [other],
                health: { connected: true, nativeVerified: true },
                projectCatalog: { loaded: true, items: [] },
            };
        return {};
    };
    const unmount = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const row = (record) => find(`article[data-id="${record.id}"]`);
    const edit = async (record, value) => {
        const note = await openRemoteNote(root, () => row(record)?.querySelector(".card-title"));
        const previous = note.value;
        note.value = value;
        note.dispatchEvent(new Event("input", { bubbles: true }));
        return previous;
    };
    try {
        await edit(card, "断开前");
        find("#save").click();
        await until(() => writes[0], "first save missing");
        online = false;
        find("#refresh").click();
        await until(() => !find("#editor[open]") && !row(card), "lost access left a saving editor");
        online = true;
        find("#refresh").click();
        await until(() => row(card), "missing reconnected card");
        requireInBrowser(
            row(card).querySelector('[data-action="edit-note"]').disabled,
            "unconfirmed write allowed a duplicate",
        );
        await edit(other, "恢复后");
        find("#save").click();
        await until(() => writes[1], "second save missing");
        writes[0].reject(Error("迟到的失败"));
        await until(
            () => !row(card)?.querySelector('[data-action="edit-note"]')?.disabled,
            "old write did not settle",
        );
        requireInBrowser(
            find("#editor").open &&
                find("#note").readOnly &&
                find("#note").value === "恢复后" &&
                !find("#notice").textContent.includes("迟到"),
            "old failure ended a new save",
        );
        writes[1].resolve({ ok: true, session: { ...other, note: "恢复后", version: 4 } });
        await until(() => !find("#editor[open]"), "current receipt did not release the editor");
        requireInBrowser(
            (await edit(card, "重新核对")) === "断开前",
            "disconnect discarded pending content",
        );
    } finally {
        unmount();
    }
}

test("a disconnected editor protects its draft without ending the next active save", (context) =>
    desktopBoardCheck(context, retiredEditFixture, [openRemoteNote]));

async function disconnectedEditorFixture(mount) {
    const host = { hostId: "remote-ssh:fixture", hostLabel: "测试主机" };
    const local = { ...initialCard(), accountScope: "e".repeat(64) };
    const remote = {
        ...local,
        ...host,
        remote: true,
        id: JSON.stringify([host.hostId, local.threadId]),
        title: "远端独有标题",
    };
    let connected = true;
    function snapshot() {
        return {
            accountScope: local.accountScope,
            states: {
                review: "待审阅",
                in_progress: "进行中",
                deferred: "待处理",
                blocked: "已阻塞",
            },
            sessions: connected ? [{ ...remote }, local] : [local],
            health: {
                connected: true,
                nativeVerified: true,
                nativeConnections: true,
                remoteHosts: [host],
                remoteConnections: [{ ...host, connected, scanComplete: connected }],
            },
            projectCatalog: { loaded: true, items: [] },
        };
    }
    const panel = document.querySelector("main");
    const unmount = mount(
        panel,
        async (path) => (path === "/api/sessions" ? snapshot() : {}),
        () => {},
        { open() {}, close() {} },
    );
    const root = panel.firstElementChild.shadowRoot;
    try {
        const title = () =>
            [...root.querySelectorAll(".card-title")].find((item) =>
                item.textContent.includes(remote.title),
            );
        await enterRemoteNote(root, title);
        connected = false;
        root.querySelector("#refresh").click();
        await until(() => !title(), "offline remote card remained visible");
        requireInBrowser(
            !root.querySelector("#editor[open]"),
            "offline editor still accepts changes",
        );
        requireInBrowser(
            root.querySelector(".card-title")?.textContent.includes(local.title),
            "lost local session",
        );
        connected = true;
        root.querySelector("#refresh").click();
        const field = await openRemoteNote(root, title);
        requireInBrowser(field.value === "断线前的备注", "lost unsent remote note");
        remote.accessId = "replacement";
        root.querySelector("#refresh").click();
        await until(
            () => !root.querySelector("#editor[open]"),
            "same-ID reconnection retained old editor",
        );
        requireInBrowser(
            !root.querySelector("#note").value && !root.querySelector("#notice").textContent,
            "hidden editor retained data in revoked DOM",
        );
        const localTitle = () =>
            [...root.querySelectorAll(".card-title")].find((item) =>
                item.textContent.includes(local.title),
            );
        await enterRemoteNote(root, localTitle);
        connected = false;
        root.querySelector("#refresh").click();
        await until(() => !title(), "remote did not disconnect");
        requireInBrowser(
            root.querySelector("#editor[open] #note")?.value === "断线前的备注",
            "neighbor withdrawal disrupted the active editor",
        );
    } finally {
        unmount();
    }
}

async function openRemoteNote(root, title) {
    const card = await until(title, "SSH card missing");
    card.closest("article").querySelector('[data-action="edit-note"]').click();
    return until(() => root.querySelector("#editor[open] #note"), "editor missing");
}

async function enterRemoteNote(root, title) {
    const field = await openRemoteNote(root, title);
    field.value = "断线前的备注";
    field.dispatchEvent(new Event("input", { bubbles: true }));
}

test("one offline host closes only its editor and retains the unsent note", (context) =>
    desktopBoardCheck(context, disconnectedEditorFixture, [openRemoteNote, enterRemoteNote]));

function recoveryHost() {
    const pending = Promise.withResolvers();
    const healthy = initialCard();
    const id = crypto.randomUUID();
    const waiting = { ...healthy, id, threadId: id, title: "恢复目标" };
    const snapshot = {
        states: { review: "待审阅", in_progress: "进行中", deferred: "待处理", blocked: "已阻塞" },
        health: { connected: true, nativeVerified: true },
        sessions: [healthy],
        recoveringSessions: [
            {
                id: waiting.id,
                threadId: waiting.id,
                retryAt: Date.now() / 1000 + 30,
                title: waiting.title,
                hostId: "local",
                hostLabel: "本机",
                reason: "会话执行状态待核对",
                lastState: "blocked",
                confirmedAt: 200,
            },
        ],
        archivedSessions: [],
        projectCatalog: { loaded: true, items: [] },
    };
    let attempts = 0;
    const request = async (path) => {
        if (path === "/api/sessions") return structuredClone(snapshot);
        if (path === "/api/plugin-update") return { available: false };
        if (path === "/api/archive-batches") return { batches: [] };
        requireInBrowser(path === "/api/refresh", "unexpected request during retry");
        attempts++;
        if (attempts === 1) return pending.promise;
        snapshot.recoveringSessions = [];
        snapshot.sessions.push(waiting);
        return structuredClone(snapshot);
    };
    return { request, pending, id, attempts: () => attempts };
}

async function retryRecoveryFixture(mount) {
    const { request, pending, id, attempts } = recoveryHost();
    const panel = document.querySelector("main");
    const unmount = mount(panel, request, () => {}, { close() {}, open() {} });
    const root = panel.firstElementChild.shadowRoot;
    try {
        const section = await until(() => root.querySelector(".session-summary"), "missing title");
        root.querySelector("#unplaced-summary").click();
        requireInBrowser(
            section.checkVisibility() &&
                !section.textContent.includes(id) &&
                !/自动重试|会话 ID|核对会话|上次确认/.test(section.textContent) &&
                !root.querySelector("#session-recovery,#session-scan"),
            "a presentation-only row leaked diagnostic details",
        );
        const button = root.querySelector("#refresh");
        button.click();
        await until(() => button.ariaDisabled === "true", "refresh showed no progress");
        requireInBrowser(
            root.querySelector('article.card [data-action="edit-note"]:enabled'),
            "healthy session locked",
        );
        button.click();
        requireInBrowser(attempts() === 1, "repeated click sent another retry");
        pending.reject(new Error("重新读取失败"));
        await until(
            () =>
                !button.disabled &&
                root.querySelector(".recent-bubble:popover-open [role=alert] .recent-reason"),
            "retry failure was silent",
        );
        requireInBrowser(
            section.isConnected && section.textContent.includes("恢复目标"),
            "history vanished",
        );
        button.click();
        await until(
            () =>
                !root.querySelector(".session-summary") &&
                root.querySelector("#column-review").textContent.includes("恢复目标"),
            "verified session not restored",
        );
        requireInBrowser(attempts() === 2, "wrong retry count");
    } finally {
        pending.resolve();
        unmount();
    }
}

test("refresh reports a failure while incomplete and healthy sessions remain visible", (context) =>
    desktopBoardCheck(context, retryRecoveryFixture, [recoveryHost]));

async function cloudArchiveReturnFixture(mount) {
    const archived = ["cached", "confirmed"].map((kind) => ({
        ...initialCard(),
        id: `cloud-${kind}`,
        threadId: crypto.randomUUID(),
        hostId: undefined,
        title: `Archived ${kind} ${"Session".repeat(18)}`,
        updatedAt: 20,
        source: "cloud",
        cloudSource: "work",
        archived: true,
        canOpen: true,
        canRestore: true,
        ...(kind === "cached" && {
            presence: "cachedUnknown",
            catalogCurrent: false,
            readOnly: true,
            canRestore: false,
            checkedAt: 90,
        }),
        ...(kind === "confirmed" && { archiveConfirmedAt: 80 }),
    }));
    let snapshot = {
        accountScope: "a".repeat(64),
        states: {},
        sessions: [],
        archivedSessions: [],
        health: {},
        projectCatalog: { loaded: true, items: [] },
    };
    const panel = document.querySelector("main");
    const opens = [];
    const transcripts = [];
    const head = Promise.withResolvers();
    const tail = Promise.withResolvers();
    const reads = [];
    const unmount = mount(
        panel,
        async (path, body) => {
            if (path === "/api/cloud-archive-page") {
                reads.push(body);
                await (body.next ? tail : head).promise;
            }
            if (path === "/api/archive-read") {
                const pending = Promise.withResolvers();
                transcripts.push({ id: body.id, ...pending });
                return pending.promise;
            }
            return snapshot;
        },
        () => {},
        {
            async open(id) {
                opens.push(id);
                return true;
            },
            close() {},
        },
    );
    const root = panel.firstElementChild.shadowRoot;
    const openHistory = await until(
        () => root.querySelector("#archive-history-open"),
        "archive history control missing",
    );
    const history = root.querySelector(".archive-history");
    const back = () => history.querySelector('[data-action="back"]');
    requireInBrowser(!reads.length, "the archive head was requested before opening history");
    openHistory.click();
    requireInBrowser(
        history.open && !reads.length,
        "history requested archives before confirming the workspace",
    );
    snapshot = {
        ...snapshot,
        cloudEnabled: true,
        cloudLoading: true,
        cloudArchiveStatus: "loading",
    };
    root.querySelector("#refresh").click();
    await until(
        () => reads.length === 1 && history.querySelector('[data-archive-empty="loading"]'),
        "the open archive did not start reading when the workspace was confirmed",
    );
    requireInBrowser(
        reads[0].accountScope === snapshot.accountScope && reads[0].next === false,
        "archive read used the wrong workspace or did not start at the first page",
    );
    snapshot = { ...snapshot, archivedSessions: archived.slice(0, 1), cloudArchiveStatus: "more" };
    head.resolve();
    let search = history.querySelector("input");
    search.value = "Archived cached";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const cached = () =>
        history.querySelector('[data-archive-id="cloud-cached"] [data-side-chat-focus]');
    const cachedButton = await until(cached, "cached Work row missing");
    const cachedRow = cachedButton.closest("[data-archive-id]");
    await verifyArchiveSearchLanguage({ root, history, search, cachedButton, reads });
    requireInBrowser(
        !cachedButton.disabled &&
            cachedRow.querySelector('[data-action="restore"]').disabled &&
            cachedRow.dataset.presence === "cachedUnknown",
        "cached archived Work lost its read-only open action or its status",
    );
    cachedButton.click();
    requireInBrowser(
        history.open && transcripts[0]?.id === "cloud-cached",
        "cached Work did not open for reading",
    );
    transcripts[0].reject(new Error("App 无法读取该会话"));
    await until(
        () =>
            history.open &&
            history.querySelector(".archive-feedback").textContent.includes("App 无法读取"),
        "the reader did not show the App failure",
    );
    back().click();
    await until(
        () => root.activeElement === cached(),
        "return did not restore focus to cached Work",
    );
    search = history.querySelector("input");
    requireInBrowser(
        search.value === "Archived cached" && root.activeElement === cached(),
        "search or focus was lost",
    );
    search.value = "Archived confirmed";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const more = await until(
        () =>
            history.querySelector('[data-archive-empty="partialSearch"]') &&
            history.querySelector('[data-action="more"]'),
        "partial archive search treated the first page as the full history",
    );
    more.focus();
    more.click();
    await until(() => more.disabled && reads.length === 2, "more archives were not requested");
    requireInBrowser(
        reads[1].accountScope === snapshot.accountScope && reads[1].next === true,
        "reading the next archive page lost the workspace or page selection",
    );
    snapshot = { ...snapshot, archivedSessions: archived, cloudArchiveStatus: "complete" };
    tail.resolve();
    const confirmed = () =>
        history.querySelector('[data-archive-id="cloud-confirmed"] [data-side-chat-focus]');
    const olderWork = await until(
        () => !more.isConnected && root.activeElement === search && confirmed(),
        "older archived Work row missing or search lost keyboard focus",
    );
    olderWork.click();
    requireInBrowser(
        history.open && transcripts[1]?.id === "cloud-confirmed",
        "Work did not open for reading",
    );
    transcripts[1].resolve({
        turns: [
            {
                id: "prompt",
                messages: [
                    { id: "input", role: "userMessage", text: "归档问题 {user}" },
                    { id: "reply", role: "agentMessage", text: "Archived answer".repeat(500) },
                ],
            },
        ],
    });
    await until(() => history.textContent.includes("Archived answer"), "Work transcript missing");
    await verifyArchiveReaderLanguage({ root, history, back, transcripts, reads });
    requireInBrowser(
        !history.querySelector("textarea,[contenteditable=true]") && opens.length === 0,
        "archive history mounted a writable conversation",
    );
    back().click();
    await until(
        () => history.open && root.activeElement === confirmed(),
        "closing Work did not restore the archive row",
    );
    search = history.querySelector("input");
    requireInBrowser(
        search.value === "Archived confirmed",
        "closing Work cleared the archive search",
    );
    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await until(
        () =>
            Array.from(
                history.querySelectorAll("[data-archive-id]"),
                (row) => row.dataset.archiveId,
            ).join() === "cloud-confirmed,cloud-cached",
        "the archive history did not show the confirmed Work archive first",
    );
    requireInBrowser(
        confirmed().closest("[data-archive-id]").querySelector('[data-archive-time="confirmed"]') &&
            cached().closest("[data-archive-id]").querySelector('[data-archive-time="unknown"]'),
        "the history did not distinguish confirmed archive timing from older App metadata",
    );
    confirmed().click();
    requireInBrowser(
        history.open && transcripts[2]?.id === "cloud-confirmed",
        "archived Work could not reopen",
    );
    unmount();
    transcripts[2].resolve({ turns: [] });
    requireInBrowser(!history.isConnected, "disposed board restored an old history dialog");
}

async function verifyArchiveSearchLanguage({ root, history, search, cachedButton, reads }) {
    history.style.width = "294px";
    const prior = search.value;
    search.value = "ChatGPT 默认工作区";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    search.focus();
    await sleep(20);
    requireInBrowser(cachedButton.isConnected, "default project did not match");
    for (const [lang, label, open] of [
        ["en-US", "Search archived sessions", "Open"],
        ["zh-CN", "搜索已归档会话", "打开"],
    ]) {
        document.documentElement.lang = lang;
        await until(
            () => root.querySelector(".board-page").lang === lang,
            "history locale not applied",
        );
        requireInBrowser(
            history.open &&
                cachedButton.isConnected &&
                root.activeElement === search &&
                search.value === "ChatGPT 默认工作区" &&
                reads.length === 1,
            "language changed the archived search or fetched another page",
        );
        const restore = history.querySelector('[data-action="restore"]');
        const actionsFit = [cachedButton, restore].every((action) => {
            const text = document.createRange();
            text.selectNodeContents(action);
            return text.getClientRects().length === 1 && action.scrollWidth <= action.clientWidth;
        });
        requireInBrowser(
            history.scrollWidth <= history.clientWidth && actionsFit,
            "narrow archive search clipped or wrapped actions",
        );
        requireInBrowser(
            search.ariaLabel === label && cachedButton.textContent.trim() === open,
            "archive action or accessible name was not translated",
        );
    }
    search.value = prior;
    search.dispatchEvent(new Event("input", { bubbles: true }));
}

async function verifyArchiveReaderLanguage({ root, history, back, transcripts, reads }) {
    const button = back();
    const text = history.querySelector(".archive-transcript");
    history.scrollTop = 48;
    const scroll = history.scrollTop;
    requireInBrowser(scroll > 0, "archive scroll fixture was too short");
    for (const [lang, label, user] of [
        ["en-US", "Back to archived sessions", "You"],
        ["zh-CN", "返回已归档会话", "你"],
    ]) {
        document.documentElement.lang = lang;
        await until(
            () => root.querySelector(".board-page").lang === lang,
            "reader language not updated",
        );
        requireInBrowser(
            history.open &&
                history.scrollTop === scroll &&
                button === back() &&
                root.activeElement === button &&
                text.isConnected &&
                reads.length === 2 &&
                transcripts.length === 2,
            "reader switch changed row, focus, scroll or request count",
        );
        requireInBrowser(
            history.scrollWidth <= history.clientWidth,
            "a long archive title pushed the close control out of view",
        );
        requireInBrowser(
            button.textContent.trim() === label &&
                text.querySelector("strong").textContent === user &&
                text.textContent.includes("归档问题 {user}") &&
                text.textContent.includes("Archived answer".repeat(500)),
            "archive language switch rewrote a conversation or missed its controls",
        );
    }
}

test("archived cloud conversations stay read only and return to the same search and row", (context) =>
    desktopBoardCheck(context, cloudArchiveReturnFixture, [
        verifyArchiveSearchLanguage,
        verifyArchiveReaderLanguage,
    ]));

async function olderCloudSearchFixture(mount) {
    const scope = "a".repeat(64);
    const work = {
        ...initialCard(),
        id: "older-work",
        title: "Older Work sample",
        source: "cloud",
        cloudSource: "work",
        state: null,
        canOpen: true,
    };
    const loaded = { ...work, id: "recent-work", threadId: "recent-work", state: "review" };
    let snapshot = {
        accountScope: scope,
        states: { review: "Review" },
        sessions: [loaded],
        cloudEnabled: true,
        cloudIssues: [],
        cloudActiveStatus: "more",
        health: {},
        projectCatalog: { loaded: true, items: [] },
    };
    const panel = document.querySelector("main");
    const page = Promise.withResolvers();
    const scopes = [];
    const unmount = mount(
        panel,
        async (path, body) => {
            if (path === "/api/cloud-active-page") {
                scopes.push(body.accountScope);
                await page.promise;
            }
            return snapshot;
        },
        () => {},
        { open: async () => true, close() {} },
    );
    const root = panel.firstElementChild.shadowRoot;
    const toggle = await until(
        () => root.querySelector("#filter-toggle"),
        "search control missing",
    );
    const source = await until(() => root.querySelector("#source-filter"), "source filter missing");
    const group = root.querySelector("#unplaced");
    requireInBrowser(!group.open, "overview had an expanded unplaced group");
    toggle.click();
    chooseOption(source, "codex");
    const search = root.querySelector("#search");
    search.value = "Older Work sample";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(35);
    const count = root.querySelector("#count");
    requireInBrowser(
        !root.querySelector("#cloud-active-more") && count.dataset.count === "0" && count.hidden,
        "Codex search offered cloud history",
    );
    chooseOption(source, "work");
    const more = await until(
        () => root.querySelector("#cloud-active-more"),
        "cloud search missed pagination",
    );
    requireInBrowser(
        count.dataset.count === "1" &&
            count.dataset.partial === "true" &&
            !count.hidden &&
            !scopes.length,
        "search treated already read rows as complete or fetched a page while typing",
    );
    async function verifyCount(english, chinese) {
        const requests = scopes.length;
        search.focus();
        search.setSelectionRange(2, 6);
        for (const [lang, label] of [
            ["en-US", english],
            ["zh-CN", chinese],
        ]) {
            document.documentElement.lang = lang;
            await until(
                () => root.querySelector(".board-page").lang === lang,
                "search locale missing",
            );
            requireInBrowser(
                count.isConnected &&
                    root.activeElement === search &&
                    search.value === "Older Work sample" &&
                    search.selectionStart === 2 &&
                    search.selectionEnd === 6 &&
                    scopes.length === requests,
                "search changed or requested history after a locale change",
            );
            requireInBrowser(count.textContent === label, "search count was not translated");
        }
    }
    const verifyPartial = () =>
        verifyCount("1 match in loaded sessions", "已读取的会话中找到 1 条");
    await verifyPartial();
    more.click();
    await until(() => more.disabled && scopes[0] === scope, "search did not request the next page");
    await verifyPartial();
    requireInBrowser(
        more.isConnected && more.disabled && scopes.length === 1,
        "locale change repeated or cancelled a pending page",
    );
    snapshot = { ...snapshot, sessions: [loaded, work], cloudActiveStatus: "complete" };
    page.resolve();
    await until(
        () =>
            group.open &&
            group.querySelector('[data-id="older-work"] .card-title')?.checkVisibility(),
        "older Work was not visible in the existing search",
    );
    requireInBrowser(
        search.value === "Older Work sample" &&
            !more.isConnected &&
            count.dataset.count === "2" &&
            count.dataset.partial === "false" &&
            scopes.length === 1,
        "search state did not survive paging",
    );
    await verifyCount("2 matches", "找到 2 条");
    toggle.click();
    requireInBrowser(!group.open, "leaving search did not restore the unplaced disclosure");
    unmount();
}

test("active cloud search can load older results and reveal unplaced matches", (context) =>
    desktopBoardCheck(context, olderCloudSearchFixture, []));

function recentFixture(mount, connect, states = { review: "待审阅" }) {
    const scope = { value: "first" };
    const receipts = [];
    const writes = [];
    const missingArchives = new Set();
    const archiveLookups = [];
    let observer = new AbortController();
    let notify;
    let enabled = true;
    const primary = { ...initialCard(), title: "迟到确认", canArchive: true };
    const rejected = { ...primary, id: "second", title: "宿主拒绝" };
    const sessions = [primary, rejected];
    function write(path, body) {
        const operation = { path, body, ...Promise.withResolvers() };
        writes.push(operation);
        return operation.promise;
    }
    async function request(path, body) {
        if (path === "/api/sessions")
            return {
                accountScope: scope.value,
                recentResults: enabled,
                states,
                sessions,
                archivedSessions: sessions.filter(
                    ({ id, archived }) => archived && !missingArchives.has(id),
                ),
                cloudEnabled: sessions.some(({ cloudSource }) => cloudSource),
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (
            (path === "/api/archive" || path === "/api/archive-restore") &&
            sessions.some((row) => row.id === body.id && row.cloudSource)
        )
            return write(path, body);
        if (path === "/api/cloud-archive-entry") {
            const lookup = { body, ...Promise.withResolvers() };
            archiveLookups.push(lookup);
            return lookup.promise;
        }
        return {};
    }
    const board = {
        accountScope: () => scope.value,
        watchRecentArchive(listener) {
            notify = () => listener(enabled ? scope.value : undefined);
            notify();
            return () => {};
        },
        requestRecentArchive(path, body, _scope, boardRoute) {
            if (path === "/api/archive-batches")
                return Promise.resolve({ batches: receipts.slice() });
            requireInBrowser(boardRoute === "board-mount", "archive lost its board route");
            return write(path, body);
        },
    };
    const boardRoute = () => "board-mount";
    let recent = connect(board, observer.signal, boardRoute);
    const reconnect = () => {
        observer.abort();
        observer = new AbortController();
        recent = connect(board, observer.signal, boardRoute);
    };
    const panel = document.querySelector("main");
    const open = () => mount(panel, request, () => {}, { open() {}, close() {} }, recent);
    const receipt = (write, status, message) => ({
        id: write.body.attemptId,
        items: [{ id: write.body.id, status, message }],
    });
    const account = (value, usePilot = true) => {
        scope.value = value;
        enabled = usePilot;
        notify();
    };
    return {
        primary,
        rejected,
        sessions,
        receipts,
        writes,
        missingArchives,
        archiveLookups,
        notify: () => notify(),
        reconnect,
        cloudTargets: () => recent.cloudArchiveTargets(scope.value),
        observeCloud: (id, archived, resolution) =>
            recent.observeCloudArchive(scope.value, id, archived, resolution),
        open,
        receipt,
        account,
        find: (selector) => panel.firstElementChild?.shadowRoot.querySelector(selector),
    };
}

async function archivedWhileClosed(host, close) {
    const { find, primary, receipts, notify, receipt, writes } = host;
    const start = await until(
        () => find(`[data-id="${primary.id}"] [data-action="archive"]`),
        "local archive missing",
    );
    start.click();
    start.click();
    const live = await until(() => writes[0], "archive request missing");
    live.resolve({ item: { id: primary.id, status: "pending" } });
    requireInBrowser(
        writes.length === 1 && !find(".recent-row"),
        "pending shown or submitted twice",
    );
    close();
    host.reconnect();
    receipts.push(receipt(live, "verified"));
    primary.archived = true;
    primary.canRestore = true;
    notify();
    await sleep(120);
    notify();
    const reopen = host.open();
    (await until(() => find("#recent-results-open"), "recent entry missing after reopen")).click();
    await until(
        () => find(".recent-row")?.textContent.includes(primary.title),
        "late result missing",
    );
    requireInBrowser(
        !find(".recent-bubble") && !find(".recent-row + .recent-row"),
        "late result replayed or appeared more than once",
    );
    find(".recent-row button").click();
    await until(() => find(".archive-history[open]"), "archive receipt action failed");
    await until(
        () =>
            find(".archive-history[open]").getRootNode().activeElement?.closest("[data-archive-id]")
                ?.dataset.archiveId === primary.id,
        "wrong archived session focused",
    );
    return reopen;
}

async function pilotRestore(host) {
    const { find, primary, writes } = host;
    const row = `[data-archive-id="${primary.id}"]`;
    const restore = find(`${row} [data-action="restore"]`);
    restore.click();
    writes[1].resolve({ restored: false, message: "明确拒绝恢复" });
    const feedback = () => find(".archive-feedback")?.textContent;
    await until(
        () =>
            find('.recent-row[data-result-kind="restore-rejected"]') &&
            feedback()?.includes("明确拒绝恢复"),
        "restore rejection missing inline",
    );
    requireInBrowser(
        !find(".recent-bubble") && !find("#feedback").textContent,
        "inline restore rejection also appeared outside the dialog",
    );
    restore.click();
    Object.assign(primary, { archived: false, archiveRestorePending: true });
    writes[2].resolve({ restored: true, message: "已回活动目录，原分区无法写入" });
    await until(
        () =>
            find('.recent-row[data-result-kind="restore-partial"]') &&
            feedback()?.includes("已回活动目录，原分区无法写入"),
        "partial result missing",
    );
    find(".archive-history").close();
    find("#recent-results-open").click();
    const action = await until(
        () => find(".recent-row button"),
        "partial result missing from list",
    );
    action.click();
    const selector = `[data-id="${primary.id}"]`;
    await until(
        () => find(`${selector} .card-title`)?.matches(":focus"),
        "restore card not focused",
    );
    find(`${selector} [data-action="finish-restore"]`).click();
    primary.archiveRestorePending = false;
    writes[3].resolve({ restored: true });
    await until(() => find('.recent-bubble[data-result-kind="restored"]'), "finish bubble missing");
    await checkArchiveBubbleLanguage(host);
    find(".recent-bubble .quiet").click();
    find("#recent-results-open").click();
    requireInBrowser(
        !find('.recent-row[data-result-kind="restore-partial"]'),
        "finishing restore left an obsolete partial result",
    );
    find("#recent-results-list").hidePopover();
}

async function checkArchiveBubbleLanguage({ find, primary, writes }) {
    const trigger = find("#recent-results-open");
    const bubble = find(".recent-bubble");
    const close = bubble.querySelector(".quiet");
    close.focus();
    for (const [lang, heading, aria] of [
        ["en-US", "Session restored", "Recent results, 1 unread result"],
        ["zh-CN", "会话已恢复", "近期结果，1 条未读"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "archive language not applied");
        requireInBrowser(
            find(".recent-bubble") === bubble &&
                bubble.dataset.resultKind === "restored" &&
                close.matches(":focus") &&
                trigger.ariaLabel === aria &&
                bubble.querySelector("strong").textContent === heading &&
                find(".recent-announcement").textContent.includes(primary.title) &&
                writes.length === 4,
            "archive language switch lost feedback, changed focus, reset unread or repeated a write",
        );
    }
}

async function pilotArchiveOrdering(host) {
    const { find, rejected, primary, writes, receipts, receipt, notify, account } = host;
    find(`[data-id="${rejected.id}"] [data-action="archive"]`).click();
    receipts.push(receipt(writes[4], "rejected", "出现更新的输入"));
    notify();
    await until(
        () => find('.recent-bubble[data-result-kind="archive-rejected"]'),
        "read-first rejection missing",
    );
    writes[4].resolve({ item: receipts.at(-1).items[0] });
    find(`[data-id="${primary.id}"] [data-action="archive"]`).click();
    primary.archived = true;
    writes[5].resolve({ item: { id: primary.id, status: "archived" } });
    await until(
        () => find(".recent-bubble")?.textContent.includes(primary.title),
        "new result did not replace the bubble",
    );
    const trigger = find("#recent-results-open").getBoundingClientRect();
    const bubble = find(".recent-bubble").getBoundingClientRect();
    requireInBrowser(
        bubble.top >= trigger.bottom && Math.abs(bubble.right - trigger.right) < 12,
        "bubble is not positioned beneath the recent results control",
    );
    await checkBubbleLifetime(host);
    find("#recent-results-open").click();
    requireInBrowser(
        find("#recent-results-list").querySelectorAll('[data-result-kind="archive-rejected"]')
            .length === 1,
        "read-first receipt and direct response were both recorded",
    );
    find("#recent-results-list").hidePopover();
    find(`[data-id="${rejected.id}"] [data-action="archive"]`).click();
    account("second");
    writes[6].resolve({ item: { id: rejected.id, status: "rejected" } });
    account("first");
    await sleep(120);
    find("#recent-results-open").click();
    requireInBrowser(!find(".recent-row"), "account switch allowed a stale result back in");
    find("#recent-results-list").hidePopover();
}

async function checkBubbleLifetime({ find }) {
    find(".recent-bubble .quiet").focus();
    await sleep(7100);
    requireInBrowser(find(".recent-bubble"), "success bubble expired while focused");
    find("#recent-results-open").focus();
    await until(
        () => !find(".recent-bubble"),
        "success bubble did not expire after focus left",
        200,
    );
}

async function pilotHistoryLimit(host) {
    const { find, rejected, writes, account } = host;
    const archive = () => find(`[data-id="${rejected.id}"] [data-action="archive"]:enabled`);
    (await until(archive, "archive unavailable for retry check")).click();
    const lost = writes.at(-1);
    lost.reject(new Error("连接暂不可用"));
    await until(
        () => find(".recent-bubble:popover-open [role=alert] .recent-reason"),
        "lost receipt guidance missing",
    );
    requireInBrowser(
        find(".recent-reason").textContent.includes("可用「刷新」核对"),
        "missing refresh instruction",
    );
    find("#refresh").click();
    const retry = await until(
        () => writes.at(-1) !== lost && writes.at(-1),
        "refresh did not reconcile lost request",
    );
    requireInBrowser(
        retry.body.attemptId === lost.body.attemptId,
        "refresh issued a new archive attempt",
    );
    retry.resolve({ item: { id: rejected.id, status: "rejected", message: "将被移出的结果" } });
    for (let index = 1; index <= 20; index++) {
        const attempt = writes.length;
        (await until(archive, "archive did not re-enable after verified refusal")).click();
        const write = await until(() => writes[attempt], "next archive request missing");
        write.resolve({ item: { id: rejected.id, status: "rejected", message: `结果 ${index}` } });
        await until(
            () => find(".recent-row")?.textContent.includes(`结果 ${index}`),
            "archive result missing",
        );
    }
    await until(
        () => find(".recent-row")?.textContent.includes("结果 20"),
        "latest result not retained",
    );
    find("#recent-results-open").click();
    const list = find("#recent-results-list");
    requireInBrowser(
        list.querySelectorAll(".recent-row").length === 20 &&
            !list.textContent.includes("将被移出的结果"),
        "result history did not enforce the capacity",
    );
    account("first", false);
    await until(() => !find("#recent-results-open"), "rollback did not remove recent results");
}

async function locateStackedResult(mount, connect) {
    const host = recentFixture(mount, connect, { in_progress: "进行中", review: "待审阅" });
    const { primary, find, sessions, writes } = host;
    const close = host.open();
    const card = `[data-id="${primary.id}"]`;
    try {
        (
            await until(() => find(`${card} [data-action="archive"]:enabled`), "missing archive")
        ).click();
        const write = await until(() => writes[0], "missing archive request");
        Object.assign(primary, {
            state: "in_progress",
            automaticState: "in_progress",
            canArchive: false,
        });
        for (let i = 0; i < 5; i++) {
            const id = crypto.randomUUID();
            sessions.push({ ...primary, id, threadId: id, createdAt: 1798102800 + i });
        }
        write.resolve({ item: { id: primary.id, status: "rejected", message: "出现更新的输入" } });
        find("#refresh").click();
        await until(() => find(".running-fold") && !find(card), "resumed session not folded");
        find("#recent-results-open").click();
        (await until(() => find(".recent-row button"), "rejection not recorded")).click();
        await until(
            () => find(`${card} .card-title:focus`),
            "locator did not reveal folded target",
        );
        requireInBrowser(find(".running-fold").ariaExpanded === "true", "locator lost expansion");
    } finally {
        close();
    }
}

test("a recent archive rejection can locate a resumed session inside the running stack", (context) =>
    desktopBoardCheck(context, locateStackedResult, [recentFixture]));

async function desktopRecentFixture(mount, connect) {
    const host = recentFixture(mount, connect);
    const close = await archivedWhileClosed(host, host.open());
    await pilotRestore(host);
    await pilotArchiveOrdering(host);
    await pilotHistoryLimit(host);
    close();
}

test("desktop recent results reconcile, deduplicate and stay with the originating account", (context) =>
    desktopBoardCheck(
        context,
        desktopRecentFixture,
        [
            recentFixture,
            archivedWhileClosed,
            pilotRestore,
            checkArchiveBubbleLanguage,
            pilotArchiveOrdering,
            checkBubbleLifetime,
            pilotHistoryLimit,
        ],
        22000,
    ));

async function cloudUndoFixture(mount, connect) {
    const host = recentFixture(mount, connect);
    const { sessions, writes, find, observeCloud, cloudTargets } = host;
    const work = initialCard();
    Object.assign(work, {
        id: "work-undo",
        source: "cloud",
        hostId: undefined,
        cloudSource: "work",
        threadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        cloudArchiveTurn: { snapshot: "summary", version: 0 },
        canArchive: true,
    });
    sessions.push(work);
    const close = host.open();
    const button = () => find('[data-id="work-undo"] [data-action="archive"]:enabled');
    (await until(button, "missing summary archive")).click();
    const first = await until(() => writes[0], "missing archive action");
    first.resolve({ item: { status: "awaiting" } });
    await until(
        () =>
            find(".recent-bubble:popover-open .recent-reason") &&
            cloudTargets().includes(work.threadId),
        "missing pending notice",
    );
    requireInBrowser(
        find(".recent-reason").textContent.includes("待核对"),
        "pending notice missing",
    );
    observeCloud(work.id, false);
    requireInBrowser(
        cloudTargets().includes(work.threadId),
        "stale active list cleared pending archive",
    );
    observeCloud(work.id, false, "settled");
    find("#refresh").click();
    requireInBrowser(
        !cloudTargets().includes(work.threadId),
        "confirmed Undo left a pending result",
    );
    (await until(button, "confirmed Undo did not unlock the card")).click();
    const second = await until(() => writes[1], "new archive blocked after Undo");
    requireInBrowser(
        writes.length === 2 &&
            first.body.attemptId !== second.body.attemptId &&
            !find(".recent-bubble"),
        "replayed the old attempt or invented a success",
    );
    second.resolve({ item: { id: work.id, status: "archived" } });
    close();
}

test("a verified native Undo releases both the pending card and its recent result", (context) =>
    desktopBoardCheck(context, cloudUndoFixture, [recentFixture]));

async function cardFocusUsesRemoteIdentity(host) {
    const find = (selector) => document.querySelector(selector);
    const id = JSON.stringify(['remote-ssh:fixture "[x]\\路径"', host.card.id]);
    Object.assign(host.card, { id, hostId: "remote-ssh:fixture", remote: true });
    const title = () => {
        const card = [...document.querySelectorAll(".card")].find((row) => row.dataset.id === id);
        return card?.querySelector(".card-title");
    };
    (await until(() => find("#refresh"), "missing refresh")).click();
    (await until(title, "missing encoded card ID")).click();
    await until(
        () => document.activeElement === find("#reply-close"),
        "preview did not take focus",
    );
    find("#reply-close").click();
    await until(() => document.activeElement === title(), "preview did not focus the encoded card");

    const editNote = title().closest(".card").querySelector('[data-action="edit-note"]');
    editNote.click();
    await until(
        () => find("#editor[open]")?.contains(document.activeElement),
        "edit did not take focus",
    );
    find("#cancel").click();
    await until(() => document.activeElement === editNote, "editor did not focus the encoded card");

    title().click();
    await until(() => document.activeElement === find("#reply-close"), "preview did not reopen");
    host.sessions.splice(0);
    find("#refresh").click();
    await until(() => !title(), "refresh did not remove the card");
    find("#reply-close").click();
    await until(
        () => document.activeElement === find("#project-filter"),
        "preview lost fallback focus",
    );
}

test("card focus finds encoded host IDs and falls back to the project switcher for a removed card", (context) =>
    isolatedWebCheck(context, cardFocusUsesRemoteIdentity));

async function projectListReadLifetime(_host, staleFirst) {
    const find = (selector) => document.querySelector(selector);
    const manager = () => find("#project-manager");
    const busy = () => manager()?.querySelector("[aria-busy]")?.getAttribute("aria-busy");
    const requests = [];
    const fetch = window.fetch;
    window.fetch = (path, options) => {
        if (path !== "/api/projects") return fetch(path, options);
        const request = Promise.withResolvers();
        requests.push(request);
        return request.promise;
    };
    async function openRead() {
        (await until(() => find("#project-filter:enabled"), "project switcher missing")).click();
        find("#manage-projects").click();
        const request = await until(() => requests.shift(), "project list was not requested");
        await until(() => busy() === "true", "project list did not show loading state");
        return request;
    }
    function result(id) {
        return Response.json({
            enabled: true,
            hosts: [{ id, label: "Fixture host", canCreate: true }],
            items: [],
        });
    }
    const old = await openRead();
    manager().querySelector(".project-manager-header button").click();
    await until(
        () =>
            !manager().open && busy() === "false" && !choices(find("#project-manager-host")).length,
        "project list did not clear",
    );
    const current = await openRead();
    if (staleFirst) {
        old.resolve(result("remote-ssh:expired"));
        await sleep(50);
        requireInBrowser(
            busy() === "true" && !choiceValues(find("#project-manager-host")).length,
            "a closed read replaced the new catalog or cleared its loading state",
        );
    }
    current.resolve(result("local"));
    await until(
        () =>
            busy() === "false" &&
            choiceValues(find("#project-manager-host")).join() === "local" &&
            find("#project-manager-host").dataset.value === "local",
        "the reopened catalog did not settle",
    );
    if (!staleFirst) {
        old.reject(new Error("旧读取失败"));
        await sleep(50);
        requireInBrowser(!manager().querySelector("[role=alert]"), "a closed read showed an error");
    }
}

test("project list ignores success from a closed read while the reopened request waits", (context) =>
    isolatedWebCheck(context, projectListReadLifetime, true));
test("project list ignores failure from a closed read after the reopened request settles", (context) =>
    isolatedWebCheck(context, projectListReadLifetime, false));

test("preview accepts an empty reply, retries failures and ignores closed requests", (context) =>
    webScenarioCheck(context, previewLifecycle, [previewLanguage]));
test("preview keeps the newer reply offer after a stale snapshot and gates session navigation", (context) =>
    webScenarioCheck(context, previewReadbackAndOpen, [previewLanguage]));
test("PWA installation consumes each browser install event once", (context) =>
    isolatedWebCheck(context, installLifecycle));
test("the board opens across hosts and defaults new sessions to the local workspace", (context) =>
    isolatedWebCheck(context, boardDefaults));

async function nativeCloudProjects(host) {
    const find = (selector) => document.querySelector(selector);
    const card = host.card;
    host.cloud.enabled = true;
    host.cloud.projects = [{ id: "g-p-old", title: "原项目" }];
    Object.assign(card, {
        source: "cloud",
        cloudSource: "work",
        cloudProject: "原项目",
        projectId: JSON.stringify(["chatgpt", "g-p-old"]),
        canChangeCloudProject: true,
    });
    find("#refresh").click();
    await until(
        () => find(`article[data-id="${card.id}"]`)?.textContent.includes("原项目"),
        "Work project missing",
    );
    requireInBrowser(
        !find('[data-action="assign-project"], [data-command="assign-project"]') &&
            !host.cloud.projectRequests.length,
        "obsolete capability exposed the unsupported move or prefetched projects",
    );
    requireInBrowser(
        find(`article[data-id="${card.id}"]`).textContent.includes("ChatGPT Work"),
        "Work badge asserted an execution location",
    );
    find("#new-session").click();
    const source = await until(
        () => find("#new-target[open] #new-source"),
        "source picker unavailable",
    );
    chooseOption(source, "work");
    await until(() => source.textContent.includes("ChatGPT Work"), "Work draft label missing");
    requireInBrowser(
        choiceValues(find("#new-project")).includes("g-p-old") &&
            !host.cloud.projectRequests.length,
        "existing Work project was not available locally",
    );
}

test("ChatGPT project browsing and new drafts keep project moves in the native client", (context) =>
    isolatedWebCheck(context, nativeCloudProjects));

async function assignCodexProject(host) {
    const { card, projects } = host;
    const cwd = "/tmp/assigned";
    const projectId = "remote-project";
    const hostId = "remote-ssh:fixture";
    const label = "赋予的项目";
    Object.assign(card, { remote: true, hostId, cwd, projectId: null });
    projects.push({ id: projectId, hostId, label, paths: [cwd], origin: "targetServer" });
    const refresh = () => document.querySelector("#refresh").click();
    const action = () => document.querySelector('[data-command="assign-project"]:enabled');
    const displayed = () => document.querySelector(`article[data-id="${card.id}"]`);
    const writes = [];
    const fetchHost = window.fetch;
    window.fetch = async (path, options) => {
        if (path !== "/api/project/assign") return fetchHost(path, options);
        const pending = Promise.withResolvers();
        writes.push({ ...pending, body: JSON.parse(options.body) });
        return Response.json(await pending.promise);
    };
    refresh();
    await until(() => displayed(), "missing remote card");
    requireInBrowser(!action(), "card without a confirmation opened project assignment");

    async function submit(revision) {
        const previous = writes.length;
        await until(action, "missing confirmed project action");
        chooseCardCommand(displayed(), "assign-project");
        await until(() => document.querySelector("#project-assignment[open]"), "assignment dialog");
        document.querySelector("#assignment-save").click();
        const write = await until(() => writes[previous], "assignment was not dispatched");
        requireInBrowser(
            write.body.id === card.id &&
                write.body.projectId === projectId &&
                write.body.confirmed === true &&
                write.body.revision === revision,
            "assignment lost its confirmation",
        );
        return write;
    }

    card.accessId = "first";
    card.projectAssignmentRevision = "before-reconnect";
    refresh();
    const stale = await submit("before-reconnect");
    await until(() => displayed()?.textContent.includes(label), "missing optimistic assignment");
    card.accessId = "second";
    card.projectAssignmentRevision = "after-reconnect";
    refresh();
    await until(() => !displayed()?.textContent.includes(label), "old assignment covered new card");
    const priorFeedback = document.querySelector("#feedback").textContent;
    stale.resolve({ ok: true });
    await until(action, "old receipt removed the current assignment action");
    await sleep(40);
    requireInBrowser(
        !displayed()?.textContent.includes(label) &&
            document.querySelector("#feedback").textContent === priorFeedback,
        "old receipt restored or reported a retired assignment",
    );
    const fresh = await submit("after-reconnect");
    card.projectId = projectId;
    delete card.projectAssignmentRevision;
    fresh.resolve({ ok: true });
    await until(
        () => displayed()?.textContent.includes(label) && !action(),
        "the current assignment did not reach the card",
    );
}

test("Codex project assignment keeps the original confirmation and discards a retired projection", (context) =>
    isolatedWebCheck(context, assignCodexProject));
test("card background and keyboard title retain distinct focus without a draft editor", (context) =>
    isolatedWebCheck(context, cardBindings));

async function rateLimitedCloudNote(host) {
    Object.assign(host.card, {
        accountScope: host.account.scope,
        source: "cloud",
        cloudSource: "work",
        lifecycleManaged: true,
        canVerifyCloudEdit: true,
        readOnly: true,
    });
    const original = window.fetch;
    let verified = 0;
    let writes = 0;
    window.fetch = (path, options) => {
        if (path === "/api/cloud-verify-edit") {
            verified++;
            return Promise.resolve(Response.json({ error: "App 限流" }, { status: 429 }));
        }
        if (path === "/api/state") writes++;
        return original(path, options);
    };
    const find = (selector) => document.querySelector(selector);
    find("#refresh").click();
    (
        await until(
            () => find('.card [data-action="edit-note"]:enabled'),
            "verification action was unavailable",
        )
    ).click();
    await until(
        () => verified === 1 && document.body.textContent.includes("App 限流"),
        "limit was not reported",
    );
    requireInBrowser(
        !find("#editor[open]") && !find(".card").draggable && writes === 0,
        "a cached card received write controls after verification failed",
    );
}

test("a cached cloud card stays read-only when verification encounters a limit", (context) =>
    isolatedWebCheck(context, rateLimitedCloudNote));

async function confirmedCloudRename(host, receipt) {
    if (receipt !== "disconnected")
        Object.assign(host.card, { titleMissing: true, title: "未命名会话" });
    const original = host.card.title;
    const desired = receipt === "same-name" ? original : "提交的标题";
    const laterDraft = "后来输入的草稿";
    const noteDraft = "尚未提交的备注";
    Object.assign(host.card, {
        accountScope: host.account.scope,
        source: "cloud",
        cloudSource: "work",
        cloudManaged: true,
        canRename: true,
    });
    const find = (selector) => document.querySelector(selector);
    const draftKey = "cloud-note:" + JSON.stringify([host.account.scope, "work", host.card.id]);
    sessionStorage.setItem(draftKey, noteDraft);
    const field = () => find("#editor[open] #cloud-title");
    const save = () => find("#editor[open] #cloud-rename");
    const saved = () => find("#editor[open] #notice").dataset.notice === "titleSaved";
    async function language(locale) {
        const key = "codex-enhancer.language";
        const editor = field();
        const draft = [editor.value, editor.selectionStart, editor.selectionEnd];
        const sent = host.renames.length;
        localStorage.setItem(key, locale);
        window.dispatchEvent(new StorageEvent("storage", { key }));
        await until(() => find(".board-page").lang === locale, "rename language not updated");
        requireInBrowser(
            field() === editor &&
                field().value === draft[0] &&
                field().selectionStart === draft[1] &&
                field().selectionEnd === draft[2] &&
                host.renames.length === sent,
            "language change discarded a rename or sent it twice",
        );
    }
    const input = (node, text) => {
        node.value = text;
        node.dispatchEvent(new Event("input", { bubbles: true }));
    };
    find("#refresh").click();
    await until(() => find(".card .project-tag"), "cloud card did not render");
    chooseCardCommand(find(".card"), "rename");
    await until(field, "title field did not render");
    if (host.card.titleMissing) {
        await language("zh-CN");
        requireInBrowser(
            field().value === "" && field().placeholder === "未命名会话",
            "default became a title draft",
        );
        await language("en-US");
        requireInBrowser(
            field().value === "" && field().placeholder === "Untitled session" && save().disabled,
            "translated placeholder became a draft",
        );
    }
    input(field(), desired);
    requireInBrowser(!find("#editor #note"), "rename editor included unrelated note");
    await until(() => !save().disabled, "rename was unavailable");
    save().click();
    const request = await until(() => host.renames[0], "rename was not sent");
    requireInBrowser(
        request.body.previousTitle === original &&
            request.body.sectionVersion === host.card.sectionVersion,
        "rename lost its confirmed title or card confirmation",
    );
    await language("en-US");
    requireInBrowser(!saved() && field().readOnly, "rename confirmation was bypassed");
    delete host.card.titleMissing;
    Object.assign(host.card, {
        title: desired,
        confirmedCloudTitle: receipt === "disconnected" ? original : null,
        canRename: false,
    });
    if (receipt === "disconnected") request.reject(new Error("App 回执连接已断开"));
    else request.resolve({ status: "pending" });
    await until(() => !field().readOnly, "the title field stayed locked");
    requireInBrowser(!saved(), "editor claimed an unconfirmed title was saved");
    requireInBrowser(field().value === desired, "editor discarded the submitted title");
    if (receipt === "disconnected") input(field(), laterDraft);
    await language("zh-CN");
    requireInBrowser(!saved(), "a language change confirmed an outstanding rename");
    delete host.card.confirmedCloudTitle;
    host.card.canRename = true;
    find("#refresh").click();
    await until(
        () =>
            receipt === "disconnected"
                ? find("#editor #dialog-title").textContent.trim() === desired
                : saved(),
        "editor missed the confirmed title",
    );
    requireInBrowser(
        sessionStorage.getItem(draftKey) === noteDraft,
        "readback replaced the note draft",
    );
    requireInBrowser(host.renames.length === 1, "readback repeated the rename");
    if (receipt === "disconnected") {
        requireInBrowser(field().value === laterDraft, "readback replaced a newer title draft");
        requireInBrowser(!saved() && !save().disabled, "newer draft was treated as saved");
    } else await verifyConfirmedTitle();

    async function verifyConfirmedTitle() {
        requireInBrowser(saved() && save().disabled, "editor did not confirm the saved title");
        const notice = find("#editor[open] #notice");
        requireInBrowser(
            notice.textContent.trim() === "会话标题已保存。",
            "missing Chinese confirmation",
        );
        await language("en-US");
        requireInBrowser(
            saved() &&
                notice.textContent.trim() === "Session title saved." &&
                find("#editor #dialog-title").textContent.trim() === desired &&
                field().value === desired &&
                save().disabled &&
                host.renames.length === 1,
            "existing confirmation did not switch language",
        );
    }
}

for (const receipt of ["pending", "disconnected", "same-name"])
    test(`Work rename with a ${receipt} receipt stays unconfirmed until the title is read back`, (context) =>
        isolatedWebCheck(context, confirmedCloudRename, receipt));

async function sessionLinkCopiesWithoutOpeningCard(host) {
    const localUrl = `codex://threads/${host.card.threadId}`;
    const remoteId = "remote-ssh:fixture";
    const remoteUrl = `${localUrl}?${new URLSearchParams({ hostId: remoteId })}`;
    const remote = {
        ...host.card,
        id: JSON.stringify([remoteId, host.card.threadId]),
        hostId: remoteId,
        remote: true,
        state: null,
        sessionLink: { unavailable: "disconnected" },
    };
    host.card.sessionLink = { url: localUrl };
    host.sessions.push(remote);
    const written = [];
    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
            async writeText(url) {
                if (url === remoteUrl) throw new DOMException("Denied", "NotAllowedError");
                written.push(url);
            },
        },
    });
    const find = (selector) => document.querySelector(selector);
    const localCopy = () => find('#column-review [data-action="copy-session-link"]');
    const remoteCopy = () => find('#unplaced-cards [data-action="copy-session-link"]');
    find("#refresh").click();
    await until(() => localCopy() && remoteCopy(), "copy controls did not render");
    find("#unplaced").open = true;
    requireInBrowser(
        localCopy().nextElementSibling.dataset.action === "archive",
        "copy icon does not precede archive",
    );
    requireInBrowser(
        remoteCopy().disabled && remoteCopy().title === remoteCopy().getAttribute("aria-label"),
        "offline copy control is not disabled",
    );
    const drag = new DragEvent("dragstart", {
        bubbles: true,
        cancelable: true,
        dataTransfer: new DataTransfer(),
    });
    requireInBrowser(!localCopy().dispatchEvent(drag), "copy icon allowed a board drag");
    remoteCopy().click();
    localCopy().click();
    await until(
        () => localCopy().querySelector(".session-link-feedback"),
        "missing successful copy feedback",
    );
    requireInBrowser(
        written.length === 1 && written[0] === localUrl,
        "clipboard did not receive the local link exactly once",
    );
    const switchLocale = async (locale) => {
        const key = "codex-enhancer.language";
        localStorage.setItem(key, locale);
        window.dispatchEvent(new StorageEvent("storage", { key }));
        await until(() => find(".board-page").lang === locale, "language did not update");
    };
    for (const [locale, status, hint] of [
        ["zh-CN", "已复制会话链接", "远程主机已断线"],
        ["en-US", "Session link copied", "The remote host is disconnected"],
    ]) {
        await switchLocale(locale);
        requireInBrowser(
            find("#session-link-status").textContent === status &&
                remoteCopy().title === hint &&
                written.length === 1,
            "copy status stale or repeated clipboard write",
        );
    }

    remote.sessionLink = { url: remoteUrl };
    find("#refresh").click();
    await until(() => !remoteCopy().disabled, "copy control did not recover");
    remoteCopy().focus();
    remoteCopy().click();
    const dialog = find("#session-link-copy");
    const field = await until(
        () => dialog.open && dialog.querySelector("textarea"),
        "missing clipboard fallback",
    );
    requireInBrowser(
        field.value === remoteUrl &&
            field.selectionStart === 0 &&
            field.selectionEnd === remoteUrl.length,
        "remote link is not fully selected",
    );
    await switchLocale("zh-CN");
    requireInBrowser(
        dialog.open &&
            document.activeElement === field &&
            field.value === remoteUrl &&
            field.selectionEnd === remoteUrl.length &&
            field.selectionStart === 0 &&
            written.length === 1 &&
            field.getAttribute("aria-label") === "会话链接",
        "lost manual copy selection",
    );
    dialog.close();
    await until(() => document.activeElement === remoteCopy(), "copy control did not regain focus");
    requireInBrowser(
        host.previewReads.length === 0 && host.sessions.length === 2,
        "copy changed or opened a card",
    );
    remoteCopy().click();
    await until(() => dialog.open, "second copy attempt missing");
    host.sessions.pop();
    find("#refresh").click();
    await until(
        () => !dialog.open && !field.value && !remoteCopy(),
        "withdrawn session retained its copy dialog",
    );
    host.sessions.push(remote);
    find("#refresh").click();
    await until(() => remoteCopy() && !remoteCopy().disabled, "reconnected link missing");
    host.failSnapshots(true);
    find("#refresh").click();
    await until(
        () => localCopy().disabled && remoteCopy().disabled,
        "stale links remained enabled",
    );
}

test("session links copy independently of card actions and offer a selected fallback", (context) =>
    isolatedWebCheck(context, sessionLinkCopiesWithoutOpeningCard));

async function searchableProjectIntent(host) {
    const find = (query) => document.querySelector(query);
    const field = () => find("#project-filter");
    const filter = () => find(".dropdown-panel:popover-open [role=combobox]");
    const refresh = () => document.querySelector("#refresh").click();
    const press = (key, options = {}) =>
        filter().dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }),
        );
    const type = async (value) => {
        filter().value = value;
        filter().dispatchEvent(new InputEvent("input", { bubbles: true }));
        await Promise.resolve();
    };
    const local = { id: "local-match", label: "同名项目", paths: ["/home/local/alpha"] };
    const remote = {
        id: "remote-match",
        label: "同名项目",
        paths: ["/work/remote/beta"],
        remote: true,
        hostId: "remote-ssh:fixture",
        hostLabel: "MacBook Air",
    };
    host.projects.push(local, remote);
    refresh();
    await until(
        () => choiceValues(field()).includes("project:remote-match"),
        "missing remote project",
    );
    field().click();
    await until(() => filter() === document.activeElement, "search did not receive focus");
    await type("同名 This device");
    press("ArrowDown");
    await Promise.resolve();
    const here = choices(field())[0];
    const localSearch = filter();
    requireInBrowser(
        here && choiceValues(field()).join() === "project:local-match",
        "local project did not match host name",
    );
    for (const locale of ["zh-CN", "en-US"]) {
        Object.defineProperty(navigator, "language", { value: locale, configurable: true });
        window.dispatchEvent(new Event("languagechange"));
        await until(() => find(".board-page").lang === locale, "language did not change");
        requireInBrowser(
            filter() === localSearch &&
                localSearch === document.activeElement &&
                localSearch.value === "同名 This device" &&
                choices(field())[0] === here &&
                localSearch.getAttribute("aria-activedescendant") === here.id,
            "changing the host language lost the highlighted local project",
        );
    }
    await type("MacBook Air /work/remote 同名");
    requireInBrowser(
        choiceValues(field()).join() === "project:remote-match",
        "project was not searchable by all facts",
    );
    press("ArrowDown");
    await Promise.resolve();
    const row = choices(field())[0];
    requireInBrowser(
        filter().getAttribute("aria-activedescendant") === row.id &&
            row.getAttribute("aria-selected") === "false" &&
            field().dataset.value === "all",
        "highlight changed selection",
    );
    const search = filter();
    for (const [locale, prompt] of [
        ["zh-CN", "搜索项目、主机或路径"],
        ["en-US", "Search projects, hosts, or paths"],
    ]) {
        Object.defineProperty(navigator, "language", { value: locale, configurable: true });
        window.dispatchEvent(new Event("languagechange"));
        await until(
            () => search.placeholder === prompt,
            "project placeholder did not follow language",
        );
        requireInBrowser(
            search === document.activeElement &&
                search.value === "MacBook Air /work/remote 同名" &&
                search.getAttribute("aria-activedescendant") === row.id &&
                choices(field())[0] === row,
            "language update moved project focus, lost input or changed the active option",
        );
    }
    press("Enter", { isComposing: true });
    requireInBrowser(filter() && field().dataset.value === "all", "IME Enter selected a project");
    host.projects.reverse();
    refresh();
    await sleep(50);
    requireInBrowser(
        filter().getAttribute("aria-activedescendant") === row.id,
        "reordering replaced the highlighted identity",
    );
    host.projects.splice(host.projects.indexOf(remote), 1);
    refresh();
    await until(
        () =>
            !choiceValues(field()).length &&
            filter()?.closest(".dropdown-panel")?.querySelector(".dropdown-empty"),
        "removed project remained in search",
    );
    press("Enter");
    requireInBrowser(
        filter() && field().dataset.value === "all",
        "refresh submitted an invalid or replacement choice",
    );
    await type("/home/local/alpha");
    press("ArrowDown");
    press("Enter", { repeat: true });
    await until(
        () => field().dataset.value === "project:local-match",
        "explicit Enter did not select the focused project",
    );
    requireInBrowser(
        document.activeElement === field() && !filter(),
        "selection did not restore trigger focus",
    );
    field().click();
    await until(filter, "search did not reopen");
    press("Escape");
    requireInBrowser(
        !filter() &&
            document.activeElement === field() &&
            field().dataset.value === "project:local-match",
        "Escape changed the selection or lost focus",
    );
    field().click();
    await until(filter, "picker missing before account switch");
    const old = field();
    host.account.scope = "b".repeat(64);
    host.projects.splice(0);
    refresh();
    await until(
        () => field() !== old && field().dataset.value === "all",
        "account switch retained selection interaction",
    );
    requireInBrowser(
        !old.isConnected && !filter() && !choiceValues(field()).includes("project:local-match"),
        "old account options remained mounted",
    );
}

test("project search keeps identity through refresh, composition and account switch", (context) =>
    isolatedWebCheck(context, searchableProjectIntent));

test("project navigation keeps global attention separate from scoped searches, view settings and visits", (context) =>
    desktopBoardCheck(context, projectNavigation, []));

test("late catalog pages, duplicate labels and withdrawals preserve open project targets", (context) =>
    isolatedWebCheck(context, stableProjectTargets));

test("scoped new sessions never silently substitute another project and withdrawn host options return focus", (context) =>
    isolatedWebCheck(context, scopedNewSession));

async function dropdownResourceLifetime(mount) {
    isolatedWebHost();
    const watched = new Map([
        ["resize", new Set()],
        ["scroll", new Set()],
    ]);
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = (name, listener, options) => {
        watched.get(name)?.add(listener);
        add(name, listener, options);
    };
    window.removeEventListener = (name, listener, options) => {
        watched.get(name)?.delete(listener);
        remove(name, listener, options);
    };
    const request = (path, body) =>
        fetch(path, { body: JSON.stringify(body) }).then((res) => res.json());
    const container = document.querySelector("main");
    const check = (before, change, message) => {
        requireInBrowser(
            [...watched].every(([name, listeners]) => listeners.size === before.get(name) + change),
            message,
        );
    };
    for (let cycle = 0; cycle < 3; cycle++) {
        const unmount = mount(container, request, () => {}, { open: async () => true, close() {} });
        const root = container.firstElementChild.shadowRoot;
        const field = await until(
            () => root.querySelector("#project-filter:enabled"),
            "project picker missing",
        );
        const before = new Map([...watched].map(([name, set]) => [name, set.size]));
        field.click();
        await until(
            () => root.activeElement?.getAttribute("role") === "combobox",
            "focus was not in the shadow root search",
        );
        check(before, 1, "open did not register a single listener pair");
        const other = root.querySelector("#view-open");
        other.focus();
        await until(
            () => !root.querySelector(".dropdown-panel:popover-open"),
            "focus exit left a popover open",
        );
        requireInBrowser(root.activeElement === other, "popover stole new focus");
        check(before, 0, "close leaked a listener");
        field.click();
        await until(
            () => root.querySelector(".dropdown-panel:popover-open"),
            "reopen did not show a popover",
        );
        unmount();
        requireInBrowser(
            !container.firstElementChild && !root.querySelector(".dropdown-panel:popover-open"),
            "unmount retained a panel",
        );
        check(before, 0, "unmount leaked active listeners");
    }
}

test("desktop Shadow DOM dropdowns release listeners on focus exit and repeated unmount", (context) =>
    desktopBoardCheck(context, dropdownResourceLifetime, []));

async function remoteProjectReadLifetime(host) {
    const field = () => document.querySelector("#project-filter");
    const refresh = () => document.querySelector("#refresh").click();
    const hostId = "remote-ssh:project-owner";
    const project = {
        id: "work",
        label: "远程项目 · 资料暂不可读",
        hostId,
        hostLabel: "测试主机",
        remote: true,
        paths: ["/work"],
    };
    const connected = {
        hostId,
        hostLabel: project.hostLabel,
        connected: true,
        catalog: { complete: true },
    };
    host.health.remoteConnections = [connected];
    host.projects.push(project);
    refresh();
    await until(() => choiceValues(field()).includes("project:work"), "remote project missing");
    chooseOption(field(), "project:work");
    await until(() => field().dataset.value === "project:work", "selection did not settle");
    host.health.remoteConnections = [
        { ...connected, connected: false, catalog: { complete: false, error: "断开" } },
    ];
    host.projects.splice(0);
    refresh();
    await until(
        () => field().hasAttribute("data-unavailable"),
        "host loss replaced the selected project",
    );
    requireInBrowser(
        field().dataset.value === "project:work" &&
            choices(field())
                .find((option) => option.dataset.optionId === "project:work")
                ?.getAttribute("aria-disabled") === "true",
        "unavailable project permitted new selection",
    );
    const trigger = field();
    for (const [lang, suffix] of [
        ["en-US", " · Details unavailable"],
        ["zh-CN", " · 资料暂不可读"],
    ]) {
        chooseOption(document.querySelector("#language-filter"), lang);
        await until(
            () => field().textContent.includes(project.label + suffix),
            "project name lost its original suffix",
        );
        requireInBrowser(
            field() === trigger && trigger.dataset.value === "project:work",
            "language change replaced the selected project",
        );
    }
    host.health.remoteConnections = [connected];
    host.projects.push(project);
    refresh();
    await until(
        () => field().dataset.value === "project:work" && !field().hasAttribute("data-unavailable"),
        "confirmed reconnect did not restore project",
    );
}

test("the cross-host project filter retains a temporarily disconnected owner's selection", (context) =>
    isolatedWebCheck(context, remoteProjectReadLifetime));

test("state cards keep work quiet and show only confirmed results or blockers", (context) =>
    desktopBoardCheck(context, stateCards, [...cardHelpers, chooseCardCommand]));

test("running indicators require current execution and preserve title actions and motion across refresh", (context) =>
    desktopBoardCheck(context, runningIndicator, runningHelpers));

test("running stack limits only the visible cards and reveals all search matches", (context) =>
    desktopBoardCheck(context, runningStack, stackHelpers));

test("explicit archive keeps the next review reachable without repeating on held Enter", (context) =>
    desktopBoardCheck(context, continuousReview, reviewHelpers));

test("narrow board keeps the reading column and reveals only intentional search matches", (context) =>
    desktopBoardCheck(context, narrowBoard, queueHelpers));

test("hidden running matches can be revealed for one search without changing the view", (context) =>
    desktopBoardCheck(context, hiddenSearch, queueHelpers));

test("card menus recheck placement, keep focus in the queue and never open the session", (context) =>
    desktopBoardCheck(context, menuPlacement, [...placementHelpers, chooseCardCommand]));

test("moving the fifth card passes focus to the next card in the running stack", (context) =>
    desktopBoardCheck(context, stackPlacement, [...queueHelpers, chooseCardCommand]));

test("a live arrival keeps the current menu stable while permissions and counts change", (context) =>
    desktopBoardCheck(context, quietArrival, arrivalHelpers));

test("rejection preserves the next archive target within a scrolled review column", (context) =>
    desktopBoardCheck(context, reviewRollback, [...reviewHelpers, ...rollbackHelpers]));

async function archiveMotion(mount) {
    const panel = document.querySelector("main");
    panel.style.height = "650px";
    const sessions = Array.from({ length: 7 }, (_, index) => {
        const id = crypto.randomUUID();
        return { ...initialCard(), id, threadId: id, canArchive: true, createdAt: 10 - index };
    });
    const receipt = Promise.withResolvers();
    const calls = [];
    const request = async (path, body) => {
        if (path === "/api/sessions")
            return {
                states: { review: "待审阅" },
                sessions,
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (path === "/api/archive-batches") return { batches: [] };
        if (path === "/api/archive") {
            calls.push(body.id);
            return receipt.promise;
        }
        return {};
    };
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const cards = () => [...root.querySelectorAll("#column-review .card")];
    const animations = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
        const effect = animate.call(this, frames, options);
        if (effect.id.startsWith("session-")) animations.push(effect);
        return effect;
    };
    try {
        await until(() => cards().length === sessions.length, "missing review cards");
        const last = cards().at(-1);
        const list = last.parentElement;
        list.scrollTop = list.scrollHeight;
        const bottom = list.scrollTop;
        requireInBrowser(bottom > 0, "review cards must overflow");
        last.querySelector(".archive-check").click();
        await until(() => cards().length === 6, "archive feedback delayed the change");
        const id = last.dataset.id;
        requireInBrowser(calls.length === 1 && calls[0] === id, "wrong archive request");
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            const departure = animations.find((item) => item.id === "session-archive");
            const layer = departure?.effect.target;
            requireInBrowser(
                layer?.inert &&
                    layer.ariaHidden === "true" &&
                    !layer.textContent &&
                    !layer.children.length &&
                    getComputedStyle(layer).pointerEvents === "none",
                "archive animation retained session content or intercepted input",
            );
            requireInBrowser(
                animations.some((item) => item.id === "session-settle"),
                "adjacent cards jumped instead of settling",
            );
        } else requireInBrowser(!animations.length, "reduced motion ignored");
        receipt.resolve({ item: { id, status: "rejected" } });
        await until(() => cards().length === 7, "archive rejection lost a card");
        for (const effect of animations) if (effect.playState !== "idle") effect.finish();
        requireInBrowser(!root.querySelector(".archive-departure"), "rejected action left a ghost");
        requireInBrowser(
            list.scrollTop === bottom && cards().at(-1).dataset.id === id,
            "restored card is hidden below the user's reading position",
        );
    } finally {
        Element.prototype.animate = animate;
        stop();
    }
}

test("archiving the bottom review card animates its departure and restores rejected placement", (context) =>
    desktopBoardCheck(context, archiveMotion, []));

async function scrollThroughRecovery(mount) {
    const cards = Array.from({ length: 9 }, (_, index) => {
        const id = crypto.randomUUID();
        return { ...initialCard(), id, threadId: id, updatedAt: index, title: `Session ${index}` };
    });
    const panel = document.querySelector("main");
    panel.style.height = "650px";
    let count = cards.length;
    let reads = 0;
    const request = async (path) => {
        if (path === "/api/plugin-update") return { available: false };
        if (path === "/api/archive-batches") return { batches: [] };
        if (path === "/api/sessions") reads++;
        return {
            states: { review: "待审阅" },
            sessions: cards.slice(0, count),
            recoveringSessions: cards
                .slice(count)
                .map((card) => ({ ...card, lastState: "review", reason: "核对中" })),
            health: { connected: true },
            projectCatalog: { loaded: true, items: [] },
        };
    };
    const unmount = mount(panel, request, () => {}, { close() {}, open() {} });
    const root = panel.firstElementChild.shadowRoot;
    const column = () => root.querySelector("#column-review .cards");
    async function display(size) {
        count = size;
        root.getElementById("refresh").click();
        await until(
            () => column()?.querySelectorAll(".card").length === size,
            "review column did not update",
        );
    }
    try {
        await until(() => column()?.querySelectorAll(".card").length === count, "initial cards");
        column().scrollTop = 135;
        requireInBrowser(column().scrollTop === 135, "initial column did not scroll");
        await display(1);
        requireInBrowser(column().scrollTop === 0, "short column did not clamp");
        await display(cards.length);
        requireInBrowser(column().scrollTop === 135, "position lost across recovery");
        const order = [...column().querySelectorAll(".card")].map((card) => card.dataset.id);
        cards.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        const parked = column().scrollTop;
        panel.hidden = true;
        await sleep(0);
        count = 1;
        const before = reads;
        root.querySelector("#refresh").click();
        await until(() => reads > before, "hidden update missing");
        await sleep(0);
        panel.hidden = false;
        column().scrollTop = parked;
        await until(() => column().querySelectorAll(".card").length === 1, "pending recovery");
        cards.push(cards.shift());
        await display(cards.length - 1);
        await display(cards.length);
        requireInBrowser(
            column().scrollTop === 135,
            "position lost after reopening during recovery",
        );
        await display(7);
        column().scrollTop = 70;
        await display(cards.length);
        requireInBrowser(column().scrollTop !== 135, "recovery overrode the user's new position");
    } finally {
        unmount();
    }
}

test("a review column preserves scroll across recovery until the user scrolls", (context) =>
    desktopBoardCheck(context, scrollThroughRecovery, []));

async function explicitSyncFixture(mount) {
    const panel = document.querySelector("main");
    const accountScope = "a".repeat(64);
    const calls = [];
    const view = {
        accountScope,
        cloudEnabled: true,
        states: { review: "待审阅" },
        sessions: [],
        health: {},
        projectCatalog: { loaded: true, items: [] },
    };
    const unmount = mount(
        panel,
        async (path, body) => {
            if (path === "/api/cloud-sync") {
                requireInBrowser(body.accountScope === accountScope, "wrong workspace");
                calls.push(body.mode);
                view.cloudSync = {
                    state: body.mode === "stop" ? "paused" : "running",
                    count: 22,
                    message: body.mode === "stop" ? "已停止" : "项目目录",
                };
            }
            return { ...view };
        },
        () => {},
        { open: async () => true, close() {} },
    );
    try {
        const root = panel.firstElementChild.shadowRoot;
        const button = (mode) =>
            until(
                () => root.querySelector(`[data-sync-action="${mode}"]:not([aria-disabled=true])`),
                "sync action missing: " + mode,
            );
        const start = await button("start");
        requireInBrowser(!start.getClientRects().length, "sync controls crowd the board");
        root.querySelector("#health-more").click();
        requireInBrowser(start.getClientRects().length, "sync controls unreachable");
        requireInBrowser(!calls.length, "mount requested history");
        start.click();
        const stop = await button("stop");
        requireInBrowser(
            root.querySelector("#cloud-sync-status").textContent.includes("22"),
            "no progress",
        );
        stop.click();
        const resume = await button("resume");
        resume.focus();
        document.documentElement.lang = "en-US";
        await until(
            () => root.querySelector(".board-page").lang === "en-US",
            "sync locale missing",
        );
        requireInBrowser(
            resume === (await button("resume")) &&
                root.activeElement === resume &&
                resume.textContent.trim() === "Resume sync" &&
                root
                    .querySelector("#cloud-sync-status")
                    .textContent.includes("22 sessions loaded") &&
                root.querySelector("#health-more").textContent.includes("Sync paused") &&
                calls.join() === "start,stop",
            "switching locale changed the active sync or missed progress",
        );
        root.querySelector("#health-close").click();
        requireInBrowser(
            root.querySelector("#health-more").dataset.syncState === "paused",
            "paused sync missing from header",
        );
        root.querySelector("#health-more").click();
        resume.click();
        await button("stop");
        requireInBrowser(calls.join() === "start,stop,resume", "unexpected sync commands");
    } finally {
        unmount();
    }
}
test("explicit history sync can stop and resume from its visible directory count", (context) =>
    desktopBoardCheck(context, explicitSyncFixture, []));

async function withdrawnPreview(host) {
    const find = (selector) => document.querySelector(selector);
    const card = host.card;
    const neighbor = { ...card, id: "neighbor", title: "仍在线会话" };
    host.sessions.push(neighbor);
    Object.assign(card, {
        title: "远端预览标题",
        hostId: "remote-ssh:fixture",
        remote: true,
        accessId: "first",
    });
    const target = () => find(`[data-id="${card.id}"] .card-title`);
    const refresh = () => find("#refresh").click();
    refresh();
    (
        await until(() => target()?.textContent.includes(card.title) && target(), "remote missing")
    ).click();
    const reply = {
        turnId: "one",
        html: '<a href="https://example.org/">专属正文</a>',
        inProgress: false,
    };
    (await until(() => host.previewReads[0], "missing preview request")).resolve(reply);
    await until(() => find("#reply-text a"), "preview body missing");
    find("#filter-toggle").click();
    const search = find("#search");
    search.value = neighbor.title;
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => !target() && find('[data-id="neighbor"]'), "filter did not hide target");
    card.version++;
    neighbor.title += "筛选后";
    refresh();
    await until(
        () => find('[data-id="neighbor"]').textContent.includes(neighbor.title),
        "filtered reload missing",
    );
    requireInBrowser(find("#reply-text a"), "filtering or an edit withdrew the preview");
    host.sessions.shift();
    refresh();
    await until(() => find("#reply-reader").hidden, "withdrawal left preview visible");
    requireInBrowser(
        !find("#reply-text").textContent &&
            !find("#reply-title").textContent &&
            !find("#reply-text a"),
        "withdrawn preview retained content",
    );
    host.sessions.unshift(card);
    find("#filter-toggle").click();
    refresh();
    (await until(target, "same host could not rejoin")).click();
    const pending = await until(() => host.previewReads[1], "second preview missing");
    card.accessId = "second";
    refresh();
    await until(() => find("#reply-reader").hidden, "new connection retained an old read");
    requireInBrowser(pending.signal?.aborted, "withdrawn preview fetch remained live");
    pending.resolve(reply);
    await sleep(80);
    requireInBrowser(
        !find("#reply-text a") && target() && find('[data-id="neighbor"]'),
        "late preview crossed connection generations",
    );
}

test("a withdrawn host loses reply access even during filtering and same-ID reconnection", (context) =>
    isolatedWebCheck(context, withdrawnPreview));

async function withdrawnHistory(mount) {
    const panel = document.querySelector("main");
    const neighbor = { ...initialCard(), archived: true, title: "本机归档" };
    const remote = {
        ...neighbor,
        title: "远端归档",
        id: "remote",
        hostId: "remote-ssh:fixture",
        remote: true,
        accessId: "first",
    };
    let archivedSessions = [remote, neighbor];
    const reads = [];
    const restores = [];
    const unmount = mount(
        panel,
        async (path) => {
            if (path === "/api/archive-restore") {
                const pending = Promise.withResolvers();
                restores.push(pending);
                return pending.promise;
            }
            if (path === "/api/archive-read") {
                const pending = Promise.withResolvers();
                reads.push(pending);
                return pending.promise;
            }
            return {
                accountScope: "scope",
                states: {},
                sessions: [],
                archivedSessions,
                health: {},
                projectCatalog: { loaded: true, items: [] },
            };
        },
        () => {},
        { open() {}, close() {} },
    );
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const history = () => find(".archive-history");
    const open = () => find('[data-archive-id="remote"] button');
    const refresh = () => find("#refresh").click();
    const reply = {
        turns: [
            { id: "turn", messages: [{ id: "message", role: "agentMessage", text: "旧归档正文" }] },
        ],
    };
    try {
        (await until(() => find("#archive-history-open"), "history missing")).click();
        (await until(open, "remote archive missing")).click();
        (await until(() => reads[0], "archive read missing")).resolve(reply);
        await until(() => history().textContent.includes("旧归档正文"), "archive missing text");
        archivedSessions = [neighbor];
        refresh();
        await until(
            () => history().textContent.includes(neighbor.title),
            "withdrawal failed to restore online history",
        );
        requireInBrowser(
            !history().textContent.includes(remote.title) &&
                !history().textContent.includes("旧归档正文"),
            "archive retained stale content",
        );
        archivedSessions = [remote, neighbor];
        refresh();
        (await until(open, "remote archive did not reconnect")).click();
        const held = await until(() => reads[1], "second archive read missing");
        archivedSessions = [{ ...remote, accessId: "second", canRestore: true }, neighbor];
        refresh();
        await until(open, "new generation did not retire the archive read");
        held.resolve(reply);
        await sleep(80);
        requireInBrowser(
            !history().textContent.includes("旧归档正文") &&
                history().textContent.includes(neighbor.title),
            "late archive crossed connection generations",
        );
        const restore = () => find('[data-archive-id="remote"] [data-action="restore"]');
        const old = restore();
        old.click();
        const pending = await until(() => restores[0], "missing archive restore");
        archivedSessions = [{ ...remote, accessId: "third", canRestore: true }, neighbor];
        refresh();
        const next = await until(
            () => restore() && restore() !== old && restore(),
            "replacement archive row missing",
        );
        requireInBrowser(!next.disabled, "old restore blocked a replacement visit");
        pending.reject(new Error("旧主机拒绝恢复"));
        await sleep(80);
        old.click();
        await sleep(80);
        requireInBrowser(
            restores.length === 1 && !root.textContent.includes("旧主机拒绝恢复"),
            "old restore receipt or control entered the replacement visit",
        );
    } finally {
        for (const pending of restores) pending.resolve({ restored: true });
        unmount();
    }
}

test("a withdrawn host loses archived content and late transcript access independently", (context) =>
    desktopBoardCheck(context, withdrawnHistory, []));

async function withdrawnRecent(mount, connect) {
    const host = recentFixture(mount, connect);
    const { sessions, writes, find } = host;
    const cloud = {
        ...initialCard(),
        id: "work-revoked",
        title: "工作区专属结果",
        source: "cloud",
        cloudSource: "work",
        canArchive: true,
        accessId: "first",
    };
    sessions.push(cloud);
    const close = host.open();
    const submit = (id) => find(`[data-id="${id}"] [data-action="archive"]:enabled`);
    try {
        for (const [index, card] of [host.primary, cloud].entries()) {
            (await until(() => submit(card.id), "archive target missing")).click();
            (await until(() => writes[index], "archive request missing")).resolve({
                item: { id: card.id, status: "rejected" },
            });
            await until(
                () => find(".recent-bubble")?.textContent.includes(card.title),
                "recent bubble missing",
            );
        }
        (await until(() => submit(cloud.id), "retry unavailable")).click();
        const held = await until(() => writes[2], "retry not sent");
        sessions.pop();
        find("#refresh").click();
        const stale = () =>
            [".recent-bubble", ".recent-announcement", ".recent-rows"].some((selector) =>
                find(selector)?.textContent.includes(cloud.title),
            );
        await until(() => !stale(), "withdrawn client retained recent content");
        sessions.push({ ...cloud, accessId: "second" });
        find("#refresh").click();
        held.resolve({ item: { id: cloud.id, status: "rejected" } });
        await until(() => submit(cloud.id), "reconnected session remained unavailable");
        requireInBrowser(
            !stale() && find(".recent-rows").textContent.includes(host.primary.title),
            "old receipt leaked or online result lost",
        );
    } finally {
        close();
    }
}

test("a withdrawn client retires recent rows, announcements and late bubbles without losing local results", (context) =>
    desktopBoardCheck(context, withdrawnRecent, [recentFixture]));

async function publicationCheck(
    context,
    scenario,
    issues,
    budget,
    entry = "acceptance/board-interaction-publishing.mjs",
) {
    const browser = browserFixture(context);
    const built = await build({
        configFile: fileURLToPath(
            new URL("../src/ui/entry/desktop/vite.config.mts", import.meta.url),
        ),
        logLevel: "error",
        build: {
            write: false,
            lib: { entry, formats: ["es"] },
        },
    });
    const chunk = [built]
        .flat()
        .at(-1)
        .output.find((entry) => entry.type === "chunk");
    const html = `<!doctype html><meta charset="utf-8">${browser.waiting}
<script type="module">
const result = document.querySelector("output");
import("/publication.js").then((board) => board.${scenario}(${JSON.stringify(issues)})).then(
    () => result.textContent = "passed",
    (cause) => result.textContent = cause.message,
);
</script>`;
    const server = createServer((request, response) => {
        if (request.url === "/")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(html);
        if (request.url === "/publication.js")
            return response.setHeader("Content-Type", "text/javascript").end(chunk.code);
        return response.writeHead(404).end();
    });
    await browser.run(server, budget);
}

for (const [count, issues] of [
    [0, 0],
    [5, 0],
    [27, 0],
    [63, 0],
    [63, 6],
]) {
    test(`cold history scan shows ${count} healthy and ${issues} failures in board and sidebar`, (context) =>
        publicationCheck(context, "exerciseHistory", { count, issues }, 16000));
}

for (const issues of [0, 3]) {
    test(`the subscribed board and sidebar keep 33 healthy sessions through both SSH barriers with ${issues} independent failures`, (context) =>
        publicationCheck(context, "exercise", issues, 12000));
}

test("the subscribed desktop board rechecks on notifications and bounds idle recovery reads across remounts", (context) =>
    publicationCheck(context, "exerciseSubscription", undefined, 32000));

async function retiredDraftSurface(mount) {
    const panel = document.querySelector("main");
    const accountScope = "c".repeat(64);
    const card = { ...initialCard(), accountScope };
    const legacy = {
        id: crypto.randomUUID(),
        preview: "retired input",
        accountScope,
        hostId: "local",
        status: "preparing",
        attachmentCount: 0,
    };
    const draft = Promise.withResolvers();
    const calls = [];
    let reads = 0;
    async function request(path, body) {
        if (path === "/api/sessions") {
            reads++;
            return {
                accountScope,
                sessions: [card],
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
                legacyMode: true,
                taskSidebar: false,
                states: {
                    unknown: "待判断",
                    in_progress: "进行中",
                    review: "待审阅",
                    blocked: "已阻塞",
                    deferred: "待处理",
                    completed: "已完成",
                    todo: "TODO",
                },
                todoSupported: true,
                todos: [legacy],
                todoHandoffs: { [legacy.id]: card.id },
                columnSorts: { todo: { field: "updated_at", version: 4, direction: "asc" } },
            };
        }
        if (path === "/api/plugin-update" || path === "/api/archive-batches") return {};
        calls.push({ path, body });
        if (path === "/api/new") return draft.promise;
        throw Error(`Unexpected request ${path}`);
    }
    const unmount = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    try {
        await until(() => find("#column-review .card"), "real session missing");
        requireInBrowser(
            !find('[data-todo-id], #column-todo, #new-todo, [data-action^="todo-"]') &&
                !root.textContent.includes(legacy.preview),
            "legacy snapshot recreated a retired draft surface",
        );
        requireInBrowser(
            root.querySelectorAll(".column").length === 4 &&
                find("#column-in_progress .column-count").textContent.trim() === "0" &&
                root.querySelectorAll(".card").length === 1,
            "retired data inflated session counts",
        );
        const before = reads;
        window.dispatchEvent(new Event("codex-enhancer:todo-changed"));
        window.dispatchEvent(
            new CustomEvent("codex-enhancer:todo-draft-write", {
                detail: { kind: "failed", card: legacy },
            }),
        );
        await sleep(80);
        requireInBrowser(
            reads === before && !calls.length,
            "retired notices still trigger board actions",
        );
        find("#new-session").click();
        const open = await until(
            () => find("#new-target[open] #new-target-open"),
            "ordinary composer unavailable",
        );
        open.click();
        open.click();
        await until(() => calls.length === 1, "ordinary new session request missing");
        draft.resolve({ ok: true });
        await until(() => find("#new-session:enabled"), "composer did not settle");
        requireInBrowser(
            calls.length === 1 &&
                calls[0].path === "/api/new" &&
                !Object.keys(calls[0].body).length &&
                root.querySelectorAll(".card").length === 1,
            "opening an empty composer duplicated submission or made a ghost card",
        );
    } finally {
        draft.resolve({ ok: true });
        unmount();
    }
}

test("retired draft data and events cannot create a column, start work or duplicate an ordinary composer open", (context) =>
    desktopBoardCheck(context, retiredDraftSurface, []));

async function nativeSettingsFixture(mount) {
    const host = isolatedWebHost();
    host.health.nativeConnections = true;
    const calls = [];
    const settings = Promise.withResolvers();
    const request = (path, body) => {
        if (path === "/api/ssh-setup") {
            calls.push(body);
            return settings.promise;
        }
        return fetch(path, { body: JSON.stringify(body) }).then((response) => response.json());
    };
    const panel = document.querySelector("main");
    const unmount = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    try {
        const button = await until(
            () => root.querySelector("#ssh-settings:not([hidden])"),
            "missing remote settings",
        );
        root.querySelector("#health-more").click();
        requireInBrowser(button.getClientRects().length, "remote settings unreachable");
        button.click();
        button.click();
        await until(() => calls.length, "settings did not open");
        requireInBrowser(
            calls.length === 1 && !Object.keys(calls[0]).length,
            "settings sent a fictitious operation",
        );
        settings.resolve({ ok: true, opened: true });
        await until(
            () => root.querySelector("#feedback").textContent,
            "opening settings did not report its effect",
        );
        requireInBrowser(
            root.querySelector("#feedback").textContent.includes("已打开 Codex 远程连接设置"),
            "wrong remote settings confirmation",
        );
    } finally {
        settings.resolve({ ok: true, opened: true });
        unmount();
    }
}

test("remote settings open once without sending a fictitious status action", (context) =>
    desktopBoardCheck(context, nativeSettingsFixture, []));

async function browserRevocation(host, reason) {
    const find = (selector) => document.querySelector(selector);
    const target = () => find(`[data-id="${host.card.id}"] .card-title`);
    (await until(target, "initial card missing")).click();
    const pending = await until(() => host.previewReads[0], "missing preview request");
    const request = window.fetch;
    let reads = 0;
    window.fetch = async (path, options) => {
        if (path !== "/api/sessions" || ++reads !== 1) return request(path, options);
        if (reason === "offline") throw new TypeError("unreachable");
        return new Response("access denied", { status: reason });
    };
    if (reason === "offline") window.dispatchEvent(new Event("offline"));
    else find("#refresh").click();
    await until(
        () => !target() && pending.signal.aborted,
        "revoked web board kept a reader or card",
        15,
    );
    host.card.title = "重新核对后的会话";
    host.card.accessId = "next";
    window.dispatchEvent(new Event("online"));
    await until(
        () => target()?.textContent.includes(host.card.title),
        "web board did not recheck on reconnect",
        15,
    );
    pending.resolve({ turnId: "old", html: "过期正文", inProgress: false });
    await sleep(100);
    requireInBrowser(
        !find("#reply-text").textContent && find("#reply-reader").hidden && reads === 2,
        "old preview or duplicate board reads after reconnection",
    );
}
for (const reason of [401, 403, "offline"]) {
    test(`browser revocation (${reason}) removes session access and rechecks once on reconnect`, (context) =>
        isolatedWebCheck(context, browserRevocation, reason));
}

async function restoredPage(host) {
    const find = (selector) => document.querySelector(selector);
    const target = () => find(`[data-id="${host.card.id}"] .card-title`);
    const visit = (name) =>
        window.dispatchEvent(new PageTransitionEvent(name, { persisted: true }));
    await until(target, "initial card missing");
    const request = window.fetch;
    const pending = [];
    let hold = true;
    let reads = 0;
    window.fetch = async (path, options) => {
        if (path === "/api/sessions") {
            reads++;
            if (hold) {
                const result = { ...Promise.withResolvers(), signal: options.signal };
                pending.push(result);
                const reply = await request(path, options);
                await result.promise;
                return reply;
            }
        }
        return request(path, options);
    };
    for (let index = 0; index < 3; index++) {
        hold = true;
        target().click();
        const preview = await until(() => host.previewReads[index], "preview missing");
        find("#refresh").click();
        const snapshot = await until(() => pending[index], "board read missing");
        visit("pagehide");
        requireInBrowser(
            !target() && preview.signal.aborted && snapshot.signal?.aborted,
            "pagehide kept a live reader",
        );
        host.card.title = `重新进入 ${index}`;
        host.card.accessId = `current-${index}`;
        hold = false;
        visit("pageshow");
        await until(
            () => target()?.textContent.includes(host.card.title),
            "restored page did not recheck its account",
        );
        preview.resolve({ turnId: "old", html: "过期正文", inProgress: false });
        snapshot.resolve();
        await sleep(80);
        requireInBrowser(
            document.querySelectorAll(".board-page").length === 1 &&
                target().textContent.includes(host.card.title) &&
                !find("#reply-text").textContent &&
                reads === 2 * (index + 1),
            "page restoration duplicated a subscription or accepted stale content",
        );
    }
}
test("restoring a cached page discards suspended readers and mounts one fresh board", (context) =>
    isolatedWebCheck(context, restoredPage));

async function independentSort(mount) {
    const panel = document.querySelector("main");
    const first = {
        accountScope: "fixture",
        states: { review: "待审阅" },
        sessions: [{ ...initialCard(), accessId: "first" }],
        health: {},
        projectCatalog: { loaded: true, items: [] },
    };
    const newer = {
        ...first,
        sessions: [{ ...initialCard(), title: "下一次访问", accessId: "next" }],
        columnSorts: { review: { field: "created_at", direction: "desc", version: 5 } },
    };
    const saving = Promise.withResolvers();
    const changed = Promise.withResolvers();
    let reads = 0;
    let edit;
    const unmount = mount(
        panel,
        async (path, body) => {
            if (path === "/api/sessions") return [first, newer][reads++] ?? changed.promise;
            if (path === "/api/column-sort") {
                edit = body;
                return saving.promise;
            }
            return {};
        },
        () => {},
        { open() {}, close() {} },
    );
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const trigger = () => find("#column-review .column-sort");
    try {
        (await until(trigger, "missing sort control")).click();
        find('#sort-review [data-direction="asc"]').click();
        await until(() => edit && trigger().value === "asc", "sort was not staged");
        requireInBrowser(!first.columnSorts, "sorting altered the published snapshot");
        find("#refresh").click();
        await until(
            () => find(".card-title").textContent.includes("下一次访问"),
            "new visit missing",
        );
        saving.resolve({ ok: true, state: edit.state, preference: { ...edit, version: 1 } });
        await until(() => reads >= 3 && !trigger().disabled, "sort did not settle");
        requireInBrowser(
            newer.columnSorts.review.version === 5 && trigger().value === "desc",
            "a late sort acknowledgement replaced a newer publication",
        );
    } finally {
        unmount();
        changed.resolve(newer);
    }
}
test("optimistic sorting and its receipt stay separate from published snapshots", (context) =>
    desktopBoardCheck(context, independentSort, []));

test("a hidden desktop board withdraws revoked hosts and accounts before a blocked cloud read settles", (context) =>
    publicationCheck(context, "exerciseAccess", undefined, 12000));

test("sidebar tpp archives with a live mount and no board route", (context) =>
    publicationCheck(
        context,
        "exerciseCloud",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar puts intervention first, aligns unread rows and filters confirmed daily sessions", (context) =>
    publicationCheck(
        context,
        "exerciseSidebarGroups",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar pins follow status, preserve unread and stay isolated by account and origin", (context) =>
    publicationCheck(
        context,
        "exerciseSidebarPins",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar keeps pointer and drag targets stable while counting arrivals and withdrawing revoked access", (context) =>
    publicationCheck(
        context,
        "exerciseSidebarStability",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar keyboard archive focuses the next title unless focus already moved", (context) =>
    publicationCheck(
        context,
        "exerciseSidebarArchiveFocus",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar keeps a usable touch title with direct pinning and grouped actions", (context) =>
    publicationCheck(
        context,
        "exerciseSidebarTouch",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar movement keeps session identity and excludes replacement access", (context) =>
    publicationCheck(
        context,
        "exerciseTaskMotion",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar scrollbars appear independently and restore native styling", (context) =>
    publicationCheck(
        context,
        "exerciseScrollbars",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("drawer handle stays fixed outside the native scroll clip", (context) =>
    publicationCheck(
        context,
        "exerciseHandle",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

test("sidebar information is local and expires with access, gestures and drag state", (context) =>
    publicationCheck(
        context,
        "exerciseSidebar",
        undefined,
        8500,
        "acceptance/board-interaction-sidebar.mjs",
    ));

function workResultCard(title, archived) {
    const threadId = crypto.randomUUID();
    return {
        ...initialCard(),
        id: JSON.stringify(["chatgpt", "first", threadId]),
        threadId,
        title,
        source: "cloud",
        cloudSource: "work",
        hostId: undefined,
        sectionVersion: crypto.randomUUID(),
        archived,
        canArchive: !archived,
        canRestore: archived,
        cloudArchiveTurn: {
            turnId: crypto.randomUUID(),
            endedAt: 125,
            messageId: "reply",
            state: "review",
        },
    };
}

async function lateWorkArchive(host, card) {
    const { open, find, writes, missingArchives } = host;
    const close = open();
    const action = `[data-id="${CSS.escape(card.id)}"] [data-action="archive"]`;
    (await until(() => find(action), "missing Work archive action")).click();
    const archive = await until(() => writes[0], "missing Work archive request");
    const { id, sectionVersion, cloudArchiveTurn } = archive.body;
    const matches = ([key, value]) => cloudArchiveTurn?.[key] === value;
    requireInBrowser(
        id === card.id &&
            sectionVersion === card.sectionVersion &&
            Object.entries(card.cloudArchiveTurn).every(matches),
        "Work archive lost its selected session or turn",
    );
    close();
    card.archived = true;
    missingArchives.add(id);
    archive.resolve({ item: { id, status: "archived" } });
    await sleep(25);
    const unmount = open();
    (await until(() => find("#recent-results-open"), "missing recent results")).click();
    const row = await until(() => find(".recent-row"), "late Work archive missing");
    requireInBrowser(
        row.dataset.resultKind === "archived" &&
            row.textContent.includes("ChatGPT Work") &&
            row.textContent.includes(card.title) &&
            !find(".recent-bubble"),
        "late archive lost its Work identity or repeated a notification",
    );
    row.querySelector("button").click();
    const lookup = await until(() => host.archiveLookups[0], "missing Work lookup");
    requireInBrowser(
        lookup.body.id === id &&
            lookup.body.accountScope === "first" &&
            find(".archive-feedback").textContent.trim(),
        "late archive looked up the wrong account or session",
    );
    missingArchives.delete(id);
    lookup.resolve("archived");
    const focused = () => row.getRootNode().activeElement?.closest("[data-archive-id]");
    await until(() => focused()?.dataset.archiveId === id, "archive focused the wrong Work row");
    find(".archive-history").close();
    return unmount;
}

async function pendingWorkRestore({ find, writes }, card) {
    find("#archive-history-open").click();
    const selector = `[data-archive-id="${CSS.escape(card.id)}"] [data-action="restore"]`;
    (await until(() => find(selector), "missing Work restore action")).click();
    const restore = await until(() => writes[1], "missing Work restore request");
    requireInBrowser(
        restore.body.id === card.id && restore.body.sectionVersion === card.sectionVersion,
        "restore reused another Work session",
    );
    restore.resolve({ pending: true });
    await until(
        () => find(".archive-feedback").textContent.trim(),
        "pending Work restore was not shown in history",
    );
    const pending = find(".archive-feedback");
    for (const [lang, label] of [
        ["en-US", "Restoring hasn’t been confirmed. Refresh to check."],
        ["zh-CN", "恢复结果待核对，请刷新查看"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "pending restore locale ignored");
        requireInBrowser(
            pending.isConnected && pending.textContent.trim() === label && writes.length === 2,
            "pending restore feedback was lost or repeated",
        );
    }
    requireInBrowser(
        !find("#feedback").textContent &&
            !find(".recent-bubble") &&
            find(".recent-rows").children.length === 1,
        "pending Work restore was reported as confirmed",
    );
}

async function recentWorkReceipts(mount, connect) {
    const host = recentFixture(mount, connect);
    const { find, writes, sessions, observeCloud } = host;
    const active = workResultCard("第一条会话", false);
    const archived = workResultCard("第二条会话", true);
    sessions.push(active, archived);
    const close = await lateWorkArchive(host, active);
    await pendingWorkRestore(host, archived);
    close();
    host.reconnect();
    requireInBrowser(host.cloudTargets().includes(archived.threadId), "lost pending Work restore");
    archived.archived = false;
    observeCloud(archived.id, false);
    observeCloud(archived.id, false);
    const unmount = host.open();
    (await until(() => find("#recent-results-open"), "missing reconnected results")).click();
    await until(() => find(".recent-rows")?.children.length === 2, "Work receipts did not settle");
    const [latest, prior] = find(".recent-rows").children;
    requireInBrowser(
        latest.dataset.resultKind === "restored" &&
            prior.dataset.resultKind === "archived" &&
            latest.textContent.includes("ChatGPT Work") &&
            latest.textContent.includes(archived.title) &&
            prior.textContent.includes(active.title) &&
            !find(".recent-bubble") &&
            writes.length === 2,
        "duplicate readback changed the Work result or repeated the write",
    );
    unmount();
}

test("Work archive and restore keep separate identities across late receipts and reconnect", (context) =>
    desktopBoardCheck(context, recentWorkReceipts, [
        recentFixture,
        workResultCard,
        lateWorkArchive,
        pendingWorkRestore,
    ]));

function workDirectory(host) {
    const find = (selector) => document.querySelector(selector);
    const filter = () => find("#project-filter");
    const choose = (id) => chooseOption(filter(), id);
    const loading = () => find('main [role="status"][data-work-loading="true"]')?.checkVisibility();
    const refresh = (change) => {
        Object.assign(host.cloud, change);
        find("#refresh").click();
    };
    const first = { id: "g-p-one", title: "同名项目" };
    const other = { id: "g-p-two", title: "同名项目" };
    const key = (project) => JSON.stringify(["chatgpt", project.id]);
    const selected = `project:${key(first)}`;
    return { find, filter, choose, loading, refresh, first, other, key, selected };
}

function workProjectCards(host, { first, other, key }) {
    const card = (id, project) => ({
        ...host.card,
        id,
        threadId: crypto.randomUUID(),
        title: id,
        source: "cloud",
        cloudSource: "work",
        hostId: undefined,
        projectId: project ? key(project) : null,
    });
    const unassigned = {
        ...card("default-work"),
        presence: "cachedUnknown",
        catalogCurrent: false,
        readOnly: true,
        canOpen: false,
    };
    return [card("first-work", first), card("other-work", other), unassigned];
}

async function selectWorkProject(host, directory) {
    const { find, filter, choose, refresh, first, other, selected } = directory;
    const visible = (id) => find(`article[data-id="${id}"]`);
    const source = (mode) => chooseOption(find("#source-filter"), mode);
    const local = () => visible(host.card.id);
    const unassigned = () => visible("default-work");
    const onlyFirst = () =>
        visible("first-work") && !visible("other-work") && !unassigned() && !local();
    const recovering = [first, other].map((project) => ({
        id: crypto.randomUUID(),
        title: `pending-${project.id}`,
        cloudSource: "work",
        hostLabel: "ChatGPT Work",
        projectId: directory.key(project),
        reason: "等待会话核对",
    }));
    refresh({ enabled: true, projects: [first, other], recovering });
    const ready = () => choiceValues(filter()).includes(selected) && unassigned();
    await until(ready, "missing Work projects");
    requireInBrowser(
        !unassigned().querySelector('[data-action="open-conversation"]:enabled'),
        "unverified Work session exposed an open action",
    );
    const options = choices(filter()).filter((item) =>
        item.dataset.optionId.startsWith("project:"),
    );
    requireInBrowser(
        new Set(options.map((item) => item.textContent)).size === 2,
        "duplicate project labels",
    );
    source("work");
    const both = () => visible("first-work") && visible("other-work") && !local();
    await until(both, "Work filter hid a project or included Codex");
    choose(selected);
    await until(onlyFirst, "Work project filter ignored the project ID");
    const pending = find(".session-index")?.textContent;
    requireInBrowser(
        pending?.includes(recovering[0].title) && !pending.includes(recovering[1].title),
        "recovery did not follow the selected Work project",
    );
    return { visible, source, local, unassigned, onlyFirst };
}

async function workProjectScope(host) {
    const directory = workDirectory(host);
    const { find, filter, choose, refresh, loading, other, selected } = directory;
    Object.assign(host.card, {
        accountScope: host.account.scope,
        catalogCurrent: true,
        projectId: null,
    });
    const cards = workProjectCards(host, directory);
    host.sessions.push(...cards);
    const { visible, source, local, unassigned, onlyFirst } = await selectWorkProject(
        host,
        directory,
    );
    source("all");
    await until(
        () => find("#source-filter").dataset.value === "all" && onlyFirst(),
        "all sources widened the selected Work project",
    );
    host.sessions.splice(1);
    refresh({ projects: undefined, loading: true });
    await until(loading, "missing Work directory progress");
    requireInBrowser(filter().dataset.value === selected && !local(), "loading reset Work scope");
    host.sessions.push(...cards);
    refresh({ loading: false, projects: [other], coverage: "incomplete" });
    const retained = () => filter().hasAttribute("data-unavailable") && onlyFirst();
    await until(retained, "partial Work directory widened scope");
    requireInBrowser(filter().dataset.value === selected, "partial directory changed project ID");
    refresh({ coverage: "complete" });
    await until(() => filter().dataset.value === "all" && unassigned(), "stale project scope");
    const daily = () => visible("daily-work");
    host.sessions.push({
        ...cards[0],
        id: "daily-work",
        threadId: crypto.randomUUID(),
        projectId: null,
    });
    refresh({});
    await until(daily, "confirmed daily Work card missing");
    choose("daily");
    await until(
        () =>
            daily() && local() && !unassigned() && !visible("first-work") && !visible("other-work"),
        "daily included a cached or project-assigned session, or dropped a source",
    );
    source("work");
    await until(() => daily() && !local() && !unassigned(), "Work included stale daily cards");
    source("codex");
    await until(
        () => local() && !daily() && !unassigned() && filter().dataset.value === "daily",
        "narrowing daily to Codex changed the project scope",
    );
    requireInBrowser(!find(".session-summary"), "Codex kept Work recovery rows");
}

test("Work project filters retain the selected ID through partial reads and release it for Codex", (context) =>
    webScenarioCheck(context, workProjectScope, [
        workDirectory,
        workProjectCards,
        selectWorkProject,
    ]));

function workPicker(host, { find }) {
    const project = () => find("#new-project");
    const selected = () => project().dataset.value;
    const options = () => choiceValues(project());
    const closed = () => !find("#new-target[open]");
    async function open() {
        (await until(() => find("#new-session:enabled"), "new session disabled")).click();
        const source = await until(() => find("#new-target[open] #new-source"), "missing picker");
        requireInBrowser(
            source.dataset.value === "codex" && find("#new-host").dataset.value === "local",
            "new session did not default to local Codex",
        );
        requireInBrowser(
            choiceValues(source).every((mode) => mode === "codex" || mode === "work"),
            "the picker offered an unsupported session source",
        );
        chooseOption(source, "work");
        const ready = () => source.dataset.value === "work" && project().checkVisibility();
        await until(ready, "missing Work target");
    }
    async function submit(index, target) {
        find("#new-target-open").click();
        const request = await until(() => host.cloud.drafts[index], "missing Work draft");
        requireInBrowser(
            request.mode === "work" &&
                request.projectId === target &&
                host.cloud.drafts.length === index + 1 &&
                !host.newSessions.length,
            "wrong or duplicate Work draft request",
        );
    }
    async function select(id) {
        chooseOption(project(), id);
        await until(() => selected() === id, "wrong selected Work project");
    }
    return { open, submit, select, options, selected, closed };
}

async function workCachedDraft(host) {
    const directory = workDirectory(host);
    const { refresh, loading, first, other, filter, choose, selected } = directory;
    const picker = workPicker(host, directory);
    refresh({ enabled: true, loading: true, projects: [first, other] });
    await until(loading, "Work directory was not loading");
    choose(selected);
    await until(() => filter().dataset.value === selected, "missing cached Work project");
    await picker.open();
    requireInBrowser(
        loading() && picker.selected() === first.id,
        "Work did not inherit the visible project during loading",
    );
    await picker.submit(0, first.id);
    await picker.open();
    requireInBrowser(picker.selected() === first.id, "reopened picker lost Work project");
    await picker.select(other.id);
    await picker.submit(1, other.id);
}

async function workLoadingDraft(host) {
    const directory = workDirectory(host);
    const { refresh, loading, first, other } = directory;
    const { open, submit, select, options, selected, closed } = workPicker(host, directory);
    refresh({ enabled: true, loading: true });
    await until(loading, "Work directory was not loading");
    await open();
    requireInBrowser(
        loading() && selected() === "" && options().length === 1,
        "default Work target unavailable during loading",
    );
    await submit(0, null);
    await open();
    refresh({ projects: [first] });
    await until(
        () => options().length === 2 && options()[1] === first.id,
        "open picker missed first Work project",
    );
    requireInBrowser(loading() && selected() === "", "directory replaced the default Work target");
    await select(first.id);
    refresh({ projects: [first, other] });
    await until(
        () =>
            options().length === 3 && options().includes(first.id) && options().includes(other.id),
        "open Work picker missed the next page",
    );
    requireInBrowser(selected() === first.id, "refresh changed the chosen Work project");
    refresh({ loading: false, projects: [other] });
    await until(closed, "removed Work project left an active draft target");
    await open();
    refresh({ enabled: false, projects: undefined });
    await until(closed, "Work stayed active after disabling the workspace");
    requireInBrowser(
        host.cloud.drafts.length === 1 && !host.newSessions.length,
        "closing the Work picker resubmitted a draft",
    );
}

test("Work inherits a cached project during loading and each new picker defaults to local Codex", (context) =>
    webScenarioCheck(context, workCachedDraft, [workDirectory, workPicker]));
test("Work opens its default draft during loading and keeps project choices current without resubmitting", (context) =>
    webScenarioCheck(context, workLoadingDraft, [workDirectory, workPicker]));

for (const view of ["board", "sidebar"]) {
    test(`${view} follows confirmed Codex attention and preserves Work moves and failed edits`, (context) =>
        publicationCheck(
            context,
            "exerciseAttention",
            view,
            11000,
            "acceptance/board-interaction-attention.mjs",
        ));
}

test("sidebar reveals independent copy and archive actions and withdraws stale links", (context) =>
    publicationCheck(
        context,
        "exerciseSidebarLink",
        undefined,
        8000,
        "acceptance/board-interaction-sidebar.mjs",
    ));

async function floatingToolsFixture(mount) {
    const panel = document.querySelector("main");
    const card = { ...initialCard(), accountScope: "scope", accessId: "visit", canArchive: true };
    const url = "codex://threads/" + card.id;
    const blocked = "卡片正在更新，请稍后重试";
    let current = { ...card, sessionLink: { url }, canArchive: false, archiveReason: blocked };
    const calls = [];
    const requests = [];
    const request = async (path, body) => {
        requests.push(path);
        if (path === "/api/sessions")
            return {
                accountScope: "scope",
                states: { review: "待审阅" },
                sessions: [current],
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (path === "/api/archive") {
            calls.push(body);
            if (calls.length > 1) current = { ...current, accessId: "replacement" };
            return { item: { id: card.id, status: "rejected", message: "拒绝" } };
        }
        return {};
    };
    let tools;
    const close = mount(panel, request, () => {}, {
        bindTools(factory) {
            tools = factory;
        },
        open() {},
        close() {},
    });
    const root = panel.firstElementChild.shadowRoot;
    await until(() => root.querySelector(".card"), "missing card");
    const subscribe = tools(card.id);
    let controls;
    const update = (value) => {
        controls = value;
    };
    const wrong = subscribe({ ...card, hostId: "other" }, update);
    requireInBrowser(!controls.url && !controls.archive, "wrong target offered actions");
    wrong();
    const stop = subscribe(card, update);
    const before = requests.length;
    for (const [locale, expected] of [
        ["en-US", "The card is being updated. Try again shortly."],
        ["zh-CN", blocked],
    ]) {
        document.documentElement.lang = locale;
        await until(
            () => root.querySelector(".board-page").lang === locale,
            "floating locale not applied",
        );
        requireInBrowser(
            !controls.archive && controls.url === url && requests.length === before,
            "translating a blocked floating action changed its eligibility or repeated a request",
        );
        requireInBrowser(
            controls.reason === expected,
            "floating archive restriction was not translated",
        );
    }
    current = { ...card, sessionLink: { url } };
    root.querySelector("#refresh").click();
    await until(() => controls.url === url && controls.archive, "missing session actions");
    panel.firstElementChild.inert = true;
    controls.archive();
    const bubble = () =>
        panel
            .querySelector("[data-result-host]")
            ?.shadowRoot.querySelector(".recent-bubble:popover-open");
    await until(() => bubble() && controls.archive, "floating refusal missing");
    requireInBrowser(
        !root.querySelector("#feedback").textContent && !controls.failure,
        "duplicate feedback",
    );
    const toast = bubble();
    const closeButton = toast.querySelector(".quiet");
    closeButton.focus();
    requireInBrowser(closeButton.matches(":focus"), "floating feedback is inert");
    const count = requests.length;
    const key = "codex-enhancer.language";
    for (const [locale, label] of [
        ["en-US", "Close"],
        ["zh-CN", "关闭"],
        ["en-US", "Close"],
    ]) {
        localStorage.setItem(key, locale);
        window.dispatchEvent(new StorageEvent("storage", { key }));
        await until(() => root.querySelector(".board-page").lang === locale, "locale not applied");
        requireInBrowser(
            toast.matches(`:lang(${locale})`) &&
                document.documentElement.lang === "zh-CN" &&
                closeButton.textContent === label,
            "the floating result did not use the board language",
        );
        requireInBrowser(
            toast === bubble() &&
                closeButton.matches(":focus") &&
                toast.querySelector(".recent-reason").textContent.includes("拒绝") &&
                controls.archive &&
                requests.length === count &&
                calls.length === 1,
            "language change lost focus, changed the service message or repeated a request",
        );
    }
    closeButton.click();
    await until(() => !bubble(), "floating feedback stayed open");
    const submit = controls.archive;
    submit();
    requireInBrowser(!controls.archive, "duplicate archive enabled");
    await until(() => !controls.url, "replaced session kept toolbar access");
    submit();
    requireInBrowser(calls.length === 2 && calls[0].id === card.id && !bubble(), "wrong archive");
    stop();
    close();
}

test("floating session actions recheck host and access before archive", (context) =>
    desktopBoardCheck(context, floatingToolsFixture, []));
test("PWA offline page uses the saved language without caching sessions or fetching translations", async (context) => {
    const browser = browserFixture(context);
    const worker = await readFile(new URL("../dist/board-assets/sw.js", import.meta.url));
    async function exercise() {
        try {
            localStorage.setItem("codex-enhancer.language", "zh-CN");
            await navigator.serviceWorker.register("/sw.js");
            await navigator.serviceWorker.ready;
            if (!navigator.serviceWorker.controller)
                await new Promise((resolve) =>
                    navigator.serviceWorker.addEventListener("controllerchange", resolve, {
                        once: true,
                    }),
                );
            const frame = document.createElement("iframe");
            frame.src = "/?unreachable";
            await new Promise((resolve) => {
                frame.onload = resolve;
                document.body.append(frame);
            });
            const find = (selector) => frame.contentDocument?.querySelector(selector);
            requireInBrowser(
                find("#offline")?.textContent === "会话看板离线",
                "offline Chinese missing",
            );
            const reconnect = find("#reconnect");
            const updated = new Promise((resolve) =>
                frame.contentWindow.addEventListener("storage", resolve, { once: true }),
            );
            localStorage.setItem("codex-enhancer.language", "en-US");
            await updated;
            requireInBrowser(
                reconnect.textContent === "Reconnect",
                "offline language did not update",
            );
            requireInBrowser(
                find("body").lang === "en-US" &&
                    reconnect.getAttribute("href") === "/" &&
                    (await caches.keys()).length === 0,
                "offline state or navigation incorrect",
            );
            document.querySelector("output").textContent = "passed";
        } catch (error) {
            document.querySelector("output").textContent = error.message;
        }
    }
    const done = Promise.withResolvers();
    const html = `<!doctype html><meta charset="utf-8">${browser.waiting}<img src="/hold" alt="">
        <script>${[requireInBrowser, exercise].join("\n")}\nexercise().finally(() => fetch("/release"))</script>`;
    const server = createServer((request, response) => {
        if (request.url === "/hold") return done.promise.then(() => response.end());
        if (request.url === "/release") {
            done.resolve();
            return response.end();
        }
        if (request.url === "/")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(html);
        if (request.url === "/sw.js")
            return response.setHeader("Content-Type", "text/javascript").end(worker);
        if (request.url === "/?unreachable") return request.socket.destroy();
        return response.writeHead(404).end();
    });
    await browser.run(server, 12000);
});
