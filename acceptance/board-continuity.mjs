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
            canArchive: true,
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
    const stop = mount(
        panel,
        request,
        () => {},
        { open: (id) => opened.push(id), close() {} },
        undefined,
        () => {},
    );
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

export async function hiddenSearch(mount) {
    document.body.style.margin = "0";
    const { root, fixed, stop, row } = placementBoard(mount, "360px");
    const find = (selector) => root.querySelector(selector);
    const running = fixed[1];
    try {
        await until(() => row(running), "missing active session");
        find("#view-open").click();
        find("#in-progress-visibility").click();
        find("#board-viewport").scrollLeft = 600;
        find("#filter-toggle").click();
        const search = find("#search");
        await until(() => root.activeElement === search, "search not focused");
        search.value = running.title;
        search.dispatchEvent(new Event("input", { bubbles: true }));
        const reveal = await until(() => find("#reveal-running"), "missing hidden result hint");
        requireInBrowser(!row(running), "search overrode hidden preference");
        requireInBrowser(
            reveal.getBoundingClientRect().right <
                find("#board-collapse").getBoundingClientRect().left,
            "the drawer handle can cover the reveal button",
        );
        reveal.focus();
        reveal.click();
        await until(() => row(running), "running match stayed hidden");
        requireInBrowser(
            root.activeElement === search && find("#board-viewport").scrollLeft === 0,
            "running result did not enter view or search lost focus",
        );
        find("#filter-toggle").click();
        await until(() => !find("#column-in_progress"), "temporary reveal leaked into board");
        requireInBrowser(
            localStorage.getItem("codex-enhancer:hide-in-progress") === "true",
            "search changed the saved visibility preference",
        );
    } finally {
        stop();
    }
}

function finishMotion(cards) {
    for (const card of cards) for (const animation of card.getAnimations()) animation.finish();
}

export const arrivalHelpers = [...queueHelpers, finishMotion];
export const rollbackHelpers = [finishMotion];

export async function quietArrival(mount) {
    const { root, first, next, fixed, stop, row, writes } = placementBoard(mount);
    const arrived = fixed[1];
    const reviews = () => [...root.querySelectorAll("#column-review article")];
    try {
        const initial = await until(() => row(first), "missing initial review");
        const before = initial.getBoundingClientRect().top;
        initial.querySelector(".card-more").click();
        const command = root.activeElement;
        Object.assign(arrived, { state: "review", automaticState: "review", createdAt: 500 });
        next.readOnly = true;
        root.getElementById("refresh").click();
        await until(() => reviews().includes(row(arrived)), "arrival was hidden");
        requireInBrowser(
            reviews()[0] === initial &&
                reviews()[1] === row(next) &&
                command === root.activeElement &&
                command.matches("[role=menuitem]") &&
                Math.abs(initial.getBoundingClientRect().top - before) < 1,
            "new arrival displaced the open review menu",
        );
        requireInBrowser(
            !row(next).querySelector("[data-command=move-deferred]") &&
                root.querySelector("#column-review .column-count").textContent.trim() === "4",
            "holding the reading order froze permissions or counts",
        );
        root.getElementById("project-filter").focus();
        await until(() => reviews()[0] === row(arrived), "time order did not resume");
        finishMotion(reviews());
        const archive = initial.querySelector(".archive-check");
        archive.focus();
        requireInBrowser(root.activeElement === archive, "could not focus archive");
        first.accessId = "replacement";
        root.getElementById("refresh").click();
        await until(() => row(first) !== initial, "old visit survived replacement");
        requireInBrowser(
            !row(first).contains(root.activeElement) && !writes.length,
            "action focus transferred to a new visit",
        );
    } finally {
        stop();
    }
}

export async function reviewRollback(mount) {
    const panel = document.querySelector("main");
    panel.style.height = "520px";
    const { sessions, request, writes } = reviewQueue();
    for (let i = 3; i < 17; i++) {
        const id = crypto.randomUUID();
        sessions.push({ ...sessions[0], id, threadId: id, createdAt: 30 - i });
    }
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const rows = () => [...root.querySelectorAll("#column-review article")];
    try {
        await until(() => rows().length === 17, "missing long queue");
        const current = rows()[7].querySelector(".archive-check");
        const next = rows()[8].querySelector(".archive-check");
        const list = current.closest(".cards");
        list.scrollTop =
            current.getBoundingClientRect().top - list.getBoundingClientRect().top - 140;
        current.focus({ preventScroll: true });
        const y = current.getBoundingClientRect().top;
        current.click();
        await until(() => root.activeElement === next, "no handoff in the scrolled column");
        finishMotion(rows());
        writes[0].resolve({ item: { id: writes[0].id, status: "rejected" } });
        await until(() => rows().length === 17, "rejected card not restored");
        finishMotion(rows());
        requireInBrowser(
            root.activeElement === next &&
                Math.abs(next.getBoundingClientRect().top - y) <= 1 &&
                rows()[7].dataset.id === writes[0].id,
            "rejection moved the current archive target",
        );
    } finally {
        stop();
    }
}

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

export async function stackPlacement(mount) {
    const { work, sessions, row, root, stop, writes } = placementBoard(mount);
    try {
        await until(() => row(work), "missing Work session");
        function add(createdAt) {
            const id = crypto.randomUUID();
            const card = { ...work, id, threadId: id, createdAt };
            sessions.push(card);
            return card;
        }
        for (const time of [201, 202, 203]) add(time);
        const next = add(100);
        root.querySelector("#refresh").click();
        await until(() => root.querySelector(".running-fold"), "sixth card not folded");
        requireInBrowser(!row(next), "last card visible before moving the fifth");
        chooseCardCommand(row(work), "move-review");
        await until(() => row(next), "no replacement for the fifth card");
        requireInBrowser(
            root.activeElement === row(next).querySelector(".card-more") && writes.length === 1,
            "focus missed the promoted card at the fold",
        );
        writes[0].resolve({
            ok: true,
            session: { ...work, version: work.version + 1, state: "review" },
        });
    } finally {
        stop();
    }
}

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
