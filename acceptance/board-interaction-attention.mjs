import { legacySectionNames } from "../src/extensions/placement.ts";
import { mountEnhancerBoard } from "../src/ui/entry/desktop/mount.ts";
import { mountTaskSidebar } from "../src/ui/entry/desktop/tasks.ts";
import { createSessionChanges } from "../src/ui/session-changes.ts";

function check(value, message) {
    if (!value) throw new Error(message);
}
const tick = () => new Promise((done) => setTimeout(done, 15));
async function until(test, message) {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (test()) return;
        await tick();
    }
    throw new Error(message);
}

const accountScope = "b".repeat(64);
function session(title, state, options = {}) {
    const id = crypto.randomUUID();
    return {
        id,
        threadId: id,
        hostId: "local",
        hostLabel: "本机",
        accountScope,
        accessId: "first",
        title,
        state,
        projectId: null,
        source: "codex",
        lifecycleManaged: true,
        readOnly: false,
        canOpen: true,
        canArchive: true,
        canDefer: false,
        note: "原始备注",
        sectionVersion: "first",
        version: 1,
        inputVersion: 1,
        updatedAt: 1000,
        createdAt: 1,
        presence: "present",
        ...options,
    };
}

function sessions() {
    return {
        running: session("运行", "in_progress", { canDefer: true }),
        waiting: session("等待", "blocked", { followUp: true }),
        review: session("完成", "review", {
            canDefer: true,
            hasUnreadTurn: true,
            hasSideChatError: true,
            followUp: true,
        }),
        failed: session("失败", "blocked", { canDefer: true }),
        deferred: session("搁置", "deferred", {
            automaticState: "blocked",
            canDefer: true,
            deferReason: "等外部回复",
        }),
        previous: session("缺少目标", "deferred"),
        idle: session("新分支", null),
        revoked: session("已断开", "review", { canOpen: false, canDefer: true, readOnly: true }),
        work: session("Work", "in_progress", {
            source: "cloud",
            cloudSource: "work",
            cloudManaged: true,
            cloudExecution: "in_progress",
        }),
    };
}

function host() {
    const cards = sessions();
    const pending = Promise.withResolvers();
    const readback = Promise.withResolvers();
    const writes = [],
        opened = [];
    let rows = Object.values(cards);
    let notify;
    const snapshot = () => ({
        accountScope,
        states: legacySectionNames,
        sessions: structuredClone(rows),
        health: { connected: true },
        projectCatalog: { loaded: true, items: [] },
    });
    const changes = createSessionChanges();
    function publish(next = rows) {
        rows = next;
        notify();
        changes.nativeChanged();
    }
    function save(body) {
        writes.push(body);
        return pending.promise;
    }
    const tasks = {
        snapshot,
        accountScope: () => accountScope,
        cloudEnabled: () => true,
        subscribe(accept) {
            notify = () => accept(snapshot(), false);
            notify();
            return () => {};
        },
        async activate() {},
        async refresh() {
            if (writes.length) await readback.promise;
            notify();
            return snapshot();
        },
        async open(id) {
            opened.push(id);
        },
        save,
    };
    const request = async (path, body) => {
        if (path === "/api/sessions") {
            if (writes.length) await readback.promise;
            return snapshot();
        }
        if (path === "/api/state") return save(body);
        return {};
    };
    return { cards, readback, pending, writes, opened, changes, tasks, request, publish };
}

function mount(fixture) {
    const panel = document.createElement("main");
    const sidebar = document.createElement("aside");
    document.body.append(panel, sidebar);
    const { tasks, changes, request } = fixture;
    const close = mountEnhancerBoard(
        panel,
        request,
        () => {},
        {
            async open(id) {
                await tasks.open(id);
                return true;
            },
            close() {},
        },
        undefined,
        undefined,
        changes,
    );
    const detach = mountTaskSidebar(
        {
            container: sidebar,
            setNativeSectionsHidden() {},
            watchEnhancer(accept) {
                accept(true);
                return () => {};
            },
        },
        tasks,
        () => {},
        () => () => {},
        changes,
    );
    return {
        board: panel.firstElementChild.shadowRoot,
        sidebar: sidebar.shadowRoot,
        dispose() {
            detach();
            close();
            sidebar.remove();
            panel.remove();
        },
    };
}

