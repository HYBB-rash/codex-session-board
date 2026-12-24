function reviewQueue() {
    const sessions = Array.from({ length: 3 }, (_, index) => {
        const id = crypto.randomUUID();
        return {
            ...initialCard(),
            id,
            threadId: id,
            accessId: "current",
            title: `Review ${index}`,
            canArchive: index < 2,
            createdAt: 30 - index,
        };
    });
    const writes = [];
    const request = async (path, args) => {
        if (path === "/api/sessions")
            return {
                states: { review: "待审阅" },
                sessions: structuredClone(sessions),
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (path === "/api/archive") {
            const receipt = Promise.withResolvers();
            writes.push({ ...receipt, id: args.id });
            return receipt.promise;
        }
        return {};
    };

    return { writes, request, sessions };
}

async function checkFirstArchive({ root, rows, writes, button, first, second }) {
    button(first).focus();
    button(first).click();
    await until(() => rows().length === 2, "first archive stalled");
    requireInBrowser(
        root.activeElement === button(second) && writes[0].id === first.dataset.id,
        "archive did not keep the next review within keyboard reach",
    );

    const held = new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
        cancelable: true,
    });
    requireInBrowser(!button(second).dispatchEvent(held), "held Enter repeated archive");
}

export async function continuousReview(mount) {
    const panel = document.querySelector("main");
    panel.style.height = "620px";
    const { writes, sessions, request } = reviewQueue();
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const rows = () => [...root.querySelectorAll("#column-review article.card")];
    const button = (card) => card.querySelector(".archive-check");
    try {
        await until(() => rows().length === 3, "missing review queue");
        const [first, second, third] = rows();
        const top = first.getBoundingClientRect().top;
        await checkFirstArchive({ root, rows, writes, button, first, second });
        for (const animation of second.getAnimations()) animation.finish();
        sessions.shift();
        writes[0].resolve({ item: { id: first.dataset.id, status: "archived" } });
        await until(
            () => Math.abs(second.getBoundingClientRect().top - top) < 1,
            "next review did not settle at the same position",
        );
        requireInBrowser(
            writes.length === 1 && root.activeElement === button(second),
            "the first receipt changed focus or sent another archive",
        );
        button(second).click();
        await until(() => rows().length === 1, "second archive stalled");
        requireInBrowser(
            root.activeElement === third.querySelector(".card-title") && writes.length === 2,
            "a disabled archive received focus or skipped the next review",
        );
        writes[1].resolve({ item: { id: second.dataset.id, status: "rejected" } });
        await until(() => rows().length === 2, "rejection did not restore review");
        requireInBrowser(
            root.activeElement === third.querySelector(".card-title"),
            "rejection moved the current reading target",
        );
    } finally {
        stop();
    }
}

function nativeCards() {
    const accountScope = "a".repeat(64);
    const project = { id: "example", label: "项目甲", paths: ["/tmp/board"], hostId: "local" };
    const make = (title, state, extra = {}) => {
        const id = crypto.randomUUID();
        return {
            ...initialCard(),
            id,
            threadId: id,
            accountScope,
            accessId: "test",
            source: "codex",
            projectId: project.id,
            createdAt: 1798102800,
            title,
            state,
            automaticState: state,
            catalogCurrent: true,
            note: "",
            ...extra,
        };
    };
    const result = "<strong>保留原文</strong>";
    const running = make("整理文件", "in_progress", {
        note: "私人提示",
        followUp: true,
        reviewExcerpt: result,
        previewTurnId: "old",
    });
    const review = make("核对回复", "review", { reviewExcerpt: result, previewTurnId: "new" });
    const deferred = make("稍后继续", "deferred", { deferReason: "等周五" });
    const blocked = make("需要确认", "blocked", { reason: "等待你批准后继续执行。" });

    return { accountScope, project, make, result, running, review, deferred, blocked };
}

