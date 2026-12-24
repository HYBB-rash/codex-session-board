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

export const guidanceHelpers = [guidanceBoard];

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