function surface(ui, name) {
    const desktop = name === "board";
    const root = ui[name];
    const find = (selector) => root.querySelector(selector);
    const row = ({ id }) => find(desktop ? `.card[data-id="${id}"]` : `[data-task-id="${id}"]`);
    const column = (key) => find(desktop ? `#column-${key}` : `[data-task-state="${key}"]`);
    const inColumn = (card, key) => column(key)?.contains(row(card));
    function begin(card) {
        const dataTransfer = new DataTransfer();
        const fire = (target, type) =>
            target.dispatchEvent(
                new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
            );
        const started = fire(row(card), "dragstart");
        return {
            started,
            async over(state) {
                const item = column(state);
                fire(item, "dragover");
                await tick();
                return item.matches(".drop-target,[data-drop-target]");
            },
            drop: (state) => fire(column(state), "drop"),
            stop: () => fire(row(card), "dragend"),
        };
    }
    const open = (card) => (desktop ? row(card).querySelector(".card-title") : row(card)).click();
    return { row, begin, find, inColumn, open };
}

async function deferralHint(view, card) {
    const row = view.row(card);
    const button = row.querySelector(".sticky-strip .sticky-note.sticky-empty:enabled");
    check(
        button?.ariaLabel &&
            button.textContent.trim() &&
            button.checkVisibility({ checkOpacity: true }),
        "blank deferral lost its visible prompt",
    );
    button.click();
    const field = () => view.find("#editor[open] #defer-reason");
    await until(field, "blank deferral did not open");
    const hint = field().placeholder;
    check(
        !field().value && hint.trim() && button.textContent === hint,
        "the visible reminder must remain a placeholder in the editor",
    );
    view.find("#editor #cancel").click();
    await until(() => {
        const editor = view.find("#editor[open]");
        for (const animation of editor?.getAnimations() ?? []) animation.finish();
        return !editor;
    }, "blank deferral did not close");
    return hint;
}

async function checkOpening(view, fixture) {
    const { idle, revoked, review, waiting, previous } = fixture.cards;
    await until(() => view.row(idle) && view.row(review), "missing initial cards");
    const original = view.find(".column") && (await deferralHint(view, previous));
    const row = view.row(review);
    const unread = row.querySelector(".session-unread[aria-label][title]");
    check(
        unread && getComputedStyle(unread).backgroundColor !== "rgba(0, 0, 0, 0)",
        "unread indicator missing",
    );
    check(
        row.querySelector(".side-chat-failure[title]") && view.inColumn(review, "review"),
        "side chat changed main placement",
    );
    check(
        !row.textContent.includes("有新输入") && !view.row(waiting).textContent.includes("待复核"),
        "duplicate input notice",
    );
    const input = view.row(waiting).querySelector(".follow");
    if (view.find(".column")) check(input?.textContent === "有新输入", "input caption lost");
    view.open(revoked);
    view.open(idle);
    await until(() => fixture.opened.length, "plain session cannot open");
    check(fixture.opened.join() === idle.id, "opened inaccessible session");
    fixture.publish([idle]);
    await until(() => !view.row(review) && view.row(idle), "plain session disappeared on refresh");
    check(
        !view.find(".column,[data-task-state],#jump button,.history-scan,#session-recovery"),
        "false zero columns or extra status",
    );
    fixture.publish(Object.values(fixture.cards));
    await until(() => view.row(review), "columns missing after refresh");
    if (original)
        check((await deferralHint(view, previous)) === original, "refresh changed the reminder");
}

async function checkDrag(view, { cards, writes }) {
    const targets = {
        review: ["deferred"],
        failed: ["deferred"],
        deferred: ["blocked"],
        work: ["review", "blocked", "deferred"],
    };
    for (const [key, card] of Object.entries(cards)) {
        const allowed = targets[key] ?? [];
        const drag = view.begin(card);
        check(
            drag.started === !!allowed.length && drag.started === view.row(card).draggable,
            `${key} drag eligibility`,
        );
        if (drag.started) {
            for (const state of Object.keys(legacySectionNames))
                check((await drag.over(state)) === allowed.includes(state), `${key} -> ${state}`);
        }
        drag.stop();
        await tick();
    }
    view.begin(cards.deferred).drop("review");
    view.begin(cards.review).drop("in_progress");
    await tick();
    check(!writes.length && !view.find("#editor[open]"), "invalid drop forged a state");
}

