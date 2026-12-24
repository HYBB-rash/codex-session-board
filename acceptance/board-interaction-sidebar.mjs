import { cloudConversation } from "../src/extensions/cloud-directory.ts";
import { parseCloudRequest } from "../src/extensions/desktop/cloud.ts";
import { changeWithClient } from "../src/extensions/desktop/cloud-native-actions.ts";
import { createDesktopConnection } from "../src/extensions/desktop/connection.ts";
import { legacySectionNames } from "../src/extensions/placement.ts";
import { createCloudBoard } from "../src/runtime/board/authority/cloud-board.ts";
import { createTaskSidebarBoard } from "../src/runtime/board/task-sidebar.ts";
import { interactionState } from "../src/runtime/interactions.ts";
import { taskSidebarSurface } from "../src/runtime/sidebar-tasks.ts";
import { mountTaskSidebar } from "../src/ui/entry/desktop/tasks.ts";
import { createSessionChanges } from "../src/ui/session-changes.ts";

function check(condition, message) {
    if (!condition) throw new Error(message);
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(read, description) {
    for (let i = 0; i < 70; i++) {
        const result = read();
        if (result) return result;
        await wait(40);
    }
    throw new Error(description);
}
function conversation() {
    return cloudConversation(
        {
            conversation_id: crypto.randomUUID(),
            title: "Same title",
            conversation_origin: "tpp",
            is_archived: false,
            update_time: 20,
            current_node: "reply",
            mapping: {
                prompt: {
                    parent: null,
                    message: { id: crypto.randomUUID(), author: { role: "user" }, create_time: 10 },
                },
                reply: {
                    parent: "prompt",
                    message: {
                        id: "reply",
                        author: { role: "assistant" },
                        status: "finished_successfully",
                        end_turn: true,
                        content: { parts: ["private message"] },
                        update_time: 20,
                    },
                },
            },
        },
        true,
    );
}

function fixture() {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const row = conversation();
    const records = {};
    const calls = [];
    const writes = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {
            throw new Error("unrelated operation");
        },
        async sidebar(command) {
            calls.push(command.action);
            if (command.kind === "context") return owner;
            if (command.action === "read") return row;
            check(
                command.action === "change" && !command.boardRoute && command.sidebarArchive,
                "borrowed board route",
            );
            const parsed = parseCloudRequest(command);
            return changeWithClient(
                { ...parsed, ...owner },
                { get: (atom) => atom.value },
                () => ({
                    Ad: () => true,
                    Vv: () => null,
                    V6: { value: "regular" },
                    Kw: { value: "user" },
                    MS: { value: false },
                    eZ: () => true,
                    q(
                        _,
                        conversationId,
                        { optimistic, onManualArchiveSuccess, onArchiveUndoSuccess },
                    ) {
                        check(conversationId === row.id && !optimistic, "wrong native target");
                        const result = Promise.withResolvers();
                        writes.push(result);
                        result.promise.then((value) =>
                            value === "archived"
                                ? onManualArchiveSuccess()
                                : onArchiveUndoSuccess(),
                        );
                    },
                }),
                async () => row,
                () => {},
            );
        },
    });
    const cloud = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        save: async ({ id, record }) => {
            records[id] = record;
        },
        readClientDirectory: async () => {
            calls.push("directory");
            return {
                coverage: "local",
                conversations: [structuredClone(row)],
                projects: [],
                conflicts: [],
                issues: [],
            };
        },
    });
    const base = {
        states: legacySectionNames,
        accountScope: owner.accountScope,
        health: {},
        projectCatalog: { loaded: true, items: [] },
        sessions: [],
        archivedSessions: [],
    };
    let publish;
    const native = {
        accountScope: () => owner.accountScope,
        cloudAccount: () => owner,
        snapshot: () => base,
        subscribe(accept) {
            publish = () => accept(base);
            accept(base);
            return () => {};
        },
        async refresh() {
            calls.push("refresh");
            publish?.();
        },
        async request() {
            throw new Error("unexpected native board request");
        },
    };
    return { cloud, native, base, row, calls, writes };
}

function mount(native, cloud) {
    const aside = document.createElement("aside");
    aside.style.width = "260px";
    aside.innerHTML =
        '<nav><section data-app-action-sidebar-scroll style="height:600px;overflow:auto;contain:layout paint"></section></nav>';
    document.body.append(aside);
    const changes = createSessionChanges();
    const surface = taskSidebarSurface(
        (surface) =>
            mountTaskSidebar(
                surface,
                createTaskSidebarBoard(native, cloud, undefined, surface.container),
                () => {},
                () => () => {},
                changes,
            ),
        () => {},
    );
    surface.reconcile(false);
    surface.show(true);
    return {
        surface,
        changes,
        q: (selector) => surface.container.shadowRoot.querySelector(selector),
        dispose() {
            surface.stop();
            aside.remove();
        },
    };
}

