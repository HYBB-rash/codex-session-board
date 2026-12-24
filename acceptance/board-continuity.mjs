export async function narrowBoard(mount) {
    const panel = document.querySelector("main");
    panel.style.cssText = "height:640px;width:360px";
    const states = {
        in_progress: "进行中",
        review: "待审阅",
        deferred: "待处理",
        blocked: "已阻塞",
    };
    const sessions = Object.keys(states).map((state) => {
        const id = crypto.randomUUID();
        return { ...initialCard(), state, automaticState: state, id, threadId: id, title: state };
    });
    const request = async () => ({
        sessions: structuredClone(sessions),
        states,
        health: { connected: true },
        projectCatalog: { loaded: true, items: [] },
    });
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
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
        search.value = "blocked";
        search.dispatchEvent(new Event("input", { bubbles: true }));
        await until(() => visible("blocked"), "only search hit was offscreen");
        requireInBrowser(root.activeElement === search, "revealing the match stole search focus");
        sessions[3].state = "review";
        find("#refresh").click();
        await until(() => find("#column-review article"), "refresh lost search hit");
        requireInBrowser(visible("blocked"), "passive publication scrolled to another column");
    } finally {
        stop();
    }
}