async function checkEditorSurface(view, card) {
    const row = view.row(card);
    const edit = row.querySelector('[data-action="edit-note"]');
    if (card.state === "in_progress") {
        check(!edit && !row.textContent.includes(card.note), "running card exposed the note");
        row.querySelector('[data-action="card-more"]').click();
        const command = () =>
            row.querySelector('.dropdown-panel:popover-open [data-command="edit-note"]:enabled');
        await until(command, "running card lost the edit note command");
        command().click();
    } else edit.click();
    await until(() => view.find("#editor[open] #note"), "note editor did not open");
    const dialog = view.find("#editor[open]");
    check(dialog.querySelector("#note").value === card.note, "editor lost the original note");
    const surface = getComputedStyle(dialog).backgroundColor;
    const ink = getComputedStyle(dialog).color;
    check(
        /^rgb\(/.test(surface) && surface !== ink,
        "editor must fully cover the underlying conversation",
    );
    check(!dialog.querySelector("#defer-reason"), "note editor offers deferral");
    for (const field of ["#note", "#save"]) {
        const style = getComputedStyle(dialog.querySelector(field));
        check(
            style.backgroundColor !== surface &&
                style.backgroundColor !== style.color &&
                !style.backgroundColor.startsWith("rgba(") &&
                style.borderTopWidth !== "0px",
            `editor control lost its visible background or border: ${field}`,
        );
    }
    dialog.querySelector("#cancel").click();
    await until(() => !view.find("#editor[open]"), "note editor did not close");
}

async function staleMove(view, fixture) {
    const { review } = fixture.cards;
    const drag = view.begin(review);
    review.canDefer = false;
    fixture.publish();
    await tick();
    drag.drop("deferred");
    await tick();
    check(!fixture.writes.length && !view.find("#editor[open]"), "used old drag permission");
    review.canDefer = true;
    fixture.publish();
    await until(() => view.row(review).draggable, "deferral permission did not return");
    const stale = view.begin(review);
    review.version++;
    fixture.publish();
    await tick();
    stale.drop("deferred");
    await tick();
    check(
        !fixture.writes.length && !view.find("#editor[open]") && view.inColumn(review, "review"),
        "stale drop applied to a newer revision",
    );
}

function checkMove(write, card, target, intent) {
    check(
        write.id === card.id &&
            write.sectionVersion === card.sectionVersion &&
            write.version === card.version &&
            write.inputVersion === card.inputVersion &&
            write.intent === intent &&
            (card.cloudManaged ? write.cloudState === target : !("cloudState" in write)),
        `${intent} lost the original target or revision`,
    );
    check(
        !("state" in write) && !("note" in write) && !("deferReason" in write),
        `${intent} sent extra fields: ${Object.keys(write).join(", ")}`,
    );
}

function checkReminder(row, note) {
    const reminder = row.querySelector(".sticky-strip .sticky-empty:disabled");
    check(
        reminder?.ariaLabel &&
            reminder.textContent.trim() &&
            !row.querySelector(".card-actions .sticky-paper"),
        "pending deferral needs a visible reminder before editing is enabled",
    );
    check(row.textContent.includes(note), "drop erased the note");
}

async function rollback(view, fixture, both, key, target, intent) {
    const card = fixture.cards[key];
    const placed = (state) => both.every((source) => source.inColumn(card, state));
    const locked = () => both.every((source) => !source.row(card).draggable);
    await until(() => placed(card.state), "missing initial placement");
    view.begin(card).drop(target);
    await until(
        () => fixture.writes.length && placed(target),
        `${key} -> ${target} not projected directly in both views`,
    );
    checkMove(fixture.writes[0], card, target, intent);
    check(
        locked() && both.every((source) => !source.find("dialog[open]")),
        "drop opened a dialog or allowed a second move",
    );
    if (target === "deferred") checkReminder(both[0].row(card), card.note);
    fixture.pending.reject(new Error("写入失败"));
    await tick();
    check(
        (card.cloudManaged || placed(card.state)) && locked(),
        "failed move must revert while waiting for readback and still prevent another write",
    );
    fixture.readback.resolve();
    await until(
        () =>
            placed(card.state) &&
            view.find(".recent-bubble:popover-open")?.textContent.includes("写入失败"),
        "failed move not restored",
    );
    const row = both[0].row(card);
    const sticky = row.querySelector('[data-action="edit-defer-reason"]');
    if (card.state === "in_progress") await checkEditorSurface(both[0], card);
    else check(row.textContent.includes(card.note), "rollback lost the note");
    check(
        (card.deferReason ? sticky?.textContent === card.deferReason : !sticky) &&
            both.every((source) => source.row(card).draggable) &&
            fixture.writes.length === 1,
        "rollback lost data, retained a false reminder or repeated a write",
    );
}

export async function exerciseAttention(name) {
    for (const [key, target, intent] of [
        ["review", "deferred", "defer"],
        ["work", "deferred", "set-cloud-state"],
        ["deferred", "blocked", "resume-automatic"],
    ]) {
        const fixture = host();
        const ui = mount(fixture);
        const view = surface(ui, name);
        try {
            if (key === "review") {
                await checkOpening(view, fixture);
                if (name === "board") await checkEditorSurface(view, fixture.cards.review);
                await checkDrag(view, fixture);
                await staleMove(view, fixture);
            }
            const both = [surface(ui, "board"), surface(ui, "sidebar")];
            await rollback(view, fixture, both, key, target, intent);
        } finally {
            fixture.readback.resolve();
            ui.dispose();
        }
    }
}