async function checkArchiving(q, calls, writes) {
    const indicator = q(".task-progress");
    indicator.getRootNode().host.closest("aside").style.width = "210px";
    const loading = calls.length;
    for (const [language, label] of [
        ["en-US", "Archiving"],
        ["zh-CN", "归档中"],
    ]) {
        await sidebarLanguage(q, language);
        check(
            indicator === q('[data-archive-phase="archiving"]') &&
                q(".task-title").disabled &&
                !q(".task-archive") &&
                calls.length === loading &&
                writes.length === 1,
            "pending archive changed target, became available or sent a request",
        );
        const row = indicator.closest(".task-row");
        check(
            indicator.textContent === label &&
                row.scrollWidth <= row.clientWidth &&
                indicator.getBoundingClientRect().left >=
                    q(".task-title").getBoundingClientRect().right,
            "archive status not localized or overlapping",
        );
    }
}

export async function exerciseCloud() {
    const { native, cloud, base, row, calls, writes } = fixture();
    await cloud.snapshot(base, true, true);
    const { q, dispose, changes } = mount(native, cloud);
    try {
        const action = async () => {
            const title = await until(() => q(".task-title:enabled"), "missing active title");
            title.focus();
            await wait(60);
            const button = await until(() => q(".task-archive"), "missing eligible archive");
            button.focus();
            button.click();
            button.click();
        };
        const info = await until(() => q(".task-info"), "missing info");
        const count = calls.length;
        info.focus();
        info.click();
        await wait(270);
        const tip = q("[role=tooltip]:popover-open");
        check(tip && tip.innerText.includes("ChatGPT Work"), "missing source");
        check(
            tip.querySelector(".task-meta").dataset.host !== "local" &&
                !tip.innerText.includes("private message") &&
                count === calls.length,
            "detail fetched or leaked",
        );
        check(
            !document.querySelector("[data-codex-enhancer-cloud-page]"),
            "unexpected board mount",
        );
        const pin = q(".task-pin");
        check(pin?.ariaPressed === "false", "missing Work pin");
        pin.click();
        await until(() => pin.ariaPressed === "true", "Work pin not applied");
        check(count === calls.length && !writes.length, "local pin performed a native action");
        await action();
        const pending = await until(() => writes[0], "no scoped native action");
        const data = await cloud.snapshot(base, false, true);
        check(
            changes.project(data).sessions.length === 0 && q(".task-progress")?.checkVisibility(),
            "optimistic feedback not isolated",
        );
        await checkArchiving(q, calls, writes);
        pending.resolve("undone");
        await until(
            () =>
                !q(".task-progress") &&
                q(".recent-bubble:popover-open") &&
                q(".task-title:enabled"),
            "native undo lost",
        );
        const reason = q(".recent-bubble .recent-reason");
        for (const [language, message] of [
            ["zh-CN", "客户端已撤销归档"],
            ["en-US", "The client undid the archive action."],
        ]) {
            await sidebarLanguage(q, language);
            check(
                reason.isConnected && reason.textContent === message && writes.length === 1,
                "native undo feedback did not follow language or repeated the archive",
            );
        }
        check(q(".task-pin")?.ariaPressed === "true", "undo lost Work pin");
        await action();
        const sent = await until(() => writes[1], "retry after undo unavailable");
        sent.resolve("archived");
        await until(() => !q(".task-title"), "confirmed archive stayed active");
        const after = await cloud.snapshot(base, false, true);
        check(
            writes.length === 2 && after.archivedSessions[0]?.threadId === row.id,
            "history lost after confirmation",
        );
    } finally {
        dispose();
        cloud.invalidate();
    }
}

function nativeFixture(acceptArchive) {
    const calls = [];
    const card = {
        id: "local-session",
        threadId: "thread",
        hostId: "local",
        hostLabel: "本机",
        source: "codex",
        accountScope: "scope",
        accessId: "first",
        title: "Review 同名会话",
        state: "review",
        canDefer: true,
        automaticState: "review",
        codexStatus: "本轮已结束",
        presence: "present",
        catalogCurrent: true,
        projectId: null,
        canOpen: true,
        lifecycleManaged: true,
        readOnly: false,
        canArchive: true,
        version: 1,
        inputVersion: 1,
        sectionVersion: "original",
        archiveTurnId: "turn",
        archiveInputKey: "input",
        createdAt: 42,
        updatedAt: 0,
        sideChatActivity: {
            items: [
                { threadId: "child", title: "approval", state: "waitingApproval" },
                { threadId: "more", title: "input", state: "waitingInput" },
            ],
        },
    };
    const ssh = {
        ...card,
        id: "ssh-session",
        hostId: "remote-ssh:server",
        hostLabel: "测试主机",
        remote: true,
        accessId: "second",
        createdAt: 41,
        projectId: "unknown",
        sideChatActivity: undefined,
    };
    const unknown = {
        ...card,
        id: "other",
        createdAt: 40,
        title: "private preview",
        titleFromPreview: true,
        projectIssue: "pending",
        canArchive: false,
        archiveReason: "等待批准",
        codexStatus: "等待批准",
        sideChatActivity: undefined,
    };
    let snapshot = {
        accountScope: "scope",
        health: {},
        states: legacySectionNames,
        projectCatalog: { items: [], loaded: true },
        sessions: [card, ssh, unknown],
    };
    let publish;
    const native = {
        accountScope: () => snapshot.accountScope,
        cloudAccount: () => undefined,
        snapshot: () => snapshot,
        subscribe(accept) {
            publish = accept;
            accept(snapshot);
            return () => {};
        },
        async refresh() {
            calls.push("refresh");
            publish(snapshot);
        },
        async request(path, body) {
            calls.push({ path, body });
            if (path === "/api/archive" && acceptArchive) {
                await acceptArchive();
                const target = snapshot.sessions.find(({ id }) => id === body.id);
                snapshot = {
                    ...snapshot,
                    sessions: snapshot.sessions.filter((row) => row !== target),
                    archivedSessions: [{ ...target, archived: true }],
                };
                publish(snapshot);
                return { item: { id: body.id, status: "archived" } };
            }
            return { item: { id: body.id, status: "rejected", message: "原生拒绝" } };
        },
    };
    const update = (delta, patch = {}, arrivals = []) => {
        snapshot = {
            ...snapshot,
            sessions: [
                { ...snapshot.sessions[0], ...delta },
                ssh,
                unknown,
                ...arrivals.map((row) => ({ ...ssh, ...row })),
            ],
            ...patch,
        };
        publish(snapshot);
    };
    const ui = mount(native, { subscribe: () => () => {}, owns: () => false });
    return { ...ui, update, calls };
}

