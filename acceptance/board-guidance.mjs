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
    const checks = [];
    const request = async (path, body) => {
        calls.push([path, body]);
        if (path === "/api/refresh" && checks.length) return checks.shift();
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
    return { data, root, calls, checks, local, find, refresh, search, unmount };
}

export const guidanceHelpers = [
    guidanceBoard,
    checkCollapsedEntries,
    guidanceActions,
    checkEmptyEntry,
    healthyRemote,
    checkAlert,
    checkDiagnosticLanguage,
];

function guidanceActions(mount) {
    const scene = guidanceBoard(mount);
    const { root, find } = scene;
    const hint = () => find(".board-empty")?.textContent;
    const run = (text) => {
        const button = find(".board-empty button");
        requireInBrowser(button?.textContent.includes(text) && !button.disabled, `missing ${text}`);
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

export async function transientProjects(mount) {
    const { data, find, hint, run, refresh, unmount } = guidanceActions(mount);
    const picker = () => find("#project-filter");
    const label = "读书笔记";
    try {
        await until(() => find("#column-blocked"), "no board");
        data.cloudProjects = [{ id: "g-p-books", title: label }];
        refresh();
        const choice = await until(
            () => choices(picker()).find((item) => item.textContent.includes(label)),
            "missing Work project",
        );
        const id = choice.dataset.optionId;
        chooseOption(picker(), id);
        await until(() => picker().dataset.value === id, "could not select Work project");
        data.cloudProjects = [];
        data.cloudActiveStatus = "loading";
        refresh();
        await until(() => hint()?.includes("正在读取 Work"), "no pending Work read");
        requireInBrowser(picker().dataset.value === id, "background Work read widened the scope");
        data.cloudActiveStatus = "incomplete";
        refresh();
        await until(() => hint()?.includes("无法确认"), "incomplete directory looked empty");
        requireInBrowser(picker().dataset.value === id, "partial read widened the scope");
        run("返回全部会话");
        await until(() => picker().dataset.value === "all", "could not leave Work");
        chooseOption(picker(), "project:sample");
        await until(() => hint()?.includes("这个项目"), "cannot choose local project");
        data.projectCatalog.items = [];
        data.projectCatalog.pending = true;
        data.health.catalog = { complete: true };
        refresh();
        await until(() => hint()?.includes("无法确认"), "pending local project looked removed");
        data.projectCatalog.pending = false;
        refresh();
        await until(() => picker().dataset.value === "all", "confirmed removal was ignored");
    } finally {
        unmount();
    }
}

export async function incomingMatch(mount) {
    const { data, find, root, hint, refresh, search, unmount } = guidanceActions(mount);
    try {
        await until(() => hint()?.includes("新建会话"), "empty view missing");
        const picker = find("#project-filter");
        chooseOption(picker, "project:sample");
        await until(() => hint()?.includes("这个项目"), "no project scope");
        find(".board-empty button").focus();
        data.sessions = [{ ...initialCard(), projectId: "sample" }];
        refresh();
        await until(() => find("article") && !hint(), "no incoming item");
        requireInBrowser(root.activeElement === picker, "lost focus on project update");
        await search("校对");
        find(".board-empty button").focus();
        data.sessions[0].title = "请校对这份文件";
        refresh();
        await until(() => find("article") && !hint(), "no match after refresh");
        requireInBrowser(root.activeElement === find("#search"), "lost focus on search update");
        await search("新的文件");
        find("#refresh").focus();
        data.sessions[0].title = "新的文件";
        refresh();
        await until(() => find("article") && !hint(), "no second match");
        requireInBrowser(
            root.activeElement === find("#refresh"),
            "unfocused empty state stole focus",
        );
    } finally {
        unmount();
    }
}

async function healthyRemote({ data, find, refresh }) {
    const host = { hostId: "remote-ssh:mac", hostLabel: "工作电脑", remote: true };
    await until(() => find("#column-review"), "not ready");
    const remote = { ...host, ...data.health, catalog: { complete: true, coverage: { read: 1 } } };
    Object.assign(data.health, { remoteRegistry: [host], remoteConnections: [remote] });
    data.projectCatalog.items.push({
        ...host,
        id: "sample-remote",
        label: "远程",
        paths: ["/tmp/r"],
    });
    refresh();
    await until(
        () => choiceValues(find("#project-filter")).includes("project:sample-remote"),
        "missing host",
    );
    return remote;
}

function checkAlert({ find, root }, remote, row) {
    requireInBrowser(
        row.open &&
            row.dataset.key === "host:" + remote.hostId &&
            row.hasAttribute("data-affected") &&
            root.activeElement === find("#health-details-title") &&
            !find(".diagnostics").open,
        "reopening did not prioritize the problem or focused a setting",
    );
    const check = find("#health-recheck");
    const rect = check.getBoundingClientRect();
    requireInBrowser(
        root.elementFromPoint(rect.x + rect.width / 2, rect.y + 6) === check,
        "recheck needs a scroll",
    );
}

async function checkDiagnosticLanguage(scene, remote, row) {
    const { root, calls, find } = scene;
    const diagnostic = row.querySelector(".diagnostics summary");
    diagnostic.click();
    diagnostic.focus();
    const before = calls.length;
    const detail = row.querySelector('[data-diagnostic="sessions"]');
    const status = row.querySelector(".host-status");
    const effects = row.querySelector(".diagnostics p");
    for (const [lang, label, message, action] of [
        ["en-US", "Session list: ", "No sessions loaded. Check the connection.", "Check again"],
        ["zh-CN", "会话列表：", "尚未读取会话，请检查连接", "重新检查"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "language did not update");
        requireInBrowser(
            row === find(".health-host") &&
                row.open &&
                row.hasAttribute("data-affected") &&
                root.activeElement === diagnostic &&
                row.querySelector(".diagnostics").open &&
                calls.length === before,
            "translating diagnostics disturbed the host, focus, disclosure or requests",
        );
        requireInBrowser(
            detail?.textContent === label + remote.error &&
                status.dataset.status === "readFailed" &&
                status.textContent === message &&
                effects.textContent.startsWith(label) &&
                row.querySelector("p").textContent.includes(action) &&
                row.querySelector("strong").textContent === remote.hostLabel,
            "the diagnostic label did not update in place or changed raw host data",
        );
    }
    return diagnostic;
}

export async function hostDetails(mount) {
    const scene = guidanceBoard(mount);
    const { data, find, root, refresh, calls, unmount } = scene;
    const first = () => find(".health-host");
    const details = () => find("#health-details");
    try {
        const remote = await healthyRemote(scene);
        find("#health-more").click();
        requireInBrowser(first().dataset.key === "local" && !first().open, "normal host expanded");
        const coverage = find('[data-diagnostic="coverage"]');
        requireInBrowser(
            coverage && !coverage.closest(".health-host").hasAttribute("data-affected"),
            "catalog coverage alone raised an alert",
        );
        find("#health-close").click();
        remote.error = "E_REMOTE {host} 远程会话列表读取失败";
        refresh();
        await until(() => find("#health.error"), "missing host alert");
        find("#health-more").click();
        const row = first();
        checkAlert(scene, remote, row);
        const diagnostic = await checkDiagnosticLanguage(scene, remote, row);
        remote.error = undefined;
        data.health.error = "本机会话列表读取失败";
        refresh();
        await until(() => !row.hasAttribute("data-affected"), "stale warning");
        requireInBrowser(
            row === first() &&
                row.open &&
                find(".diagnostics").open &&
                root.activeElement === diagnostic &&
                details().open,
            "live change moved hosts or reset focus and disclosure",
        );
        find("#health-close").click();
        find("#health-more").click();
        requireInBrowser(first().dataset.key === "local" && first().open, "stale issue on reopen");
        requireInBrowser(
            !calls.some(([path]) => path === "/api/cloud-sync"),
            "automatic history read",
        );
    } finally {
        unmount();
    }
}

export async function scopedConnection(mount) {
    const scene = guidanceActions(mount);
    const { data, find, root, refresh, hint, run, unmount } = scene;
    try {
        const remote = await healthyRemote(scene);
        chooseOption(find("#project-filter"), "project:sample-remote");
        await until(() => hint()?.includes("这个项目"), "remote project was not selected");
        data.projectCatalog.items.pop();
        data.health.remoteRegistry = [];
        data.health.remoteConnections = [];
        refresh();
        await until(() => hint()?.includes("连接详情"), "unavailable host was treated as empty");
        run("查看连接详情");
        const summary = find(".health-host summary");
        requireInBrowser(
            summary.closest(".health-host").dataset.key === "host:" + remote.hostId &&
                summary.querySelector(".host-status").dataset.status === "hostUnavailable",
            "owner loss mislabeled the whole board or inferred a deletion",
        );
        find("#health-close").click();
        find("#all-sessions").click();
        chooseOption(find("#source-filter"), "work");
        data.health.error = "本机暂不可用";
        data.cloudIssues = ["工作区暂不可用"];
        refresh();
        await until(() => hint()?.includes("部分 Work"), "no Work warning");
        run("查看连接详情");
        await until(
            () => find("#health-body section").contains(find("#cloud-workspace")),
            "hidden Work issue",
        );
        data.cloudIssues = [];
        find("#health-recheck").click();
        await until(() => !hint()?.includes("连接详情"), "no recovery");
        requireInBrowser(root.activeElement !== find("#cloud-workspace"), "a setting took focus");
    } finally {
        unmount();
    }
}

export async function connectionChecks(mount) {
    const { data, find, root, run, hint, checks, calls, refresh, unmount } = guidanceActions(mount);
    try {
        await until(() => hint()?.includes("新建会话"), "not ready");
        data.cloudIssues = ["跳过 7 条记录"];
        refresh();
        await until(() => hint()?.includes("部分 Work"), "missing Work gap");
        run("查看连接详情");
        const button = find("#health-recheck");
        const pending = Promise.withResolvers();
        checks.push(pending.promise);
        const before = calls.length;
        button.focus();
        button.click();
        button.click();
        requireInBrowser(calls.length === before + 1, "duplicate recheck");
        pending.reject(new Error("fixture read failed"));
        await until(() => find("#health-details [role=alert]"), "error hidden behind modal");
        requireInBrowser(root.activeElement === button, "failed recheck lost focus");
        requireInBrowser(!find(".work-issues").open, "technical details shown by default");
        find(".work-issues summary").click();
        requireInBrowser(find(".work-issues").textContent.includes("7 条"), "Work issue lost");
        find("#health-help").click();
        requireInBrowser(find("#connection-recovery").open, "connection help missing");
        data.cloudIssues = [];
        find("#connection-recheck").click();
        await until(() => !find("#connection-recovery").open, "help did not close");
        requireInBrowser(
            !find("#health-details [role=alert]") &&
                find("#health-details").open &&
                !calls.some(([path]) => path === "/api/cloud-sync"),
            "dismissed details, stale error, or unexpected history read",
        );
    } finally {
        unmount();
    }
}

export async function boardHelp(mount) {
    const { root, find, calls, search, hint, unmount } = guidanceActions(mount);
    try {
        await until(() => hint()?.includes("新建会话"), "not ready");
        await search("小记");
        const guide = find(".board-help");
        const button = guide.querySelector("summary");
        const connection = find("#connection-help");
        const count = calls.length;
        requireInBrowser(!guide.open && !connection.checkVisibility(), "help distracted on entry");
        button.focus();
        const top = button.getBoundingClientRect().top;
        button.click();
        const titles = Array.from(guide.querySelectorAll("dt"), (item) => item.textContent);
        requireInBrowser(
            titles.join() === "进行中,待审阅,待处理,已阻塞" &&
                guide.textContent.includes("归档") &&
                guide.textContent.includes("便签") &&
                top === button.getBoundingClientRect().top,
            "missing state guidance or help trigger shifted",
        );
        connection.focus();
        connection.click();
        requireInBrowser(find("#connection-recovery").open, "help did not open");
        find("#connection-close").click();
        requireInBrowser(guide.open && root.activeElement === connection, "lost guide position");
        button.click();
        requireInBrowser(
            !guide.open && find("#search").value === "小记" && calls.length === count,
            "reading help changed the search or requested data",
        );
        document.querySelector("main").style.height = "390px";
        button.click();
        find(".board-empty button").focus();
        requireInBrowser(!guide.open, "help covered the focused button on a short board");
    } finally {
        unmount();
    }
}

export async function lastSync(mount) {
    const { data, calls, root, find, refresh, unmount } = guidanceBoard(mount);
    try {
        await until(() => find(".board-empty button"), "not ready");
        const progress = { state: "read", count: 130, message: "目录已读至末页，跳过 891 条" };
        data.cloudSync = progress;
        refresh();
        await until(() => find("#health-body").textContent.includes("891"), "missing report");
        find("#health-more").click();
        const report = find("#sync-scope");
        requireInBrowser(
            report && !report.open && report.querySelector("summary").textContent.includes("130"),
            "read details crowded the connection summary or hid the count",
        );
        const summary = report.querySelector("summary");
        summary.focus();
        summary.click();
        requireInBrowser(report.textContent.includes(progress.message), "coverage lost");
        Object.assign(progress, { state: "paused", message: "网络中断" });
        refresh();
        await until(
            () => find("#cloud-sync-status")?.textContent.includes("网络中断"),
            "pause reason hidden",
        );
        requireInBrowser(
            report.open &&
                root.activeElement === summary &&
                !report.textContent.includes("891") &&
                !calls.some(([path]) => path === "/api/cloud-sync"),
            "stale result, displaced focus, closed disclosure or extra history request",
        );
    } finally {
        unmount();
    }
}

async function checkCollapsedEntries({ data, find, refresh, local }) {
    data.sessions = [{ ...initialCard(), state: null }];
    data.recoveringSessions = [{ ...local, id: "work", title: "核对目录", cloudSource: "work" }];
    refresh();
    await until(() => find(".session-summary") && find("article"), "missing unplaced entries");
    const group = find("#unplaced");
    requireInBrowser(
        !group.hidden &&
            !group.open &&
            group.contains(find(".session-summary")) &&
            group.querySelector(".card") &&
            group.querySelector("summary").textContent.includes("2") &&
            find("#board-workspace").compareDocumentPosition(group) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        "unplaced sessions should be collapsed after the board",
    );
}

export async function summarySearch(mount) {
    const { data, local, find, refresh, search, unmount } = guidanceBoard(mount);
    try {
        await until(() => find("#column-review"), "no columns");
        await checkCollapsedEntries({ data, find, refresh, local });
        const group = find("#unplaced");
        const item = { ...local, title: "核对目录", id: "index", projectId: "sample" };
        const card = initialCard();
        data.sessions = [card];
        data.scanningSessions = [item, card];
        data.recoveringSessions = [
            item,
            { ...item, hostId: "other", id: "remote", projectId: null },
        ];
        refresh();
        await until(
            () => find(".session-summary") && find("#column-review article"),
            "missing entries",
        );
        const count = () => find("#count").textContent;
        await search("核对目录");
        requireInBrowser(group.open && !group.hidden, "search hid matching summaries");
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
