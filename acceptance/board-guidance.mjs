function guidanceBoard(mount, initialRead, update) {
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
        if (path === "/api/plugin-update" && update) return update(body);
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
    checkRuntimeAlert,
    checkMigrationAlert,
    checkFailureLanguage,
    checkSearchLanguage,
    checkEmptyLanguage,
    checkUpdateLanguage,
];

async function checkUpdateLanguage({ calls, find }, messages) {
    const status = find("#plugin-update-status");
    const before = calls.length;
    for (const [lang, expected] of messages) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "language did not update");
        requireInBrowser(
            status === find("#plugin-update-status") && calls.length === before,
            "translating update feedback replaced the status, polled or retried",
        );
        requireInBrowser(
            status.textContent.includes(expected) && !status.textContent.includes("undefined"),
            "update feedback used the wrong language or an absent version",
        );
    }
}

export async function pluginFeedback(mount) {
    const pending = Promise.withResolvers();
    const candidate = {
        available: true,
        phase: "awaiting_desktop_reload",
        version: "2.0.0",
        runningVersion: "1.0.0",
    };
    const scene = guidanceBoard(mount, undefined, (body) => (body ? pending.promise : candidate));
    const { calls, find, unmount } = scene;
    const button = find("#plugin-update");
    const status = find("#plugin-update-status");
    try {
        await until(() => !button.hidden && !status.hidden, "update action unavailable");
        await checkUpdateLanguage(scene, [
            ["en-US", "Current version: 1.0.0."],
            ["zh-CN", "当前运行版本 1.0.0。"],
        ]);
        requireInBrowser(
            status.textContent.includes(candidate.version),
            "missing installed version",
        );
        button.click();
        button.click();
        await until(() => button.disabled, "update action did not lock");
        document.documentElement.lang = "en-US";
        await until(() => find(".board-page").lang === "en-US", "language did not update");
        requireInBrowser(button.disabled, "language change unlocked the pending update");
        const error = "E_INSTALL {version} 临时目录";
        pending.resolve({ available: true, phase: "failed", failedStage: "installing", error });
        await until(() => !button.disabled, "update action remained locked");
        await checkUpdateLanguage(scene, [
            ["en-US", "Couldn’t confirm that the update was installed."],
            ["zh-CN", "未能确认候选版是否安装成功。"],
        ]);
        const updates = calls.filter(([path]) => path === "/api/plugin-update");
        requireInBrowser(
            updates.length === 2 &&
                updates[0][1] === undefined &&
                JSON.stringify(updates[1][1]) === "{}" &&
                status.textContent.includes(error),
            "update request count, payload or raw diagnostic changed",
        );
    } finally {
        unmount();
    }
}

function guidanceActions(mount) {
    const scene = guidanceBoard(mount);
    const { root, find } = scene;
    const reason = () => find(".board-empty")?.dataset.reason;
    const run = (expected) => {
        const button = find(".board-empty button");
        requireInBrowser(
            reason() === expected && button && !button.disabled,
            `missing action for ${expected}`,
        );
        const box = button.getBoundingClientRect();
        requireInBrowser(
            root.elementFromPoint(box.x + box.width / 2, box.y + 4) === button,
            "empty action covered by board",
        );
        button.focus();
        button.click();
    };
    return { ...scene, run, reason };
}

async function checkEmptyEntry({ run, reason, find, root, refresh }) {
    await until(() => reason() === "empty", "blank first visit");
    const picker = find("#project-filter");
    run("empty");
    await until(() => find("#new-target[open]"), "new action missed the normal picker");
    find("#new-target-cancel").click();
    requireInBrowser(root.activeElement === find(".board-empty button"), "lost new action focus");
    refresh();
    await until(() => !picker.disabled, "picker stayed locked");
    chooseOption(picker, "daily");
    await until(() => reason() === "daily", "no daily explanation");
    run("daily");
    await until(() => picker.dataset.value === "all", "did not return to overview");
}