async function sidebarLanguage(q, language) {
    document.documentElement.lang = language;
    await until(() => q(".tasks").lang === language, "sidebar language did not update");
}

async function dailyScope(q, picker) {
    picker.click();
    const input = await until(() => q(".dropdown-search:focus"), "scope search not focused");
    const search = (value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    search("保留搜索");
    input.setSelectionRange(1, 3);
    await sidebarLanguage(q, "en-US");
    check(
        input.matches(":focus") &&
            input.value === "保留搜索" &&
            input.selectionStart === 1 &&
            input.selectionEnd === 3 &&
            picker.dataset.value === "all" &&
            !q('[data-option-id="unassigned"]'),
        "scope query, selection or focus reset",
    );
    search("");
    const daily = await until(() => q('[data-option-id="unassigned"]'), "daily sessions missing");
    check(daily.ariaLabel === "Daily sessions", "untranslated daily option");
    daily.click();
    await until(() => picker.dataset.value === "unassigned", "daily scope did not apply");
    await sidebarLanguage(q, "zh-CN");
    check(
        picker.dataset.value === "unassigned" && picker.textContent === "日常会话",
        "daily scope lost",
    );
}

export async function exerciseSidebarGroups() {
    const { q, dispose, update, calls } = nativeFixture();
    try {
        const picker = await until(() => q("#sidebar-project-scope"), "missing scope");
        const count = calls.length;
        const groups = [...q(".tasks").querySelectorAll("[data-task-state]")];
        check(
            groups.map((group) => group.dataset.taskState).join() ===
                "blocked,review,deferred,in_progress",
            "intervention must come first and review must sit above deferred",
        );
        check(
            !q(".task-group .task-hint") && !q('[data-task-state="blocked"] .task-count'),
            "empty groups repeated empty hints or counts",
        );
        const review = groups[1];
        const counter = review.querySelector(".task-count");
        check(
            counter.textContent === "3" &&
                counter.offsetLeft - counter.previousElementSibling.offsetLeft < 80,
            "count separated from its label",
        );
        review.querySelector("summary").click();
        check(!review.open && !q(".task-title").checkVisibility(), "group did not collapse");
        const launcher = q("#board-expand");
        const title = q(".task-title");
        launcher.focus();
        for (const [language, label, all, expand, countLabel] of [
            ["zh-CN", "待审阅", "全部会话", "展开完整会话面板", "3 条会话"],
            ["en-US", "To review", "All sessions", "Open the full session board", "3 sessions"],
            ["zh-CN", "待审阅", "全部会话", "展开完整会话面板", "3 条会话"],
        ]) {
            await sidebarLanguage(q, language);
            check(
                review.querySelector("summary span").textContent === label &&
                    launcher.ariaLabel === expand &&
                    picker.textContent === all &&
                    counter.ariaLabel === countLabel,
                "untranslated sidebar controls",
            );
            check(
                !review.open &&
                    q(".task-title") === title &&
                    launcher.getRootNode().activeElement === launcher &&
                    calls.length === count &&
                    review.querySelector(".task-count") === counter,
                "language change lost identity/focus or requested native work",
            );
        }
        review.querySelector("summary").click();
        update({ hasUnreadTurn: true });
        await until(() => q(".session-unread"), "unread marker lost");
        const titles = [...review.querySelectorAll(".task-title-text")];
        check(titles[0].offsetLeft === titles[1].offsetLeft, "unread marker moved title");
        await dailyScope(q, picker);
        check(
            review.querySelectorAll(".task-title").length === 1 &&
                q(".session-unread") &&
                calls.length === count,
            "unconfirmed projects were included or data requested",
        );
    } finally {
        dispose();
    }
}

export async function exerciseSidebarPins() {
    let ui = nativeFixture();
    const local = "local-session";
    const remote = "ssh-session";
    const pin = (id) => ui.q(`[data-task-id="${id}"]`)?.parentElement.querySelector(".task-pin");
    const rows = (state) =>
        [...ui.q(`[data-task-state="${state}"]`).querySelectorAll(".task-title")].map(
            (el) => el.dataset.taskId,
        );
    const review = () => rows("review").join();
    try {
        await until(() => pin(remote), "missing sidebar pin");
        const count = ui.calls.length;
        ui.update({ hasUnreadTurn: true });
        await until(() => ui.q(".session-unread"), "missing unread marker");
        const initial = review();
        pin(remote).focus();
        pin(remote).click();
        await until(() => rows("review")[0] === remote, "remote not first");
        check(
            pin(remote).matches(":focus") && pin(local).ariaPressed === "false",
            "pin moved focus or leaked to same name",
        );
        pin(local).click();
        await until(
            () => rows("review")[0] === local && pin(local).ariaPressed === "true",
            "newest pin not first",
        );
        check(
            ui.q(".session-unread") &&
                ui.calls.length === count &&
                ui.q(".task-count").textContent === "3",
            "pin affected lifecycle, counts or native actions",
        );
        for (const state of ["in_progress", "blocked", "deferred"]) {
            ui.update({ state });
            await until(() => rows(state)[0] === local, "status transition blocked by pin");
            check(
                pin(local).ariaPressed === "true" && review() === [remote, "other"].join(),
                "pin duplicated or left its own group",
            );
        }
        ui.update({ state: "review", archived: true });
        await until(
            () => !pin(local) && review() === [remote, "other"].join(),
            "pin revived archived session",
        );
        ui.update({ archived: false });
        await until(() => pin(local)?.ariaPressed === "true", "restore did not retain pin");
        const stale = pin(local);
        ui.update({ accessId: "renewed", title: "Renamed" });
        await until(() => pin(local) !== stale, "old access retained");
        stale.click();
        await wait(20);
        check(pin(local).ariaPressed === "true", "stale pin changed renewed access");
        ui.update({ hostId: "different" });
        await until(() => pin(local)?.ariaPressed === "false", "pin crossed host");
        ui.update({ hostId: "local", accountScope: "other" }, { accountScope: "other" });
        await until(
            () => pin(local)?.ariaPressed === "false" && !pin(remote),
            "pin crossed account",
        );
        ui.update({ presence: "cachedUnknown" });
        await until(() => !pin(local), "stale record offered pin");
        ui.dispose();
        ui = nativeFixture();
        await until(
            () => pin(local)?.ariaPressed === "true" && pin(remote)?.ariaPressed === "true",
            "pins lost on remount",
        );
        pin(local).click();
        await until(() => rows("review")[0] === remote, "other pin lost");
        pin(remote).click();
        await until(() => review() === initial, "unpin changed time order");
        const storage = Object.getOwnPropertyDescriptor(window, "localStorage");
        try {
            Object.defineProperty(window, "localStorage", {
                configurable: true,
                get() {
                    throw new DOMException("storage disabled", "SecurityError");
                },
            });
            pin(remote).click();
            await until(() => rows("review")[0] === remote, "storage failure blocked pin");
            const notice = await until(
                () => ui.q(".recent-bubble:popover-open"),
                "storage failure was silent",
            );
            await sidebarLanguage(ui.q, "en-US");
            check(
                notice === ui.q(".recent-bubble:popover-open") &&
                    pin(remote).ariaPressed === "true" &&
                    rows("review")[0] === remote,
                "language change reset pin or warning",
            );
            check(
                notice.textContent.includes("only in this window") && pin(remote).title === "Unpin",
                "untranslated pin warning",
            );
            ui.update({ state: "in_progress" });
            await until(() => rows("in_progress")[0] === local, "no change after temporary pin");
            check(pin(remote).ariaPressed === "true", "in-memory pin lost on refresh");
        } finally {
            Object.defineProperty(window, "localStorage", storage);
        }
    } finally {
        ui.dispose();
    }
}

export async function exerciseSidebarStability() {
    const { q, dispose, update, calls } = nativeFixture();
    const remote = () => q('[data-task-id="ssh-session"]');
    const local = () => q('[data-task-id="local-session"]');
    const top = (el) => el.getBoundingClientRect().top;
    const blocked = () => q('[data-task-state="blocked"]');
    const press = (el) =>
        el.dispatchEvent(
            new PointerEvent("pointerdown", {
                bubbles: true,
                composed: true,
                pointerId: 3,
                isPrimary: true,
                button: 0,
            }),
        );
    try {
        const target = await until(remote, "missing adjacent row");
        const count = calls.length;
        const y = top(target);
        const arrival = { id: "arrival", threadId: "arrived", accessId: "third", state: "blocked" };
        press(target);
        update({}, {}, [arrival]);
        await until(
            () => blocked().querySelector(".task-count")?.textContent === "1",
            "counter frozen",
        );
        await wait(350);
        check(top(target) === y && target.isConnected, "held session moved before release");
        check(!blocked().querySelector(".task-title")?.checkVisibility(), "early insertion");
        window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3 }));
        await until(
            () => blocked().querySelector('[data-task-id="arrival"]')?.checkVisibility(),
            "placement not released",
        );
        await wait(350);
        update({});
        await until(() => !blocked().querySelector(".task-title"), "reset failed");
        await wait(350);
        const destination = q('[data-task-state="deferred"]');
        destination.querySelector("summary").click();
        const before = top(destination);
        const dataTransfer = new DataTransfer();
        const drag = (el, type) =>
            el.dispatchEvent(
                new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }),
            );
        press(local());
        drag(local(), "dragstart");
        window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 3 }));
        drag(destination, "dragover");
        await until(
            () => destination.hasAttribute("data-drop-target"),
            "closed drop target unavailable",
        );
        update({}, {}, [arrival]);
        await until(() => blocked().querySelector(".task-count"), "missing arrival during drag");
        await wait(350);
        check(top(destination) === before && !destination.open, "drag destination moved");
        update({}, { sessions: [] });
        await until(() => !local() && !remote(), "revoked sessions stayed in place");
        check(
            !destination.hasAttribute("data-drop-target") && calls.length === count,
            "revoked drag stayed active",
        );
    } finally {
        dispose();
    }
}

