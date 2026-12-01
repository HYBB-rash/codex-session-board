import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const execute = promisify(execFile);
const browser =
    process.env.BOARD_TEST_BROWSER ??
    (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        : "google-chrome");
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
        actions: ["rename", "changeDirectory", "remove"],
        native: "linked",
    };
    let removed = false;
    let operationId;
    const result = (structuredContent) => ({ content: [], structuredContent });
    return {
        [projectTools["/api/projects"]]: () =>
            result({
                hosts,
                enabled: true,
                items: removed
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
                      ],
            }),
        [projectTools["/api/projects/remove-preview"]]: ({ projectId: id, revision }) => {
            requireInBrowser(
                id === projectId && revision === project.revision,
                "wrong removal preview",
            );
            return result({ token: "reviewed", active: 2, archived: 1 });
        },
        [projectTools["/api/projects/submit"]]: (input) => {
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
    const unsupportedRemoteHosts =
        scope === "remote-control"
            ? [
                  {
                      hostId: "remote-control:fixture",
                      hostLabel: "测试 MacBook",
                      reason: "本版本暂不支持通过 Remote Control 管理远程任务，请使用 SSH 连接。",
                  },
              ]
            : undefined;
    let session = { ...initialCard(), canDefer, canArchive: true };
    let nextUpdate;
    let columnSorts;
    let nextSort;
    const older = {
        ...session,
        id: "00000000-0000-4000-8000-000000000002",
        threadId: "00000000-0000-4000-8000-000000000002",
        title: "较早更新",
        updatedAt: 100,
    };
    const calls = [];
    const snapshot = () => ({
        states: {
            in_progress: "进行中",
            review: "待审阅",
            deferred: "待处理",
            blocked: "已阻塞",
        },
        sessions: scope === "sorting" ? [{ ...session, updatedAt: 200 }, older] : [session],
        columnSorts,
        archivedSessions: session.archived ? [session] : [],
        health: { connected: true, nativeVerified: true, unsupportedRemoteHosts },
        projectCatalog: { loaded: true, items: [] },
    });
    const background = {
        board_snapshot: snapshot,
        board_refresh: snapshot,
        board_plugin_update_status: () => ({ available: false }),
        board_archive_batches: () => ({ batches: [] }),
    };
    const previewReply = { turnId: "fixture-turn", html: "<p>完整回复</p>", inProgress: false };
    const operations = {
        ...(scope === "project-management" ? projectManagementFixture() : {}),
        async board_sort({ state, field, direction, version }) {
            const rejected = await nextSort;
            if (rejected)
                return { isError: true, content: [{ type: "text", text: "排序保存失败" }] };
            const preference = { field, direction, version: version + 1 };
            columnSorts = { ...columnSorts, [state]: preference };
            return { content: [], structuredContent: { ok: true, state, preference } };
        },
        board_preview_reply: () => ({ content: [], _meta: { previewReply } }),
        board_open: () => ({ content: [], structuredContent: { ok: true } }),
        async board_archive() {
            await sleep(350);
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
        board_archive_restore: () => {
            session = { ...session, archived: false };
            return { content: [], structuredContent: { restored: true } };
        },
        async board_update({ state, note = session.note, deferReason }) {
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
        holdUpdate() {
            const { promise, resolve } = Promise.withResolvers();
            nextUpdate = promise;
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
                hostContext: { theme: "light" },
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
    find('article.card button[data-action="adjust"]').click();
    await until(() => find("#editor[open]"), "adjust control did not open its form");
    requireInBrowser(stillClosed(), "adjust action also opened preview");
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
            args.state === "deferred" &&
            args.note === original.note &&
            args.deferReason === "等回复" &&
            args.version === original.version &&
            args.inputVersion === original.inputVersion &&
            args.sectionVersion === original.sectionVersion,
        "explicit save did not carry the edited card and revisions",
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
    const open = async () => {
        drop("deferred");
        return until(() => find("#editor[open]"), "deferred drop did not open the editor");
    };
    let dialog = await open();
    const column = () => find("article.card")?.closest(".column")?.dataset.state;
    const setReason = (value) => {
        const field = dialog.querySelector("#defer-reason");
        field.value = value;
        field.dispatchEvent(new child.Event("input", { bubbles: true }));
    };
    requireInBrowser(dialog.querySelector("#state").value === "deferred", "wrong target");
    requireInBrowser(dialog.querySelector("#note").value === initial.note, "lost the saved note");
    requireInBrowser(!dialog.querySelector("form").checkValidity(), "empty reason is accepted");
    setReason("　 ");
    dialog.querySelector("#save").click();
    await until(() => find("#notice")?.textContent, "whitespace reason is accepted");
    requireInBrowser(
        calls.length === 0 && current() === initial,
        "whitespace reason saved state or notes",
    );
    requireInBrowser(column() === initial.state, "unsaved card moved");
    dialog.querySelector("#cancel").click();
    await until(() => !find("#editor[open]"), "cancel did not close the form");
    requireInBrowser(calls.length === 0 && column() === initial.state, "cancel saved the card");
    drag(title(), "dragstart");
    dialog = await open();
    setReason(" 等回复 ");
    dialog.querySelector("#save").click();
    await until(
        () => calls.length === 1 && !find("#editor[open]"),
        "explicit save did not complete",
    );
    assertSavedCard(calls[0], initial);
    await until(() => column() === "deferred", "saved card did not move");
    requireInBrowser(
        find("article.card").textContent.includes("搁置原因：等回复"),
        "reason absent",
    );
    drag(title(), "dragstart");
    drop("blocked");
    await until(() => calls.length === 2 && column() === "blocked", "blocked drop did not save");
    requireInBrowser(!find("#editor[open]"), "blocked drop opened a reason form");
    requireInBrowser(current().note === initial.note, "blocked drop lost the saved note");
}

async function checkMissingDeferredSection({ find, drag, transfer }, { calls, current }) {
    const initial = current();
    const destination = find("#column-deferred .column-heading");
    requireInBrowser(destination, "deferred column is absent");
    Object.defineProperty(transfer, "dropEffect", { value: "none", writable: true });
    const cancelled = !drag(destination, "dragover");
    requireInBrowser(cancelled && transfer.dropEffect === "move", "browser would suppress drop");
    drag(destination, "drop");
    await until(
        () => find("#feedback.error")?.textContent.includes("「待处理」分区"),
        "missing sidebar section was not reported",
    );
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
    find('article.card [data-action="adjust"]').click();
    const dialog = await until(() => find("#editor[open]"), "editor did not open");
    const note = dialog.querySelector("#note");
    note.value = "尚待核对的备注草稿";
    note.dispatchEvent(new child.Event("input", { bubbles: true }));
    const release = holdUpdate();
    dialog.querySelector("#save").click();
    await until(() => calls.length === 3, "edit did not request a save");
    release("stale");
    await until(
        () => dialog.querySelector("#notice").textContent.includes("草稿已保留"),
        "draft lost",
    );
    requireInBrowser(note.value === "尚待核对的备注草稿", "editor replaced the draft");
    requireInBrowser(
        !/回执|保存确认/u.test(dialog.querySelector("#notice").textContent),
        "editor showed internal receipt details",
    );
    requireQuietPlacement(find);
}

async function checkPlacement(controls, host) {
    const { find, drag, title } = controls;
    const { calls, holdUpdate } = host;
    const column = () => find("article.card")?.closest(".column")?.dataset.state;
    async function verifyMove(from, to, response, count) {
        const release = holdUpdate();
        drag(find(`#column-${to}`), "drop");
        await until(() => calls.length === count, "move did not request a save");
        requireInBrowser(column() === from, "card moved before a valid receipt or snapshot");
        requireInBrowser(
            find(`#column-${from} .column-count`).textContent.trim() === "1" &&
                find(`#column-${to} .column-count`).textContent.trim() === "0",
            "pending move changed column counts",
        );
        requireQuietPlacement(find);
        release(response);
        await until(() => column() === to, "confirmed card did not reach its new column");
        requireQuietPlacement(find);
    }
    await verifyMove("review", "blocked", "saved", 1);
    drag(title(), "dragstart");
    await verifyMove("blocked", "review", "lost", 2);
    requireInBrowser(calls.length === 2, "lost receipt triggered a second write");
    await checkPlacementDraft(controls, host);
}

async function checkRemoteControl({ find }) {
    const notice = find("#health-summary")?.textContent;
    requireInBrowser(
        notice?.includes("暂不支持通过 Remote Control") && notice.includes("请使用 SSH"),
        "board does not surface the SSH requirement",
    );
    find("#health-more").click();
    await until(() => find("#health-details[open]"), "connection details did not open");
    const host = find('[data-key="remote-control:fixture"]');
    requireInBrowser(host?.textContent.includes("测试 MacBook"), "missing unsupported host");
    requireInBrowser(!host.querySelector("button"), "unsupported host offered a connect action");
}

async function checkArchive({ find }, { calls, current }) {
    const button = find('.card-title-row [data-action="archive"]');
    requireInBrowser(
        button?.getAttribute("aria-label") === "归档会话",
        "missing title archive button",
    );
    const column = button.closest(".column");
    button.click();
    button.click();
    await until(() => find(".archive-check.spinning:disabled"), "no per-card archive progress");
    requireInBrowser(column.contains(find(".card")), "card moved before native confirmation");
    await until(
        () => current().archived && !find(".card"),
        "confirmed archived card is still visible",
    );
    requireInBrowser(
        calls.filter(({ name }) => name === "board_archive").length === 1,
        "duplicate write",
    );
    find("#archive-history-open").click();
    const row = `[data-archive-id="${current().id}"]`;
    const search = find(".archive-history input");
    search.value = "no matching record";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => !find(row), "archive search didn't filter");
    search.value = current().title.slice(0, 3);
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => find(row), "archive search didn't find the same card");
    find(`${row} button:first-child`).click();
    await until(
        () => find(".archive-transcript")?.textContent.includes("归档历史中的完整回复"),
        "archived content missing",
    );
    find(".archive-history > button").click();
    await until(() => find(`${row} button:last-child`), "return to archive list failed");
    find(`${row} button:last-child`).click();
    await until(() => !find(row) && find(".card"), "restored card didn't return");
}

function checkCardProperties(card, toggle) {
    const properties = card.querySelector(".card-properties");
    const project = properties.querySelector(".project-tag");
    const summary = project.querySelector("summary");
    const view = card.ownerDocument.defaultView;
    requireInBrowser(properties.contains(toggle), "side chat is outside the card properties");
    for (const label of [summary, toggle]) {
        const style = view.getComputedStyle(label);
        requireInBrowser(
            style.fontSize === "12px" && style.minHeight === "27px" && style.borderRadius === "7px",
            "card property dimensions changed",
        );
    }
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

async function checkSideChat({ find }, { calls, sideChat }) {
    const card = find("article.card");
    const column = card.closest(".column");
    const refresh = () => find("#refresh").click();
    sideChat({ items: [{ threadId: "child", title: "独立核对", state: "running" }] });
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
    toggle.click();
    const details = find(`#${toggle.getAttribute("aria-controls")}`);
    await until(() => toggle.getAttribute("aria-expanded") === "true", "did not expand details");
    requireInBrowser(
        !details.inert && details.textContent.includes("独立核对"),
        "side chat title missing",
    );
    requireInBrowser(
        !card.textContent.includes("状态待确认"),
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
    const create = () => find(".project-manager-bar button");
    const submit = () => find(".project-manager-form button[type=submit]");
    const operations = () =>
        calls.filter(({ name }) => name === projectTools["/api/projects/submit"]);
    const changeHost = (id) => {
        const select = find(".project-manager-bar select");
        select.value = id;
        select.dispatchEvent(new child.Event("change", { bubbles: true }));
    };
    const option = () => find(".project-action-list .project-action:last-child");
    const choose = async () => {
        find(".project-more").click();
        const action = await until(option, "project menu did not open");
        action.click();
        return until(submit, "project operation did not open its confirmation");
    };

    find("#manage-projects").click();
    await until(
        () => manager() && find(".project-manager-bar option"),
        "project manager did not open",
    );
    changeHost("remote-control:fixture");
    await until(
        () => create().disabled && manager().textContent.includes("SSH"),
        "read-only reason missing",
    );
    changeHost("remote-ssh:fixture");
    await until(() => find(".project-more"), "SSH project did not appear");
    await choose();
    requireInBrowser(
        manager().textContent.includes("2 个活动会话") &&
            manager().textContent.includes("1 个已归档会话"),
        "removal impact was not shown",
    );
    find("[data-project-cancel]").click();
    await until(() => find(".project-more"), "cancelling did not return to the project");
    requireInBrowser(
        operations().length === 0,
        "opening or cancelling confirmation submitted deletion",
    );
    (await choose()).click();
    await until(
        () => find(".project-status")?.textContent === "同步待确认",
        "pending project disappeared",
    );
    (await choose()).click();
    await until(
        () =>
            operations().length === 2 && manager().textContent.includes("当前主机没有可显示的项目"),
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

async function checkColumnSort({ child, find }, { calls, holdSort }) {
    const trigger = find("#column-review .column-sort");
    const menu = find("#sort-review");
    const option = (direction) => menu.querySelector(`[data-direction="${direction}"]`);
    const firstTitle = () =>
        find('#column-review article.card button[data-action="preview"]')?.textContent.trim();
    const expectOrder = (direction, first) => {
        requireInBrowser(trigger.value === direction, "sort trigger shows the wrong direction");
        requireInBrowser(
            menu.querySelector('[aria-checked="true"]') === option(direction),
            "sort menu checked the wrong direction",
        );
        requireInBrowser(firstTitle() === first, "first card is in the wrong order");
    };

    expectOrder("desc", "验收会话");
    const acceptSort = holdSort();
    trigger.click();
    await checkSortMenuFocus(child, menu, option("desc"), option("asc"));
    option("asc").click();
    await until(() => calls.length === 1, "ascending sort was not sent");
    expectOrder("asc", "较早更新");
    requireInBrowser(trigger.disabled, "another sort is allowed while saving");
    acceptSort(false);
    await until(() => !trigger.disabled, "ascending sort did not settle");
    expectOrder("asc", "较早更新");

    const rejectSort = holdSort();
    trigger.click();
    option("desc").click();
    await until(() => calls.length === 2, "descending sort was not sent");
    requireInBrowser(calls[1].args.version === 1, "sort lost the confirmed version");
    expectOrder("desc", "验收会话");
    rejectSort(true);
    await until(() => !trigger.disabled, "rejected sort did not settle");
    expectOrder("asc", "较早更新");
    requireInBrowser(
        find("#feedback").textContent === "排序保存失败",
        "sort failure was not shown",
    );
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
        if (scope === "project-management") {
            await checkProjectManagement(controls, host);
            result.textContent = "passed";
            return;
        }
        if (scope === "sorting") {
            await checkColumnSort(controls, host);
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
            "missing-deferred": checkMissingDeferredSection,
            "remote-control": checkRemoteControl,
        };
        await checks[scope](controls, host);
        if (result.textContent === "waiting") result.textContent = "passed";
    } catch (error) {
        result.textContent = `${error.message}; tools: ${host.calls.map(({ name }) => name).join(", ")}`;
    }
}

async function check(context, scope) {
    const source = [
        initialCard,
        projectManagementFixture,
        boardHost,
        messageHandler,
        requireInBrowser,
        sleep,
        until,
        pageControls,
        checkNavigation,
        assertSavedCard,
        checkDeferral,
        checkMissingDeferredSection,
        requireQuietPlacement,
        checkPlacementDraft,
        checkPlacement,
        checkRemoteControl,
        checkArchive,
        checkCardProperties,
        checkSideChat,
        checkProjectManagement,
        checkSortMenuFocus,
        checkColumnSort,
        fixture,
    ].join("\n");
    const html = `<!doctype html><meta charset="utf-8"><title>Board interaction fixture</title>
<output>waiting</output><iframe style="width:100%;height:720px;border:0"></iframe>
<script>const projectTools = ${JSON.stringify(projectTools)};\n${source}\nfixture(${JSON.stringify(scope)})</script>`;
    const server = createServer((request, response) => {
        if (request.url === "/")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(html);
        if (request.url === "/mcp.html")
            return response.setHeader("Content-Type", "text/html; charset=utf-8").end(asset);
        return response.writeHead(404).end();
    });
    await runBrowserFixture(context, server);
}

async function runBrowserFixture(context, server, budget = 8000) {
    await new Promise((ready, fail) => server.once("error", fail).listen(0, "127.0.0.1", ready));
    context.after(() => new Promise((done) => server.close(done)));
    const profile = await mkdtemp(join(tmpdir(), "board-interaction-"));
    context.after(() => rm(profile, { recursive: true, force: true }));
    const { stdout } = await execute(
        browser,
        [
            "--headless",
            "--dump-dom",
            "--no-proxy-server",
            `--virtual-time-budget=${budget}`,
            `--user-data-dir=${profile}`,
            `http://127.0.0.1:${server.address().port}/`,
        ],
        { timeout: 20_000 },
    );
    assert.equal(stdout.match(/<output>([^<]*)<\/output>/u)?.[1], "passed");
}

function visibilitySnapshot(stage) {
    const session = (index, state) => {
        const id = `00000000-0000-4000-8000-00000000000${index}`;
        return { ...initialCard(), id, threadId: id, state, title: `夹具会话 ${index}` };
    };
    return {
        fourColumns: true,
        states: { in_progress: "进行中", review: "待审阅", deferred: "待处理", blocked: "已阻塞" },
        sessions: [
            session(1, stage === 2 ? "review" : "in_progress"),
            session(2, "review"),
            ...(stage === 0
                ? []
                : [session(3, stage === 2 ? "blocked" : "in_progress"), session(4, "in_progress")]),
        ],
        health: { connected: true, nativeVerified: true },
        projectCatalog: { loaded: true, items: [] },
    };
}

async function checkHiddenActivity({ find }, hidden) {
    const count = () => find("#count").textContent;
    await fetch("/stage/1");
    await until(
        () => count().includes("显示 1 / 当前主机范围共 4 条"),
        "new sessions were not read",
        160,
    );
    requireInBrowser(hidden() && !find("#unplaced .card"), "new running sessions became visible");
    await fetch("/stage/2");
    await until(
        () =>
            find("#column-review").textContent.includes("夹具会话 1") &&
            find("#column-blocked").textContent.includes("夹具会话 3"),
        "transitioned sessions did not reach visible columns",
        160,
    );
    requireInBrowser(hidden() && count().includes("显示 3 /"), "poll reset hidden state or count");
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
    requireInBrowser(toggle.textContent === "显示进行中", "reopen lost hidden state");
    toggle.focus();
    toggle.click();
    const column = reopened("#column-in_progress");
    requireInBrowser(
        replacement.contentDocument.activeElement === toggle &&
            column.querySelectorAll(".card").length === 1 &&
            column.textContent.includes("夹具会话 4"),
        "restore lost focus or showed stale placement",
    );
    toggle.click();
    replacement.src = "/blocked-storage";
    await until(
        () => reopened("#column-in_progress") && reopened("#in-progress-visibility") !== toggle,
        "default visibility was not restored with storage blocked",
    );
    reopened("#in-progress-visibility").click();
    requireInBrowser(!reopened("#column-in_progress"), "storage failure prevented toggle");
    reopened("#in-progress-visibility").click();
    requireInBrowser(reopened("#column-in_progress"), "storage failure prevented restore");
}

async function visibilityFixture() {
    const frame = document.querySelector("iframe");
    const result = document.querySelector("output");
    frame.src = "/board";
    const controls = pageControls(frame);
    const { find, drag, title } = controls;
    const hidden = () => find("#in-progress-visibility")?.textContent === "显示进行中";
    try {
        const running = await until(() => find("#column-in_progress"), "default column missing");
        const width = find("#column-review").offsetWidth;
        const toggle = find("#in-progress-visibility");
        drag(title(), "dragstart");
        toggle.click();
        requireInBrowser(find("#column-in_progress") === running, "toggle interrupted a drag");
        drag(title(), "dragend");
        toggle.click();
        requireInBrowser(
            hidden() &&
                !find("#column-in_progress") &&
                !find('#jump [data-state="in_progress"]') &&
                find("#column-review").offsetWidth > width,
            "hiding did not remove the column and jump or free space",
        );
        frame.style.width = "360px";
        const bounds = toggle.getBoundingClientRect();
        requireInBrowser(
            bounds.left >= 0 && bounds.right <= 360,
            "toggle is outside narrow viewport",
        );
        await checkHiddenActivity(controls, hidden);
        await checkVisibilityPersistence(frame, controls, hidden);
        result.textContent = "passed";
    } catch (error) {
        result.textContent = error.message;
    }
}

test("standalone board hides the running column while session snapshots and local preference keep updating", async (context) => {
    const assets = new URL("../dist/board-assets/", import.meta.url);
    const [board, script] = await Promise.all([
        readFile(new URL("index.html", assets), "utf8"),
        readFile(new URL("board.js", assets)),
    ]);
    const blockedStorage = board.replace(
        '<script src="/board.js"',
        '<script>Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error("blocked"); }</script><script src="/board.js"',
    );
    const source = [
        requireInBrowser,
        sleep,
        until,
        pageControls,
        checkHiddenActivity,
        checkVisibilityPersistence,
        visibilityFixture,
    ].join("\n");
    const fixture = `<!doctype html><meta charset="utf-8"><output>waiting</output>
<iframe style="width:1200px;height:720px;border:0"></iframe><script>${source}\nvisibilityFixture()</script>`;
    let stage = 0;
    const writes = [];
    const files = {
        "/": ["text/html; charset=utf-8", fixture],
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
    await runBrowserFixture(context, server, 16_000);
    assert.deepEqual(writes, []);
});

test("dragging the card title suppresses preview and navigation without disabling nearby controls", (context) =>
    check(context, "navigation"));
test("deferral requires a reason while blocked drag saves directly", (context) =>
    check(context, "deferral"));
test("session placement follows confirmed data and keeps save internals off the board", (context) =>
    check(context, "placement"));
test("dropping onto deferred reports a missing native section without changing the card", (context) =>
    check(context, "missing-deferred"));
test("the board explains that Remote Control requires switching to SSH", (context) =>
    check(context, "remote-control"));
test("a card stays put while archiving, then can be found, opened and restored in history", (context) =>
    check(context, "archive"));
test("side-chat status expands without opening or moving the main card and clears when idle", (context) =>
    check(context, "side-chat"));
test("project removal requires confirmation and resumes the same pending operation", (context) =>
    check(context, "project-management"));
test("column sorting keeps intra-menu focus and reorders before saving, then rolls back on rejection", (context) =>
    check(context, "sorting"));