function examples() {
    const cards = nativeCards();
    const { make, running, review, deferred, blocked, result } = cards;
    const work = {
        source: "cloud",
        cloudSource: "work",
        cloudManaged: true,
        hostId: "chatgpt-work",
        projectId: null,
        reason: "需要你的回答",
    };
    const confirmed = make("Work 等待输入", "blocked", { ...work, cloudExecution: "blocked" });
    const workReview = make("Work 回复", "review", {
        ...work,
        reviewExcerpt: result,
        cloudExecution: "review",
    });
    const other = make("手动管理", "blocked", { ...work, cloudExecution: "review", manual: true });
    const sessions = [
        running,
        review,
        deferred,
        blocked,
        confirmed,
        other,
        workReview,
        make("Work 只读", "review", { ...work, readOnly: true, reviewExcerpt: result }),
        make("等待补充", "deferred"),
        make("待核对", "review", { reviewExcerpt: "未核实" }),
        make("已撤权", "review", { readOnly: true, reviewExcerpt: result, previewTurnId: "old" }),
    ];

    return { ...cards, confirmed, sessions, work, workReview };
}

function cardReads({ accountScope, project, sessions }) {
    const calls = [];
    let failed = false;
    const request = async (path) => {
        calls.push(path);
        if (path !== "/api/sessions") return {};
        if (failed) throw new Error("读取中断");
        return {
            accountScope,
            states: {
                in_progress: "进行中",
                review: "待审阅",
                deferred: "待处理",
                blocked: "已阻塞",
            },
            sessions: structuredClone(sessions),
            health: { connected: true },
            projectCatalog: { loaded: true, items: [project] },
            cloudEnabled: true,
            cloudActiveStatus: "complete",
        };
    };

    return {
        request,
        calls,
        fail() {
            failed = true;
        },
    };
}

function checkContent(
    { row, find, root },
    { running, review, deferred, blocked, result, work, project, confirmed, workReview },
) {
    const content = (item, selector) => row(item).querySelector(selector)?.textContent;
    const excerpt = (item) => content(item, ".card-excerpt");
    requireInBrowser(
        !row(running).querySelector(".follow, .project-tag, .card-note, .card-excerpt") &&
            content(running, ".card-title") === running.title,
        "running card contains reading distractions",
    );
    requireInBrowser(
        excerpt(review) === result &&
            !row(review).querySelector("strong") &&
            excerpt(blocked) === blocked.reason &&
            excerpt(confirmed) === work.reason &&
            excerpt(workReview) === result &&
            root.querySelectorAll(".card-excerpt").length === 4,
        "missing, untrusted or non-literal card content",
    );
    requireInBrowser(
        content(review, ".project-tag summary")?.includes(project.label) &&
            content(deferred, ".sticky-strip") === deferred.deferReason &&
            root.querySelectorAll("#column-deferred .card > .sticky-strip:first-child").length ===
                2 &&
            find(".sticky-strip .sticky-empty span")?.textContent.trim() &&
            !find(".column:not(#column-deferred) .sticky-paper") &&
            !find("article time") &&
            !find("article .card-note"),
        "missing origin or sticky, or extra placeholders",
    );
}