export async function exerciseSidebarArchiveFocus() {
    for (const leave of [false, true]) {
        const pending = Promise.withResolvers();
        const { q, dispose, calls } = nativeFixture(() => pending.promise);
        try {
            const first = await until(() => q('[data-task-id="local-session"]'), "missing session");
            const next = q('[data-task-id="ssh-session"]');
            const picker = q("#sidebar-project-scope");
            const button = first.parentElement.querySelector(".task-archive");
            button.focus();
            button.click();
            await until(() => q(".task-progress"), "missing keyboard archive feedback");
            if (leave) picker.focus();
            pending.resolve();
            await until(() => !first.isConnected, "confirmed row not withdrawn");
            await wait(100);
            check((leave ? picker : next).matches(":focus"), "focus lost or stolen on archive");
            check(
                calls.filter((call) => call.path === "/api/archive").length === 1,
                "automatic follow-up archive",
            );
        } finally {
            dispose();
        }
    }
}

export async function exerciseSidebarTouch() {
    const media = window.matchMedia;
    const coarse = Object.assign(new EventTarget(), { matches: true });
    window.matchMedia = (name) =>
        name === "(pointer: coarse)" ? coarse : media.call(window, name);
    const { q, dispose, update, calls } = nativeFixture();
    try {
        const title = await until(() => q(".task-title"), "missing touch row");
        const count = calls.length;
        title.getRootNode().host.closest("aside").style.width = "210px";
        update({
            sideChatActivity: undefined,
            sessionLink: { url: "codex://threads/00000000-0000-4000-8000-000000000001" },
        });
        await until(() => q(".task-link"), "missing link");
        const more = q(".task-more");
        check(
            more && q(".task-pin").checkVisibility() && !q(".task-archive").checkVisibility(),
            "touch actions crowd the title",
        );
        const width = q(".task-title-text").getBoundingClientRect().width;
        check(width >= 80, "title lost its touch target");
        more.click();
        const popover = await until(
            () => q(".task-options:popover-open"),
            "touch menu did not open",
        );
        check(
            [...popover.querySelectorAll("button")].length === 3 &&
                q(".task-info").checkVisibility(),
            "touch actions missing",
        );
        check(
            q(".task-title-text").getBoundingClientRect().width === width && calls.length === count,
            "opening touch actions moved the title or sent a request",
        );
        const archive = popover.querySelector(".task-archive");
        await sidebarLanguage(q, "en-US");
        check(
            archive === q(".task-options:popover-open .task-archive") &&
                archive.ariaLabel === "Archive Review 同名会话, Codex · This device" &&
                q(".task-link").title === "Copy session link" &&
                q(".task-title-text").getBoundingClientRect().width === width &&
                q(".tasks").scrollWidth <= q(".tasks").clientWidth &&
                calls.length === count,
            "language change moved a touch target, closed the menu or lost its accessible label",
        );
        const touch = (el, type) =>
            el.dispatchEvent(
                new PointerEvent(type, {
                    pointerType: "touch",
                    pointerId: 4,
                    isPrimary: true,
                    bubbles: true,
                    button: 0,
                    detail: type === "click" ? 1 : 0,
                }),
            );
        touch(archive, "pointerdown");
        touch(archive, "pointercancel");
        touch(archive, "click");
        check(calls.length === count, "cancelled touch archived a session");
        touch(archive, "pointerdown");
        touch(archive, "pointerup");
        touch(title.parentElement, "pointerleave");
        touch(archive, "click");
        await until(
            () => calls[count]?.body?.id === "local-session",
            "touch release lost the original archive target",
        );
        await until(() => q(".task-more"), "rejected archive did not restore touch controls");
        if (!q(".task-options:popover-open")) q(".task-more").click();
        coarse.matches = false;
        coarse.dispatchEvent(new Event("change"));
        await until(
            () => !q(".task-more") && !q(".task-options:popover-open"),
            "touch menu survived pointer change",
        );
        title.focus();
        check(
            q(".task-archive").checkVisibility({ opacityProperty: true }),
            "desktop controls not restored",
        );
    } finally {
        dispose();
        window.matchMedia = media;
    }
}

