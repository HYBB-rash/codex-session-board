function guidanceBoard(mount, initialRead) {
    const panel = document.querySelector("main");
    panel.style.cssText = "width:760px;height:540px";
    const local = { hostId: "local", hostLabel: "本机" };
    const health = {
        connected: true,
        runtimeVerified: true,
        lastSuccessAt: 100,
        scanComplete: true,
    };
    const data = {
        states: { in_progress: "进行中", review: "待审阅", deferred: "待处理", blocked: "已阻塞" },
        sessions: [],
        accountScope: "a".repeat(64),
        projectCatalog: {
            loaded: true,
            items: [{ ...local, id: "sample", label: "示例", paths: ["/tmp/sample"] }],
        },
        health,
        cloudEnabled: true,
        cloudIssues: [],
        cloudActiveStatus: "incomplete",
    };
    const calls = [];
    const request = async (path, body) => {
        calls.push([path, body]);
        if (initialRead && path === "/api/sessions") {
            const first = initialRead;
            initialRead = undefined;
            return first;
        }
        return structuredClone(data);
    };
    const unmount = mount(panel, request, () => {}, { open: async () => true, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const refresh = () => find("#refresh").click();
    const search = async (query) => {
        if (!find("#search").checkVisibility()) find("#filter-toggle").click();
        const input = find("#search");
        await until(() => input.checkVisibility(), "missing search");
        input.value = query;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
    };
    return { data, root, calls, local, find, refresh, search, unmount };
}

export const guidanceHelpers = [guidanceBoard, guidanceActions, checkEmptyEntry];

function guidanceActions(mount) {
    const scene = guidanceBoard(mount);
    const { root, find } = scene;
    const hint = () => find(".board-empty")?.textContent;
    const run = (text) => {
        const button = find(".board-empty button");
        requireInBrowser(button?.textContent.includes(text) && !button.disabled, "missing " + text);
        const box = button.getBoundingClientRect();
        requireInBrowser(
            root.elementFromPoint(box.x + box.width / 2, box.y + 4) === button,
            "empty action covered by board",
        );
        button.focus();
        button.click();
    };
    return { ...scene, run, hint };
}

async function checkEmptyEntry({ run, hint, find, root, refresh }) {
    await until(() => hint()?.includes("新建会话"), "blank first visit");
    const picker = find("#project-filter");
    run("新建会话");
    await until(() => find("#new-target[open]"), "new action missed the normal picker");
    find("#new-target-cancel").click();
    requireInBrowser(root.activeElement === find(".board-empty button"), "lost new action focus");
    refresh();
    await until(() => !picker.disabled, "picker stayed locked");
    chooseOption(picker, "daily");
    await until(() => hint()?.includes("日常会话"), "no daily explanation");
    run("返回全部会话");
    await until(() => picker.dataset.value === "all", "did not return to overview");
}

export async function emptyDestinations(mount) {
    const scene = guidanceActions(mount);
    const { root, data, calls, find, refresh, search, unmount, run, hint } = scene;
    try {
        await checkEmptyEntry(scene);
        chooseOption(find("#project-filter"), "project:sample");
        await until(() => hint()?.includes("这个项目"), "no project scope");
        chooseOption(find("#history-filter"), "cached");
        await until(() => hint()?.includes("历史缓存"), "cache was mistaken for active sessions");
        chooseOption(find("#source-filter"), "codex");
        await search("不存在");
        run("清空搜索");
        await until(() => hint()?.includes("清除筛选"), "search also reset filters");
        requireInBrowser(root.activeElement === find("#search"), "search lost focus");
        run("清除筛选");
        await until(() => hint()?.includes("历史缓存"), "clearing filters reset history");
        requireInBrowser(root.activeElement === find("#filters-open"), "filter lost focus");
        run("查看活动会话");
        await until(() => hint()?.includes("这个项目"), "history reset project scope");
        requireInBrowser(root.activeElement === find("#view-open"), "view lost focus");
        data.sessions = [{ ...initialCard(), projectId: "sample", state: "in_progress" }];
        refresh();
        await until(() => find("article") && !hint(), "empty overlay covered a card");
        find("#view-open").click();
        find("#in-progress-visibility").click();
        await until(() => hint()?.includes("已隐藏"), "no explanation for hidden cards");
        await search("验收");
        requireInBrowser(!hint() && find("#reveal-running"), "duplicated hidden match recovery");
        requireInBrowser(
            calls.every(
                ([path, body]) =>
                    ["/api/sessions", "/api/refresh"].includes(path) ||
                    (path === "/api/plugin-update" && !body),
            ),
            `unexpected empty navigation calls ${calls.map(([path]) => path)}`,
        );
    } finally {
        unmount();
    }
}

export async function unavailableBoard(mount) {
    const first = Promise.withResolvers();
    const { data, find, refresh, unmount } = guidanceBoard(mount, first.promise);
    const hint = () => find(".board-empty")?.textContent;
    try {
        await until(() => hint()?.includes("正在读取"), "blank initial load");
        first.reject(new Error("fixture read failed"));
        await until(() => hint()?.includes("无法读取会话"), "first failure looked like no results");
        find(".board-empty button").click();
        await until(() => find("#health-details[open]"), "failed read did not lead to connection");
        find("#health-close").click();
        data.cloudLoading = true;
        refresh();
        await until(() => hint()?.includes("正在读取 Work"), "work still loading");
        data.cloudLoading = false;
        data.cloudIssues = ["未读取工作区"];
        refresh();
        await until(() => hint()?.includes("部分 Work"), "work issue looked empty");
        chooseOption(find("#source-filter"), "codex");
        await until(() => hint()?.includes("清除筛选"), "work failure blocked Codex");
        data.health.scanComplete = false;
        refresh();
        await until(() => hint()?.includes("不完整"), "partial read looked complete");
        data.cloudIssues = [];
        refresh();
        await until(() => !find("#health-more").title.includes("Work"), "work did not recover");
        chooseOption(find("#source-filter"), "work");
        await until(() => hint()?.includes("清除筛选"), "Codex failure blocked Work");
    } finally {
        unmount();
    }
}

export async function summarySearch(mount) {
    const { data, local, find, refresh, search, unmount } = guidanceBoard(mount);
    try {
        await until(() => find("#column-review"), "no columns");
        const item = { ...local, title: "核对目录", id: "index", projectId: "sample" };
        const card = initialCard();
        data.sessions = [card];
        data.scanningSessions = [item, card];
        data.recoveringSessions = [
            item,
            { ...item, hostId: "other", id: "remote", projectId: null },
        ];
        refresh();
        await until(() => find(".session-summary") && find("article"), "missing entries");
        const count = () => find("#count").textContent;
        await search("核对目录");
        requireInBrowser(count().includes("找到 2 条"), "search skipped or duplicated summaries");
        chooseOption(find("#host-filter"), "local");
        await until(() => count() === "找到 1 条", "summary count leaked across hosts");
        requireInBrowser(
            find("#count").title === "当前主机范围共 2 条" && !find(".board-empty"),
            "unplaced entries conflicted with the host total or an empty board",
        );
        chooseOption(find("#project-filter"), "project:sample");
        await search("核对目录");
        requireInBrowser(count() === "找到 1 条", "project search dropped the summary");
        await search("示例");
        requireInBrowser(count() === "找到 1 条", "summary was not searchable by project");
        data.sessions.push({ ...card, ...item, threadId: item.id });
        refresh();
        await until(() => !find(".session-summary") && find("article"), "placement failed");
        requireInBrowser(count() === "找到 1 条", "entry counted twice after placement");
        chooseOption(find("#history-filter"), "cached");
        await until(() => count() === "找到 0 条", "active entries leaked into history");
    } finally {
        unmount();
    }
}