async function checkEmptyLanguage({ root, find, calls, reason }) {
    const button = find(".board-empty button");
    button.focus();
    const requests = calls.length;
    for (const [lang, label] of [
        ["en-US", "Clear search"],
        ["zh-CN", "清空搜索"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "language did not update");
        requireInBrowser(
            button === root.activeElement &&
                reason() === "search" &&
                find("#search").value === "不存在" &&
                calls.length === requests,
            "translating the empty state changed focus, search or requests",
        );
        requireInBrowser(button.textContent === label, "search action did not update in place");
    }
}

export async function emptyDestinations(mount) {
    const scene = guidanceActions(mount);
    const { root, data, calls, find, refresh, search, unmount, run, reason } = scene;
    try {
        await checkEmptyEntry(scene);
        chooseOption(find("#project-filter"), "project:sample");
        await until(() => reason() === "project", "no project scope");
        chooseOption(find("#history-filter"), "cached");
        await until(() => reason() === "history", "cache was mistaken for active sessions");
        chooseOption(find("#source-filter"), "codex");
        await search("不存在");
        await checkEmptyLanguage(scene);
        run("search");
        await until(() => reason() === "filters", "search also reset filters");
        requireInBrowser(root.activeElement === find("#search"), "search lost focus");
        run("filters");
        await until(() => reason() === "history", "clearing filters reset history");
        requireInBrowser(root.activeElement === find("#filters-open"), "filter lost focus");
        run("history");
        await until(() => reason() === "project", "history reset project scope");
        requireInBrowser(root.activeElement === find("#view-open"), "view lost focus");
        data.sessions = [{ ...initialCard(), projectId: "sample", state: "in_progress" }];
        refresh();
        await until(() => find("article") && !reason(), "empty overlay covered a card");
        find("#view-open").click();
        find("#in-progress-visibility").click();
        await until(() => reason() === "hidden", "no explanation for hidden cards");
        await search("验收");
        requireInBrowser(!reason() && find("#reveal-running"), "duplicated hidden match recovery");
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
    const reason = () => find(".board-empty")?.dataset.reason;
    try {
        await until(() => reason() === "reading", "blank initial load");
        first.reject(new Error("fixture read failed"));
        await until(() => reason() === "connection", "first failure looked like no results");
        find(".board-empty button").click();
        await until(() => find("#health-details[open]"), "failed read did not lead to connection");
        find("#health-close").click();
        data.cloudLoading = true;
        refresh();
        await until(() => reason() === "work-loading", "work still loading");
        data.cloudLoading = false;
        data.cloudIssues = ["未读取工作区"];
        refresh();
        await until(() => reason() === "connection", "work issue looked empty");
        chooseOption(find("#source-filter"), "codex");
        await until(() => reason() === "filters", "work failure blocked Codex");
        data.health.scanComplete = false;
        refresh();
        await until(() => reason() === "connection", "partial read looked complete");
        data.cloudIssues = [];
        refresh();
        await until(() => !find(".work-issues"), "work did not recover");
        chooseOption(find("#source-filter"), "work");
        await until(() => reason() === "filters", "Codex failure blocked Work");
    } finally {
        unmount();
    }
}

export async function transientProjects(mount) {
    const { data, find, reason, run, refresh, unmount } = guidanceActions(mount);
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
        await until(() => reason() === "work-loading", "no pending Work read");
        requireInBrowser(picker().dataset.value === id, "background Work read widened the scope");
        data.cloudActiveStatus = "incomplete";
        refresh();
        await until(() => reason() === "project-unavailable", "incomplete directory looked empty");
        requireInBrowser(picker().dataset.value === id, "partial read widened the scope");
        run("project-unavailable");
        await until(() => picker().dataset.value === "all", "could not leave Work");
        chooseOption(picker(), "project:sample");
        await until(() => reason() === "project", "cannot choose local project");
        data.projectCatalog.items = [];
        data.projectCatalog.pending = true;
        data.health.catalog = { complete: true };
        refresh();
        await until(
            () => reason() === "project-unavailable",
            "pending local project looked removed",
        );
        data.projectCatalog.pending = false;
        refresh();
        await until(() => picker().dataset.value === "all", "confirmed removal was ignored");
    } finally {
        unmount();
    }
}

export async function incomingMatch(mount) {
    const { data, find, root, reason, refresh, search, unmount } = guidanceActions(mount);
    try {
        await until(() => reason() === "empty", "empty view missing");
        const picker = find("#project-filter");
        chooseOption(picker, "project:sample");
        await until(() => reason() === "project", "no project scope");
        find(".board-empty button").focus();
        data.sessions = [{ ...initialCard(), projectId: "sample" }];
        refresh();
        await until(() => find("article") && !reason(), "no incoming item");
        requireInBrowser(root.activeElement === picker, "lost focus on project update");
        await search("校对");
        find(".board-empty button").focus();
        data.sessions[0].title = "请校对这份文件";
        refresh();
        await until(() => find("article") && !reason(), "no match after refresh");
        requireInBrowser(root.activeElement === find("#search"), "lost focus on search update");
        await search("新的文件");
        find("#refresh").focus();
        data.sessions[0].title = "新的文件";
        refresh();
        await until(() => find("article") && !reason(), "no second match");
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
            row.dataset.key === `host:${remote.hostId}` &&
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
    for (const [lang, label, message, action, summary] of [
        [
            "en-US",
            "Session list: ",
            "No sessions loaded. Check the connection.",
            "Check again",
            "1 host needs attention",
        ],
        ["zh-CN", "会话列表：", "尚未读取会话，请检查连接", "重新检查", "1 台主机需检查"],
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
                find("#health-summary").textContent === summary &&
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

async function checkRuntimeAlert({ refresh, find }, remote, row) {
    remote.runtimeError = "本地看板服务未连接";
    remote.lastSuccessAt = 0;
    refresh();
    await until(() => row.querySelector('[data-diagnostic="runtime"]'), "missing runtime detail");
    requireInBrowser(!row.hasAttribute("data-affected"), "unobserved runtime raised a fault");
    remote.lastSuccessAt = 100;
    refresh();
    await until(() => row.hasAttribute("data-affected"), "runtime fault suppressed after a read");
    document.documentElement.lang = "en-US";
    await until(() => find(".board-page").lang === "en-US", "language did not update");
    requireInBrowser(
        find("#health-summary").textContent === "2 hosts need attention" &&
            row
                .querySelector('[data-diagnostic="runtime"]')
                .textContent.includes("The local board service is disconnected."),
        "host plural or known wire diagnostic missing",
    );
    remote.runtimeError = undefined;
    remote.deferredSectionError = "E_SECTION";
    refresh();
    await until(() => row.querySelector('[data-status="deferredStale"]'), "missing section issue");
    requireInBrowser(row.hasAttribute("data-affected"), "deferred issue lost");
    remote.deferredSectionError = undefined;
    refresh();
    await until(() => !row.hasAttribute("data-affected"), "section issue persisted");
}

async function checkMigrationAlert({ refresh, find, calls }, remote, row) {
    const label = "待归档：卡片已移到其他位置\n{reason}";
    const reason = "卡片已移到其他位置";
    const raw = label + "：" + reason;
    remote.archiveMigrationError = raw;
    remote.archiveMigrationFailures = [{ label, reason }];
    refresh();
    const surface = () => row.querySelector('[data-diagnostic="migration"]');
    const detail = await until(surface, "missing legacy archive failure");
    const requests = calls.length;
    for (const [locale, expected] of [
        ["zh-CN", raw],
        ["en-US", label + ": This card has moved elsewhere."],
    ]) {
        document.documentElement.lang = locale;
        await until(() => find(".board-page").lang === locale, "migration language did not change");
        requireInBrowser(
            surface() === detail && row.hasAttribute("data-affected") && calls.length === requests,
            "migration status changed",
        );
        requireInBrowser(
            detail.textContent.includes(expected),
            "wrong migration diagnostic or translated title",
        );
    }
    delete remote.archiveMigrationFailures;
    refresh();
    await until(() => surface()?.textContent.includes(raw), "lost legacy raw diagnostic");
    delete remote.archiveMigrationError;
    refresh();
    await until(() => !row.hasAttribute("data-affected"), "stale migration issue");
}

export async function hostDetails(mount) {
    const scene = guidanceBoard(mount);
    const { data, find, root, refresh, calls, unmount } = scene;
    const first = () => find(".health-host");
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
                find("#health-details").open,
            "live change moved hosts or reset focus and disclosure",
        );
        await checkRuntimeAlert(scene, remote, row);
        await checkMigrationAlert(scene, remote, row);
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
    const { data, find, root, refresh, reason, run, unmount } = scene;
    try {
        const remote = await healthyRemote(scene);
        chooseOption(find("#project-filter"), "project:sample-remote");
        await until(() => reason() === "project", "remote project was not selected");
        data.projectCatalog.items.pop();
        data.health.remoteRegistry = [];
        data.health.remoteConnections = [];
        refresh();
        await until(() => reason() === "connection", "unavailable host was treated as empty");
        run("connection");
        const summary = find(".health-host summary");
        requireInBrowser(
            summary.closest(".health-host").dataset.key === `host:${remote.hostId}` &&
                summary.querySelector(".host-status").dataset.status === "hostUnavailable",
            "owner loss mislabeled the whole board or inferred a deletion",
        );
        find("#health-close").click();
        find("#all-sessions").click();
        chooseOption(find("#source-filter"), "work");
        data.health.error = "本机暂不可用";
        data.cloudIssues = ["工作区暂不可用"];
        refresh();
        await until(() => reason() === "connection" && find(".work-issues"), "no Work warning");
        run("connection");
        await until(
            () => find("#health-body section").contains(find("#cloud-workspace")),
            "hidden Work issue",
        );
        data.cloudIssues = [];
        find("#health-recheck").click();
        await until(() => reason() === "filters", "no recovery");
        requireInBrowser(root.activeElement !== find("#cloud-workspace"), "a setting took focus");
    } finally {
        unmount();
    }
}

async function checkFailureLanguage({ find, root, calls }, button) {
    const error = find("#health-details .connection-error");
    const before = calls.length;
    for (const [lang, label] of [
        ["en-US", "Connection check failed. Try again later."],
        ["zh-CN", "重新检查失败，请稍后再试。"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "language did not update");
        requireInBrowser(
            root.activeElement === button &&
                calls.length === before &&
                error === find("#health-details .connection-error"),
            "translating a failed check moved focus, changed the alert or retried",
        );
        requireInBrowser(error.textContent === label, "failure did not update in place");
    }
}

export async function connectionChecks(mount) {
    const { data, find, root, run, reason, checks, calls, refresh, unmount } =
        guidanceActions(mount);
    try {
        await until(() => reason() === "empty", "not ready");
        data.cloudIssues = ["跳过 7 条记录"];
        refresh();
        await until(() => reason() === "connection", "missing Work gap");
        run("connection");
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
        await checkFailureLanguage({ find, root, calls }, button);
        requireInBrowser(!find(".work-issues").open, "technical details shown by default");
        find(".work-issues summary").click();
        requireInBrowser(
            find(".work-issues").textContent.includes(data.cloudIssues[0]),
            "Work issue lost",
        );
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
    const { root, find, calls, search, reason, unmount } = guidanceActions(mount);
    try {
        await until(() => reason() === "empty", "not ready");
        await search("小记");
        const guide = find(".board-help");
        const button = guide.querySelector("summary");
        const connection = find("#connection-help");
        const count = calls.length;
        requireInBrowser(!guide.open && !connection.checkVisibility(), "help distracted on entry");
        button.focus();
        const top = button.getBoundingClientRect().top;
        button.click();
        const states = Array.from(guide.querySelectorAll("dl > div"), (item) => item.className);
        requireInBrowser(
            states.join() === "in_progress,review,deferred,blocked" &&
                top === button.getBoundingClientRect().top,
            "missing state guidance or help trigger shifted",
        );
        const titles = Array.from(guide.querySelectorAll("dt"), (item) => item.textContent);
        requireInBrowser(
            titles.join() === "进行中,待审阅,待处理,已阻塞" &&
                guide.textContent.includes("归档") &&
                guide.textContent.includes("便签"),
            "Chinese guidance omitted status, archive or note terminology",
        );
        connection.focus();
        connection.click();
        requireInBrowser(find("#connection-recovery").open, "help did not open");
        const dialog = find("#connection-recovery");
        const focus = root.activeElement;
        for (const lang of ["en-US", "zh-CN"]) {
            document.documentElement.lang = lang;
            await until(() => find(".board-page").lang === lang, "language change missing");
            requireInBrowser(
                guide.open && dialog.open && root.activeElement === focus && calls.length === count,
                "language changed help state or read data",
            );
            const headings = Array.from(guide.querySelectorAll("dt"), (item) => item.textContent);
            if (lang === "en-US")
                requireInBrowser(
                    headings.join() === "In progress,To review,Deferred,Blocked" &&
                        guide.textContent.includes("sticky note") &&
                        !/\p{Script=Han}/u.test(guide.textContent),
                    "English help incomplete",
                );
            else requireInBrowser(headings.join() === titles.join(), "missing original labels");
        }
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
        await until(
            () => find("#sync-scope")?.textContent.includes(progress.message),
            "missing report",
        );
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
            () => find("#cloud-sync-status")?.textContent.includes(progress.message),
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
    data.sessions = [{ ...initialCard(), title: "未命名会话", state: null }];
    data.recoveringSessions = [
        {
            ...local,
            id: "work",
            title: "未命名会话",
            titleMissing: true,
            cloudSource: "unknown",
            cloudProject: "未命名项目",
            cloudProjectMissing: true,
        },
    ];
    refresh();
    await until(() => find(".session-summary") && find("article"), "missing unplaced entries");
    const group = find("#unplaced");
    requireInBrowser(
        !group.hidden &&
            !group.open &&
            group.contains(find(".session-summary")) &&
            group.querySelector(".card") &&
            group.querySelectorAll(".card, .session-summary").length === 2 &&
            find("#board-workspace").compareDocumentPosition(group) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        "unplaced sessions should be collapsed after the board",
    );
    const row = find(".session-summary");
    const card = group.querySelector("article");
    for (const [lang, title, project] of [
        ["en-US", "Untitled session", "Untitled project"],
        ["zh-CN", "未命名会话", "未命名项目"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "summary language missing");
        requireInBrowser(
            row === find(".session-summary") &&
                row.querySelector("strong").textContent === title &&
                row.textContent.includes(project) &&
                card === group.querySelector("article") &&
                card.ariaLabel === "未命名会话" &&
                !group.open,
            "default label changed a user title, identity or fold state",
        );
    }
}

async function checkSearchLanguage({ find, calls, group, count }) {
    const countNode = find("#count");
    const requests = calls.length;
    for (const [lang, found, title] of [
        ["en-US", "1 match", "2 sessions in this host selection"],
        ["zh-CN", "找到 1 条", "当前主机范围共 2 条"],
    ]) {
        document.documentElement.lang = lang;
        await until(() => find(".board-page").lang === lang, "language did not update");
        requireInBrowser(
            countNode === find("#count") &&
                count() === 1 &&
                group.open &&
                find("#search").value === "核对目录" &&
                find("#host-filter").dataset.value === "local" &&
                calls.length === requests,
            "translation changed search or host selection",
        );
        requireInBrowser(
            countNode.textContent === found && countNode.title === title,
            "search result count or host total was not localized",
        );
    }
}

export async function summarySearch(mount) {
    const { data, local, find, calls, refresh, search, unmount } = guidanceBoard(mount);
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
        const count = () => Number(find("#count").dataset.count);
        await search("核对目录");
        requireInBrowser(group.open && !group.hidden, "search hid matching summaries");
        requireInBrowser(count() === 2, "search skipped or duplicated summaries");
        chooseOption(find("#host-filter"), "local");
        await until(() => count() === 1, "summary count leaked across hosts");
        requireInBrowser(
            !find(".board-empty") && !find("#count").hidden,
            "unplaced entries conflicted with the host total or an empty board",
        );
        await checkSearchLanguage({ find, calls, group, count });
        chooseOption(find("#project-filter"), "project:sample");
        await search("核对目录");
        requireInBrowser(count() === 1, "project search dropped the summary");
        await search("示例");
        requireInBrowser(count() === 1, "summary was not searchable by project");
        data.sessions.push({ ...card, ...item, threadId: item.id });
        refresh();
        await until(() => !find(".session-summary") && find("article"), "placement failed");
        requireInBrowser(count() === 1, "entry counted twice after placement");
        chooseOption(find("#history-filter"), "cached");
        await until(() => count() === 0, "active entries leaked into history");
    } finally {
        unmount();
    }
}