export async function exerciseTaskMotion() {
    const { q, dispose, update } = nativeFixture();
    const current = () => q('[data-task-id="local-session"]')?.closest("li");
    const moves = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
        const animation = animate.call(this, frames, options);
        if (animation.id === "session-settle") moves.push(this);
        return animation;
    };
    try {
        const first = await until(current, "missing original sidebar session");
        check(!moves.length, "initial load animated the whole sidebar");
        update({ state: "blocked" });
        await until(
            () => current()?.closest('[data-task-state="blocked"]'),
            "sidebar move not applied",
        );
        check(!first.isConnected, "stale action target survived move");
        if (matchMedia("(prefers-reduced-motion: reduce)").matches)
            check(!moves.length, "sidebar ignored reduced motion");
        else check(moves.includes(current()), "sidebar row did not settle into its new group");
        moves.length = 0;
        update({ state: "review", accessId: "replaced" });
        await until(() => current()?.closest('[data-task-state="review"]'), "missing new access");
        check(!moves.length, "sidebar animated an unrelated replacement as the old session");
    } finally {
        Element.prototype.animate = animate;
        dispose();
    }
}

function finishScrollbarFade(active) {
    const style = getComputedStyle(active);
    if (matchMedia("(prefers-reduced-motion: no-preference)").matches)
        check(
            style.transitionProperty === "scrollbar-color" &&
                parseFloat(style.transitionDuration) > 0,
            "scrollbar fade missing",
        );
    for (const animation of active.getAnimations())
        if (animation.transitionProperty === "scrollbar-color") animation.finish();
}