async function checkActions({ row, find, root, calls }, { review, project, blocked: blockedCard }) {
    const card = row(review);
    const title = card.querySelector(".card-title");
    const visible = () =>
        card.querySelector(".card-actions").checkVisibility({ checkOpacity: true });
    const bounds = () => JSON.stringify([card, title].map((node) => node.getBoundingClientRect()));
    const before = bounds();
    const direct = matchMedia("(hover: none), (any-pointer: coarse)").matches;
    requireInBrowser(visible() === direct, "idle controls do not match pointer capabilities");
    if (direct)
        requireInBrowser(card.querySelector(".card-more").offsetHeight >= 40, "small touch target");
    title.focus({ preventScroll: true });
    requireInBrowser(visible() && before === bounds(), "focus did not reveal controls in place");
    const trigger = chooseCardCommand(card, "session-info");
    await until(() => find(".session-info[open]"), "missing session information");
    requireInBrowser(
        find(".session-info time")?.dateTime === new Date(review.createdAt * 1000).toISOString() &&
            find(".session-info").textContent.includes(project.label),
        "missing date or project",
    );
    const dialog = find(".session-info");
    const close = find(".session-info button");
    const requests = calls.length;
    const blocked = row(blockedCard).querySelector(".card-excerpt");
    const running = find(".running-ring").closest(".card-title");
    for (const [lang, info, state, reason] of [
        ["en-US", "Session details", "In progress", "Waiting for your approval to continue."],
        ["zh-CN", "会话信息", "进行中", "等待你批准后继续执行。"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "card language did not update");
        requireInBrowser(
            find(".session-info[open]") === dialog &&
                root.activeElement === close &&
                requests === calls.length &&
                row(review) === card &&
                title.textContent === review.title &&
                card.querySelector(".card-excerpt").textContent === review.reviewExcerpt,
            "switching language interrupted card details or replaced user content",
        );
        requireInBrowser(
            dialog.ariaLabel === info &&
                running.ariaDescription === state &&
                blocked.textContent === reason,
            "card labels or blocker were not translated",
        );
    }
    close.click();
    await until(
        () => !find(".session-info[open]") && root.activeElement === trigger,
        "information did not return focus",
    );
    chooseCardCommand(card, "session-info");
    await until(() => find(".session-info[open]"), "cannot immediately reopen session information");
    find(".session-info button").click();
    requireInBrowser(
        !calls.some((path) => path.includes("preview")),
        "opening the information fetched replies",
    );
}

export const reviewHelpers = [reviewQueue, checkFirstArchive];
export const cardHelpers = [nativeCards, examples, cardReads, checkContent, checkActions];

function runningCards() {
    const cards = examples();
    const { running, make, sessions, work } = cards;
    running.createdAt++;
    running.title = "核对项目列表的搜索结果";
    const pending = make("刚提交的 Work 会话", "in_progress", {
        ...work,
        readOnly: true,
        canOpen: false,
        cloudExecution: "in_progress",
    });
    const manual = make(running.title, "in_progress", { ...work, manual: true });
    sessions.push(
        pending,
        manual,
        make("Work 已结束", "in_progress", { ...work, manual: true, cloudExecution: "review" }),
        make("来源待确认", "in_progress", {
            ...work,
            cloudSource: "unknown",
            cloudExecution: "in_progress",
        }),
        make("执行待确认", "in_progress", { automaticState: undefined }),
        make("目录待确认", "in_progress", { catalogCurrent: false }),
        make("当前访问不可用", "in_progress", { canOpen: false }),
        make("归档记录", "in_progress", { archived: true }),
        make("正在等待输入", "in_progress", { automaticState: "blocked" }),
        make("仅旁聊执行", "review", {
            sideChatActivity: { items: [{ threadId: "child", title: "旁聊", state: "running" }] },
        }),
    );
    return { ...cards, pending, manual };
}

function checkTitleLayout(title, plain, marker) {
    plain.style.width = "max-content";
    const width = Math.ceil(plain.getBoundingClientRect().width);
    const line = parseFloat(getComputedStyle(title).lineHeight);
    for (const size of [width, width * 0.6]) {
        title.style.width = plain.style.width = `${size}px`;
        const rect = title.getBoundingClientRect();
        const box = marker.getBoundingClientRect();
        requireInBrowser(
            rect.height === plain.getBoundingClientRect().height &&
                Math.abs(box.top + box.height / 2 - rect.top - line / 2) < 1,
            "ring added a line or moved away from the first line",
        );
    }
    title.style.zoom = "0.9";
    requireInBrowser(
        title.querySelector(".running-label").offsetHeight > line,
        "fractional zoom dropped the second line of a running title",
    );
    title.style.removeProperty("zoom");
    title.style.removeProperty("width");
    plain.style.removeProperty("width");
}

function checkRunningTitle(root, marker, { running, manual }) {
    const title = marker.closest(".card-title");
    const plain = root.querySelector(`article[data-id="${manual.id}"] .card-title`);
    checkTitleLayout(title, plain, marker);
    const box = marker.getBoundingClientRect();
    requireInBrowser(
        title.textContent === running.title &&
            title.ariaDescription?.trim() &&
            marker.getAttribute("aria-hidden") === "true" &&
            !title.querySelector("[tabindex], button, a"),
        "the ring changed the title, tab order or accessible status",
    );
    requireInBrowser(
        root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === title,
        "ring intercepted the title action",
    );
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animation = marker.getAnimations()[0];
    const timing = animation?.effect.getTiming();
    requireInBrowser(
        reduced
            ? !animation
            : timing?.iterations === Infinity &&
                  timing.duration === 2400 &&
                  getComputedStyle(marker).animationTimingFunction === "linear",
        "running motion ignored system preference or changed pace",
    );
    return { title, animation };
}

async function checkRunningRefresh({ root, ring, count, refresh }, cards) {
    const { running, pending, manual } = cards;
    await until(() => root.querySelector(`[data-id="${manual.id}"]`), "missing manual card");
    const marker = ring(running);
    requireInBrowser(marker && ring(pending) && count() === 2, "incorrect running indicators");
    const { title, animation } = checkRunningTitle(root, marker, cards);
    title.focus({ preventScroll: true });
    pending.cloudExecution = undefined;
    manual.cloudExecution = "in_progress";
    refresh();
    const added = await until(() => ring(manual), "confirmed Work execution not reflected");
    requireInBrowser(
        !ring(pending) &&
            count() === 2 &&
            ring(running) === marker &&
            marker.getAnimations()[0] === animation &&
            root.activeElement === title,
        "refresh kept stale motion, restarted it or moved focus",
    );
    if (!animation) return;
    for (const ring of [marker, added]) ring.dispatchEvent(new AnimationEvent("animationstart"));
    requireInBrowser(
        animation.startTime !== null && added.getAnimations()[0]?.startTime === animation.startTime,
        "starting a new ring did not synchronize it with the other running sessions",
    );
}

export const runningHelpers = [
    nativeCards,
    examples,
    cardReads,
    runningCards,
    checkTitleLayout,
    checkRunningTitle,
    checkRunningRefresh,
];

async function checkRunningToggle({ root, count, rows, runs, fold, calls }) {
    await until(() => count() === "15", "running column did not count all sessions");
    const first = rows();
    requireInBrowser(
        first.length === 5 &&
            first.every((node, i) => node.dataset.id === runs[i].id) &&
            root.querySelectorAll(".running-ring").length === 5 &&
            fold()?.dataset.remaining === "10" &&
            fold().ariaExpanded === "false",
        "default running stack did not retain the first five sorted cards",
    );
    const button = fold();
    button.focus();
    const top = button.getBoundingClientRect().top;
    const reads = calls.length;
    button.click();
    await until(() => rows().length === 15, "could not expand all running sessions");
    requireInBrowser(
        rows().every((node, i) => node.dataset.id === runs[i].id) &&
            button.ariaExpanded === "true" &&
            button.getAttribute("aria-expanded") === "true" &&
            root.activeElement === button &&
            Math.abs(button.getBoundingClientRect().top - top) < 1,
        "expansion moved the control or changed order",
    );
    button.click();
    await until(() => rows().length === 5, "could not collapse running sessions");
    requireInBrowser(
        first.every((node, i) => node === rows()[i]) &&
            root.activeElement === button &&
            calls.length === reads,
        "toggling replaced a visible card, lost focus or fetched data",
    );
}

async function checkRunningSearch({ find, rows, fold }) {
    find("#filter-toggle").click();
    const input = await until(() => find("#search:focus"), "missing search field");
    const search = (value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    search("批量任务");
    await until(() => rows().length === 15 && !fold(), "search hid running matches");
    search("  ");
    await until(() => rows().length === 5 && fold(), "clearing search lost the fold");
    fold().click();
    search("批量任务 15");
    await until(() => rows().length === 1 && !fold(), "individual result was hidden");
    search("");
    await until(() => rows().length === 15 && fold()?.ariaExpanded === "true", "lost expansion");
    fold().click();
}

async function checkRunningTransitions({ root, find, count, rows, runs, sessions, fold, refresh }) {
    const review = find("#column-review .card-title");
    review.focus();
    Object.assign(runs[14], { state: "blocked", automaticState: "blocked" });
    Object.assign(runs[11], { state: "review", automaticState: "review" });
    refresh();
    await until(() => count() === "13", "hidden sessions did not leave the stack");
    requireInBrowser(
        find(`#column-review [data-id="${runs[11].id}"]`) &&
            find(`#column-blocked [data-id="${runs[14].id}"]`) &&
            fold().dataset.remaining === "8" &&
            root.activeElement === review,
        "a hidden completion or blocker went missing or stole focus",
    );
    sessions.splice(1, 9);
    refresh();
    await until(() => count() === "6", "six sessions missing");
    requireInBrowser(fold()?.dataset.remaining === "1", "sixth card not folded");
    fold().focus();
    sessions.splice(1, 1);
    refresh();
    await until(() => count() === "5", "five sessions missing");
    requireInBrowser(
        !fold() &&
            rows().length === 5 &&
            root.activeElement === rows()[4].querySelector(".card-title"),
        "empty stack kept a placeholder or dropped keyboard focus",
    );
}

async function checkRunningArrival({ find, root, rows, count, sessions, refresh, make }) {
    const list = find("#column-in_progress .cards");
    list.style.maxHeight = "190px";
    const fifth = rows()[4].querySelector(".card-title");
    fifth.focus();
    list.scrollTop = list.scrollHeight;
    const top = fifth.getBoundingClientRect().top;
    const newest = make("刚开始", "in_progress", { createdAt: 1798103800 });
    sessions.push(newest);
    refresh();
    await until(() => count() === "16", "new arrival not counted");
    requireInBrowser(
        list.scrollTop > 0 &&
            rows()[4].contains(fifth) &&
            root.activeElement === fifth &&
            Math.abs(fifth.getBoundingClientRect().top - top) < 1,
        "a new arrival displaced the focused card into the stack",
    );
    find("#column-review .card-title").focus();
    await until(() => rows()[0].dataset.id === newest.id, "sort was not restored after reading");
    list.style.maxHeight = "";
    sessions.pop();
    refresh();
    await until(() => count() === "15", "arrival not removed");
}

export const stackHelpers = [
    nativeCards,
    cardReads,
    checkRunningToggle,
    checkRunningSearch,
    checkRunningArrival,
    checkRunningTransitions,
];

export async function runningStack(mount) {
    const panel = document.querySelector("main");
    panel.style.cssText = "width:1260px;height:840px";
    const cards = nativeCards();
    const runs = Array.from({ length: 15 }, (_, i) =>
        cards.make(`批量任务 ${i + 1}`, "in_progress", { createdAt: 1798102800 - i }),
    );
    const sessions = [cards.review, ...runs.toReversed()];
    const { request, calls } = cardReads({ ...cards, sessions });
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const fold = () => find(".running-fold");
    const rows = () => [...root.querySelectorAll("#column-in_progress .card")];
    const count = () => find("#column-in_progress .column-count")?.textContent.trim();
    const refresh = () => find("#refresh").click();
    const board = {
        root,
        find,
        fold,
        rows,
        count,
        refresh,
        sessions,
        runs,
        calls,
        make: cards.make,
    };
    try {
        await checkRunningToggle(board);
        await checkRunningSearch(board);
        await checkRunningArrival(board);
        await checkRunningTransitions(board);
    } finally {
        stop();
    }
}

export async function runningIndicator(mount) {
    const panel = document.querySelector("main");
    panel.style.cssText = "width:1260px;height:900px";
    const cards = runningCards();
    const { running, manual } = cards;
    const { request, calls, fail } = cardReads(cards);
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const ring = (item) => root.querySelector(`article[data-id="${item.id}"] .running-ring`);
    const count = () => root.querySelectorAll(".running-ring").length;
    const refresh = () => root.querySelector("#refresh").click();
    try {
        (await until(() => root.querySelector(".running-fold"), "missing running stack")).click();
        await checkRunningRefresh({ root, ring, count, refresh }, cards);
        Object.assign(running, { state: "review", automaticState: "review" });
        manual.state = "deferred";
        refresh();
        await until(() => count() === 0, "ring followed the card into another column");
        Object.assign(running, { state: "in_progress", automaticState: "in_progress" });
        refresh();
        await until(() => ring(running), "missing resumed execution");
        fail();
        refresh();
        await until(() => count() === 0, "stale board still advertised execution");
        requireInBrowser(
            calls.every((path) =>
                ["/api/plugin-update", "/api/refresh", "/api/sessions"].includes(path),
            ),
            "rendering execution status fetched extra data",
        );
    } finally {
        stop();
    }
}

export async function stateCards(mount) {
    const panel = document.querySelector("main");
    panel.style.height = "740px";
    const cards = examples();
    const { sessions, review } = cards;
    const { request, calls, fail } = cardReads(cards);
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const row = (item) => find(`article[data-id="${item.id}"]`);
    try {
        await until(() => sessions.every(row), "missing cards");
        const view = { row, find, root, calls };
        checkContent(view, cards);
        await checkActions(view, cards);
        Object.assign(review, { state: "in_progress", automaticState: "in_progress" });
        find("#refresh").click();
        await until(
            () => row(review)?.closest("#column-in_progress"),
            "new turn did not move card",
        );
        requireInBrowser(
            !row(review).querySelector(".card-excerpt"),
            "old review followed a new turn",
        );
        fail();
        find("#refresh").click();
        await until(() => !find(".card-excerpt"), "failed read kept old reasons");
    } finally {
        stop();
    }
}
