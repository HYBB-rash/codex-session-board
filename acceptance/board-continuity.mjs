export async function narrowBoard(mount) {
    const { root, fixed, stop } = placementBoard(mount, "360px");
    const find = (selector) => root.querySelector(selector);
    const viewport = find("#board-viewport");
    const visible = (state) => {
        const box = find(`#column-${state}`).getBoundingClientRect();
        const bounds = viewport.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
    };
    const toggle = () => {
        find("#view-open").click();
        find("#in-progress-visibility").click();
    };
    try {
        await until(() => find("#column-review article"), "missing review");
        viewport.scrollLeft = find("#column-review").offsetLeft - find("#board").offsetLeft;
        viewport.dispatchEvent(new Event("scrollend"));
        requireInBrowser(visible("review"), "review not visible at start");
        toggle();
        await until(() => !find("#column-in_progress"), "running still visible");
        requireInBrowser(visible("review"), "hiding running displaced the review column");
        toggle();
        await until(() => find("#column-in_progress"), "running not restored");
        requireInBrowser(visible("review"), "showing running displaced the review column");
        find("#filter-toggle").click();
        const search = find("#search");
        await until(() => root.activeElement === search, "missing search focus");
        search.value = fixed[0].title;
        search.dispatchEvent(new Event("input", { bubbles: true }));
        await until(() => visible("blocked"), "only search hit was offscreen");
        requireInBrowser(root.activeElement === search, "revealing the match stole search focus");
        fixed[0].state = "review";
        find("#refresh").click();
        await until(
            () => find("#column-review article")?.dataset.id === fixed[0].id,
            "refresh lost search hit",
        );
        requireInBrowser(visible("blocked"), "passive publication scrolled to another column");
    } finally {
        stop();
    }
}

function placementSessions() {
    const sessions = [];
    const make = (state, extra = {}) => {
        const id = crypto.randomUUID();
        const card = {
            ...initialCard(),
            id,
            threadId: id,
            state,
            automaticState: state,
            accessId: "one",
            source: "codex",
            createdAt: 200 - sessions.length,
            title: `会话 ${sessions.length}`,
            canDefer: state === "review",
            ...extra,
        };
        sessions.push(card);
        return card;
    };
    const first = make("review");
    const next = make("review");
    const stopped = make("blocked", { canDefer: true });
    const fixed = [make("blocked"), make("in_progress"), make("review", { readOnly: true })];
    const work = make("in_progress", {
        source: "cloud",
        cloudSource: "work",
        cloudManaged: true,
        hostId: "chatgpt-work",
        cloudExecution: "blocked",
        manual: true,
    });
    return { sessions, first, next, stopped, fixed, work };
}

function placementBoard(mount, width = "1240px") {
    const panel = document.querySelector("main");
    panel.style.cssText = `width:${width};height:640px`;
    const states = {
        in_progress: "进行中",
        review: "待审阅",
        deferred: "待处理",
        blocked: "已阻塞",
    };
    const data = placementSessions();
    const writes = [];
    const opened = [];
    const request = async (path, body) => {
        if (path === "/api/state") {
            const receipt = Promise.withResolvers();
            writes.push({ ...receipt, body });
            return receipt.promise;
        }
        return {
            sessions: structuredClone(data.sessions),
            states,
            cloudEnabled: true,
            cloudIssues: [],
            health: { connected: true },
            projectCatalog: { loaded: true, items: [] },
        };
    };
    const stop = mount(panel, request, () => {}, { open: (id) => opened.push(id), close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const row = (card) => root.querySelector(`article[data-id="${card.id}"]`);
    return { ...data, row, writes, opened, stop, root };
}

function rejectRepeat(element) {
    const held = new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
        cancelable: true,
    });
    requireInBrowser(!element.dispatchEvent(held), "held Enter repeated a menu command");
}

async function checkMenuRevision({ next, row, root, writes }) {
    const trigger = row(next).querySelector(".card-more");
    trigger.click();
    const old = row(next).querySelector(":popover-open [data-command=move-deferred]");
    rejectRepeat(old);
    next.version++;
    root.getElementById("refresh").click();
    await until(() => !root.querySelector(":popover-open"), "new revision kept the menu open");
    old.click();
    requireInBrowser(
        writes.length === 1 && root.activeElement === trigger,
        "invalidated menu wrote or lost its trigger",
    );
}

export const queueHelpers = [placementSessions, placementBoard];

function checkEligibility({ fixed, stopped, row, work }) {
    for (const card of fixed)
        requireInBrowser(!row(card).querySelector("[data-command^=move-]"), "unsafe move");
    requireInBrowser(
        row(stopped).querySelector("[data-command=move-deferred]"),
        "definitive failure lost deferral",
    );
    requireInBrowser(
        row(work).querySelectorAll("[data-command^=move-]").length === 3,
        "missing Work destinations",
    );
}

export const placementHelpers = [
    ...queueHelpers,
    checkMenuRevision,
    rejectRepeat,
    checkEligibility,
];

export async function menuPlacement(mount) {
    const board = placementBoard(mount);
    const { first, next, work, row, writes, opened, stop, root } = board;
    try {
        await until(() => row(work), "missing Work session");
        checkEligibility(board);
        rejectRepeat(row(first).querySelector(".card-title"));
        chooseCardCommand(row(first), "move-deferred");
        await until(() => row(first)?.closest("#column-deferred"), "deferral was not immediate");
        const trigger = row(next).querySelector(".card-more");
        requireInBrowser(
            root.activeElement === trigger &&
                writes[0].body.intent === "defer" &&
                writes[0].body.id === first.id,
            "deferral did not hand off to the next review",
        );
        rejectRepeat(trigger);
        Object.assign(first, { state: "deferred", canDefer: false, version: first.version + 1 });
        writes[0].resolve({ ok: true, session: structuredClone(first) });
        await until(() => row(first)?.querySelector("[data-command=move-review]"), "missing undo");
        await checkMenuRevision(board);
        chooseCardCommand(row(first), "move-review");
        await until(() => row(first)?.closest("#column-review"), "undo ignored native placement");
        requireInBrowser(writes[1].body.intent === "resume-automatic", "wrong undo intent");
        requireInBrowser(root.activeElement.matches(".column-sort"), "empty column lost focus");
        rejectRepeat(root.activeElement);
        writes[1].reject(new Error("保存失败"));
        await until(() => row(first)?.closest("#column-deferred"), "undo failure lost card");
        await until(() => row(work)?.querySelector("[data-command=resume-automatic]"), "no resume");
        chooseCardCommand(row(work), "resume-automatic");
        await until(() => writes.length === 3, "missing Work request");
        requireInBrowser(
            !opened.length && writes[2].body.intent === "resume-automatic",
            "placement triggered another action",
        );
        writes[2].resolve({
            ok: true,
            session: { ...work, version: work.version + 1, manual: false },
        });
    } finally {
        stop();
    }
}