export async function exerciseScrollbars() {
    const { q, surface, update, dispose } = nativeFixture();
    const outer = surface.container.parentElement;
    const color = (node) => getComputedStyle(node).scrollbarColor;
    const hidden = (node) => color(node) === "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)";
    try {
        await until(() => q(".task-info"), "missing sidebar");
        update({ state: null, automaticState: null });
        const inner = await until(() => q("div.task-group"), "missing unplaced sessions");
        inner.querySelector("ul").style.minHeight = "420px";
        outer.style.height = "230px";
        const outerWidth = outer.clientWidth;
        const innerWidth = inner.clientWidth;
        const stable = () => outerWidth === outer.clientWidth && innerWidth === inner.clientWidth;
        check(hidden(outer) && hidden(inner), `idle bars: ${color(outer)}, ${color(inner)}`);
        for (const [active, other] of [
            [outer, inner],
            [inner, outer],
        ]) {
            check(active.scrollHeight > active.clientHeight, "fixture did not overflow");
            active.dispatchEvent(new Event("scroll"));
            check(!hidden(active) && hidden(other), "wrong scrollbar revealed");
            check(stable(), "revealing scrollbar shifted sidebar content");
            await wait(1100);
            check(!hidden(active), "scrollbar vanished during a drag");
            active.dispatchEvent(new Event("scrollend"));
            await wait(700);
            check(!hidden(active), "scrollbar vanished too early");
            await wait(350);
            finishScrollbarFade(active);
            check(hidden(active) && hidden(other), "scrollbar did not fade");
            check(stable(), "hiding scrollbar shifted sidebar content");
        }
        outer.dispatchEvent(new Event("scroll"));
        inner.dispatchEvent(new Event("scroll"));
        surface.show(false);
        await until(() => color(outer) === "auto", "native scrollbar not restored");
        surface.show(true);
        await until(() => q("div.task-group")?.clientWidth, "sidebar did not reopen");
        check(hidden(outer) && hidden(q("div.task-group")), "old gesture survived mode change");
    } finally {
        dispose();
    }
}

export async function exerciseHandle() {
    const { q, surface, dispose } = nativeFixture();
    const host = surface.container;
    const scroll = host.parentElement;
    const sidebar = host.closest("aside");
    try {
        const button = await until(() => q("#board-expand"), "missing drawer handle");
        const root = host.shadowRoot;
        const header = document.createElement("div");
        header.style.height = "150px";
        scroll.prepend(header);
        scroll.style.height = "240px";
        host.style.minHeight = "600px";
        function aligned() {
            const box = button.getBoundingClientRect();
            const y = box.top + box.height / 2;
            const edge = sidebar.getBoundingClientRect().right;
            return (
                Math.abs(box.left - edge) < 1 &&
                Math.abs(y - innerHeight * 0.36) < 1 &&
                root.elementFromPoint(box.left + box.width / 2, y) === button
            );
        }
        await until(
            aligned,
            "handle must extend outside the clipped native sidebar at a fixed height",
        );
        check(!host.hasAttribute("data-codex-escape-boundary"), "handle trapped native escape");
        check(!interactionState("native", root).popup, "handle blocked native shortcuts");
        const later = document.createElement("div");
        later.style.height = "35px";
        scroll.prepend(later);
        await until(aligned, "late native rows left the handle behind");
        scroll.scrollTop = 60;
        sidebar.style.width = "300px";
        scroll.dispatchEvent(new Event("scroll"));
        await until(aligned, "handle drifted after scrolling and resizing");
        surface.reconcile(false, true);
        check(!button.checkVisibility(), "handle covered the native menu");
        surface.reconcile(false);
        await until(aligned, "handle unavailable after menu dismissal");
        surface.reconcile(true);
        check(!button.matches(":popover-open"), "handle covered the drawer");
        surface.reconcile(false);
        await until(aligned, "handle unavailable after collapse");
        surface.show(false);
        await until(() => !button.matches(":popover-open"), "handle survived native selection");
    } finally {
        dispose();
    }
}

async function checkRemoteInfo(q, info, tip, calls, count) {
    const remoteTip = tip();
    const active = info("ssh-session").getRootNode().activeElement;
    for (const [language, project, phase] of [
        ["en-US", "Project name unavailable", "Turn completed"],
        ["zh-CN", "项目名称暂不可读", "本轮已结束"],
    ]) {
        await sidebarLanguage(q, language);
        check(
            tip() === remoteTip &&
                remoteTip.querySelector(".task-meta").dataset.host === "remote-ssh:server" &&
                remoteTip.querySelector(".task-meta").textContent.includes("测试主机") &&
                remoteTip.querySelector("strong").textContent === "Review 同名会话" &&
                info("ssh-session").getRootNode().activeElement === active &&
                remoteTip.scrollWidth <= remoteTip.clientWidth &&
                calls.length === count,
            "language changed the tooltip, request count or target",
        );
        check(
            remoteTip.querySelector(".task-meta").textContent.includes(project) &&
                remoteTip.querySelector("[data-task-execution]").textContent === phase,
            "project name or execution not localized",
        );
    }
}

async function checkMovedFeedback(q, notice, moved, calls, next) {
    for (const [language, message] of [
        [
            "en-US",
            "The list changed. Move the pointer away, then select the session to archive again.",
        ],
        ["zh-CN", "位置已变更，请移开指针后重新选择要归档的会话"],
    ]) {
        await sidebarLanguage(q, language);
        check(
            moved === notice() && moved.textContent === message && calls.length === next,
            "reselect feedback did not update or retried a gesture",
        );
    }
}

export async function exerciseSidebar() {
    const { q, dispose, update, calls } = nativeFixture();
    const row = (id) => q(`[data-task-id="${id}"]`).parentElement;
    const tip = () => q('[role="tooltip"]:popover-open');
    const point = (el, type) =>
        el.dispatchEvent(
            new PointerEvent(type, {
                bubbles: true,
                pointerType: "mouse",
                clientX: 110,
                clientY: 202,
            }),
        );
    const info = (id) => row(id).querySelector(".task-info");
    const click = (button) =>
        button.dispatchEvent(
            new MouseEvent("click", { bubbles: true, detail: 1, clientX: 110, clientY: 202 }),
        );
    try {
        await until(() => q(".task-info"), "missing sidebar");
        const count = calls.length;
        const remote = row("ssh-session");
        check(
            remote.querySelector(".task-archive") && !remote.querySelector(".task-title").draggable,
            "SSH archive depended on draggable",
        );
        check(!row("other").querySelector(".task-archive"), "ineligible action");
        const child = q('[data-action="side-chat-activity"]');
        child.focus();
        child.click();
        await wait(10);
        const approvals = q('.side-chat-activity-items [data-tone="waitingApproval"]');
        const input = q('.side-chat-activity-items [data-tone="waitingInput"]');
        check(child.ariaExpanded === "true" && approvals && input, "side activity lost");
        for (const [language, expected] of [
            ["en-US", "Awaiting input"],
            ["zh-CN", "待输入"],
        ]) {
            await sidebarLanguage(q, language);
            check(
                child.ariaExpanded === "true" &&
                    child.matches(":focus") &&
                    input.isConnected &&
                    input.firstElementChild.textContent === "input" &&
                    input.lastElementChild.textContent === expected,
                "side chat lost focus, content or its translated state",
            );
        }
        child.click();
        remote.querySelector(".task-title").focus();
        point(info("ssh-session"), "pointermove");
        await wait(100);
        check(!tip(), "tip opened immediately");
        window.dispatchEvent(new Event("scroll"));
        await wait(280);
        check(!tip(), "scroll left stale timer");
        point(info("ssh-session"), "pointermove");
        await wait(300);
        await checkRemoteInfo(q, info, tip, calls, count);
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        check(!tip(), "Escape failed");
        row("other").querySelector(".task-title").focus();
        info("other").click();
        await wait(20);
        check(
            tip() && !tip().innerText.includes("private preview") && !tip().querySelector("time"),
            "preview or unknown facts exposed",
        );
        await sidebarLanguage(q, "en-US");
        check(
            tip().querySelector("strong").textContent === "Untitled session" &&
                tip().querySelector(".task-meta").textContent.includes("Project unconfirmed"),
            "untranslated missing session title or project",
        );
        point(info("other"), "pointerleave");
        update({
            title: "未命名会话",
            note: "本轮已结束",
            deferReason: "会话正在等待批准",
            updatedAt: 1700000000,
        });
        await wait(20);
        row("local-session").querySelector(".task-title").focus();
        info("local-session").click();
        await wait(20);
        const updated = tip().querySelector("time");
        const before = updated.textContent;
        check(
            tip().querySelector(".task-meta").textContent.includes("Daily sessions"),
            "missing daily project",
        );
        check(
            tip().querySelector("strong").textContent === "未命名会话" &&
                tip().querySelector("[data-task-note]").textContent === "本轮已结束" &&
                tip().querySelector("[data-task-reason]").textContent === "会话正在等待批准",
            "translated user content",
        );
        await sidebarLanguage(q, "zh-CN");
        check(
            updated.isConnected && updated.textContent !== before && calls.length === count,
            "wrong date or unnecessary sidebar request",
        );
        update({ accessId: "new" });
        await wait(20);
        check(!tip(), "access retained a tooltip");
        const title = q('[data-task-id="local-session"]');
        title.focus();
        await wait(70);
        const button = title.parentElement.querySelector(".task-archive");
        point(button, "pointerdown");
        update({ archiveTurnId: "changed" });
        await wait(30);
        click(button);
        await wait(60);
        const notice = () => q(".recent-bubble:popover-open .recent-reason");
        const stale = notice();
        check(calls.length === count && stale, "old gesture submitted a new turn");
        await wait(600);
        point(button, "pointerdown");
        click(button);
        await wait(50);
        const refused = notice();
        check(
            calls[count]?.body?.turnId === "changed" && refused && !stale.isConnected,
            "a deliberate retry at the same point stayed blocked",
        );
        check(refused.textContent.includes("原生拒绝"), "lost the original service error");
        const next = calls.length;
        remote.querySelector(".task-title").focus();
        await wait(80);
        const replacement = remote.querySelector(".task-archive");
        point(replacement, "pointerdown");
        click(replacement);
        await wait(50);
        const moved = notice();
        check(
            calls.length === next && moved && !refused.isConnected,
            "replacement click was silent or submitted another target",
        );
        await checkMovedFeedback(q, notice, moved, calls, next);
        title.focus();
        title.dispatchEvent(new DragEvent("dragstart", { dataTransfer: new DataTransfer() }));
        await wait(20);
        info("local-session").click();
        await wait(10);
        check(!tip() && !q(".task-archive"), "drag kept quick actions");
        title.dispatchEvent(new DragEvent("dragend"));
        await wait(30);
        const archive = remote.querySelector(".task-archive");
        remote.querySelector(".task-title").focus();
        archive.focus();
        archive.click();
        await wait(70);
        check(
            calls[next]?.path === "/api/archive" &&
                calls[next].body.id === "ssh-session" &&
                notice() &&
                !moved.isConnected,
            "wrong host or missing recovery",
        );
        check(notice().textContent.includes("原生拒绝"), "lost the remote service error");
        check(!q(".task-toast,.task-error"), "duplicate inline error");
        const bubble = q(".recent-bubble");
        const root = bubble.getRootNode();
        check(!interactionState("native", root).popup, "bubble blocked native shortcuts");
        const dismiss = bubble.querySelector(".quiet");
        dismiss.focus();
        check(dismiss.matches(":focus"), "bubble close is not focusable");
        dismiss.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
        );
        await until(() => !q(".recent-bubble"), "bubble did not close");
    } finally {
        dispose();
    }
}

export async function exerciseSidebarLink() {
    const { q, dispose, update, calls } = nativeFixture();
    const url = "codex://threads/00000000-0000-4000-8000-000000000001";
    const writes = [];
    Object.defineProperty(navigator, "clipboard", {
        value: {
            async writeText(text) {
                writes.push(text);
                if (writes.length > 1) throw new Error("permission denied");
            },
        },
    });
    try {
        const title = await until(() => q(".task-title"), "missing sidebar title");
        const count = calls.length;
        update({ sessionLink: { url } });
        const copy = await until(() => q(".task-link"), "missing sidebar copy action");
        check(
            getComputedStyle(copy).opacity === "0" &&
                getComputedStyle(copy).pointerEvents === "none" &&
                getComputedStyle(q(".task-info")).opacity === "0",
            "quick action always visible",
        );
        title.focus();
        await wait(180);
        const box = (element) => element.getBoundingClientRect();
        check(
            getComputedStyle(copy).opacity === "1" &&
                getComputedStyle(copy).pointerEvents === "auto" &&
                box(title).right <= box(copy).left &&
                box(copy).right <= box(q(".task-archive")).left,
            "sidebar quick actions hidden or overlapping",
        );
        copy.focus();
        copy.click();
        await until(() => q("#session-link-status").textContent, "missing copy feedback");
        check(writes[0] === url && calls.length === count, "copy navigated or wrote wrong link");
        update({ canArchive: false, accessId: "new" });
        await wait(20);
        check(!q("#session-link-status").textContent, "copy feedback survived access change");
        copy.click();
        check(writes.length === 1, "withdrawn button copied a link");
        q(".task-title").focus();
        await wait(180);
        q(".task-link").click();
        const field = await until(() => q("dialog[open] textarea"), "missing clipboard fallback");
        check(
            field.value === url && field.selectionEnd === url.length,
            "fallback link not selected",
        );
        for (const [language, label] of [
            ["en-US", "Session link"],
            ["zh-CN", "会话链接"],
        ]) {
            await sidebarLanguage(q, language);
            check(
                q("dialog[open] textarea") === field &&
                    field.matches(":focus") &&
                    field.value === url &&
                    field.selectionStart === 0 &&
                    field.selectionEnd === url.length &&
                    writes.length === 2,
                "language change lost the selection or copied again",
            );
            check(field.ariaLabel === label, "untranslated link field");
        }
        update({ sessionLink: { unavailable: "disconnected" } });
        await wait(20);
        check(!q(".task-link") && !field.value && !q("dialog[open]"), "stale link retained");
    } finally {
        dispose();
    }
}
