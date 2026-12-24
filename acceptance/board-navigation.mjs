export async function projectNavigation(mount) {
    const panel = document.querySelector("main");
    panel.style.height = "600px";
    const accountScope = "c".repeat(64);
    const local = { hostId: "local", hostLabel: "本机" };
    const remote = { hostId: "remote-ssh:laptop", hostLabel: "笔记本", remote: true };
    const item = (id, label, host = local) => ({ ...host, id, label, paths: [`/tmp/${id}`] });
    const alpha = item("alpha", "同名");
    const beta = item("beta", "同名", remote);
    const gamma = item("gamma", "其他项目");
    const card = (id, projectId, state, owner = local) => ({
        ...initialCard(),
        ...owner,
        accountScope,
        catalogCurrent: true,
        id,
        threadId: id,
        projectId,
        state,
        title: id,
    });
    const sessions = [
        card("one", "alpha", "review"),
        card("two", "alpha", "blocked"),
        card("three", "beta", "review", remote),
        card("four", "gamma", "deferred"),
        card("five", null, "blocked", remote),
        card("six", null, "in_progress"),
        { ...card("unknown", null, "review"), projectIssue: "unconfirmed" },
    ];
    const snapshot = {
        accountScope,
        states: { in_progress: "进行中", review: "待审阅", deferred: "待处理", blocked: "已阻塞" },
        sessions,
        cloudEnabled: true,
        cloudIssues: [],
        health: { connected: true, catalog: { complete: true }, remoteRegistry: [remote] },
        projectCatalog: { loaded: true, items: [alpha, beta, gamma] },
    };
    let failed = false;
    const request = async (path) => {
        if (failed && path === "/api/sessions") throw new Error("unreadable");
        return structuredClone(snapshot);
    };
    const open = () => mount(panel, request, () => {}, { open: async () => true, close() {} });
    let unmount = open();
    const root = () => panel.firstElementChild.shadowRoot;
    const find = (selector) => root().querySelector(selector);
    const picker = () => find("#project-filter");
    const outside = () => find("#other-attention");
    const row = (id) => choices(picker()).find((el) => el.dataset.optionId === id);
    const choose = async (id) => {
        chooseOption(picker(), id);
        await until(() => picker().dataset.value === id, `project ${id} not selected`);
    };
    const summary = (el) =>
        [".review", ".blocked"].map((name) => el?.querySelector(name)?.textContent ?? "-").join();
    const elsewhere = () => summary(outside());
    const ready = () => row("project:beta") && find('[data-id="one"]');
    const refresh = () => find("#refresh").click();
    try {
        await until(ready, "no initial projects");
        requireInBrowser(
            picker().dataset.value === "all" && !outside() && !find("#all-sessions"),
            "cold launch did not open all sessions",
        );
        requireInBrowser(
            choiceValues(picker()).slice(0, 2).join() === "all,daily" &&
                summary(row("all")) === "3,2" &&
                summary(row("daily")) === "-,1" &&
                summary(row("project:alpha")) === "1,1" &&
                summary(row("project:gamma")) === "-,-",
            "unexpected pinned destinations or attention totals",
        );
        requireInBrowser(
            row("project:beta").textContent.includes("笔记本") &&
                row("project:alpha").textContent.includes("本机"),
            "same-name owners indistinguishable",
        );
        await choose("project:beta");
        await choose("project:alpha");
        requireInBrowser(
            picker().textContent.trim() === "同名" &&
                elsewhere() === "1,1" &&
                outside().ariaLabel.includes("已阻塞 1 条"),
            "not showing confirmed outside work",
        );
        chooseOption(find("#host-filter"), "local");
        chooseOption(find("#source-filter"), "codex");
        find("#filter-toggle").click();
        const search = await until(() => find("#search:focus"), "search did not open");
        search.value = "no matches";
        search.dispatchEvent(new Event("input", { bubbles: true }));
        await until(
            () => find("#count").dataset.count === "0" && !find("article.card"),
            "no scope filter",
        );
        requireInBrowser(
            elsewhere() === "1,1" && find(".filter-chip")?.checkVisibility(),
            "filters changed global attention or became invisible",
        );
        chooseOption(find("#history-filter"), "cached");
        await until(() => find("#history-filter").dataset.value === "cached", "cache missing");
        outside().click();
        await until(
            () => picker().dataset.value === "all" && find('[data-id="three"]'),
            "reminder did not return to all hosts",
        );
        requireInBrowser(
            !outside() &&
                !find(".active-filters").checkVisibility() &&
                !find(".filter-chip") &&
                !search.value &&
                root().activeElement === picker(),
            "global return left restrictions or lost focus",
        );
        await choose("daily");
        requireInBrowser(
            find('[data-id="five"]') &&
                find('[data-id="six"]') &&
                !find('[data-id="unknown"]') &&
                elsewhere() === "2,1",
            "daily guessed ownership or omitted remote",
        );
        await choose("project:alpha");
        picker().click();
        const input = await until(() => find("#board-filters input:focus"), "switcher lost focus");
        const previous = row("project:beta");
        const rowOrder = () => choiceValues(picker()).slice(0, 4).join();
        requireInBrowser(
            rowOrder() === "all,daily,project:alpha,project:beta",
            "recents not ordered by visits",
        );
        input.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
        );
        requireInBrowser(
            root().activeElement === find("#manage-projects"),
            "keyboard cannot reach management",
        );
        find("#manage-projects").dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Tab",
                shiftKey: true,
                bubbles: true,
                cancelable: true,
            }),
        );
        sessions[2].state = "blocked";
        snapshot.projectCatalog.items.reverse();
        refresh();
        await until(() => elsewhere() === "-,2", "attention did not update");
        requireInBrowser(
            rowOrder() === "all,daily,project:alpha,project:beta" &&
                root().activeElement === input &&
                row("project:beta") === previous &&
                summary(previous) === "-,1",
            "state update moved focus or a visited project",
        );
        input.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
        unmount();
        unmount = open();
        await until(
            () => ready() && picker().dataset.value === "project:alpha",
            "reopening forgot current project",
        );
        requireInBrowser(
            rowOrder() === "all,daily,project:alpha,project:beta",
            "reopening forgot visits",
        );
        failed = true;
        refresh();
        await until(() => !outside(), "a failed read kept claiming live counts");
        failed = false;
        refresh();
        await until(() => elsewhere() === "-,2", "recovery did not restore attention");
        outside().focus();
        sessions[2].state = "in_progress";
        sessions[4].state = "deferred";
        refresh();
        await until(
            () => !outside() && root().activeElement === picker(),
            "last reminder disappeared with focus",
        );
        find("#all-sessions").click();
        await until(() => picker().dataset.value === "all", "missing return without alerts");
    } finally {
        unmount();
    }
}

export async function stableProjectTargets(host) {
    const find = (query) => document.querySelector(query);
    const picker = () => find("#project-filter");
    const row = (id) =>
        choices(picker()).find((option) => option.dataset.optionId === `project:${id}`);
    const add = async (id, label = id) => {
        host.projects.unshift({ id, label, paths: [`/work/${id}`] });
        find("#refresh").click();
        await until(() => row(id), "project did not arrive");
    };
    await until(() => find(".card-title"), "initial read missing");
    picker().click();
    await add("x");
    await add("y");
    const x = row("x"),
        y = row("y");
    const top = (button) => button.getBoundingClientRect().top;
    const [first, second] = [top(x), top(y)];
    await add("a");
    await add("x2", "x");
    requireInBrowser(
        top(x) === first && top(y) === second && row("x") === x,
        "late project moved an existing target",
    );
    host.projects.splice(
        host.projects.findIndex(({ id }) => id === "x"),
        1,
    );
    find("#refresh").click();
    await until(() => !row("x"), "removed choice still available");
    requireInBrowser(top(y) === second && row("y") === y, "withdrawal moved another target");
    y.click();
    await until(
        () => picker().dataset.value === "project:y",
        "stationary click selected another project",
    );
    for (let index = 0; index < 80; index++)
        host.projects.push({ id: `test${index}`, label: `Project ${index}`, paths: [] });
    find("#refresh").click();
    await until(() => row("test79"), "missing long project list");
    picker().click();
    const list = find(".dropdown-panel:popover-open .dropdown-list");
    list.scrollTop = list.scrollHeight;
    requireInBrowser(list.scrollTop > 0, "long list did not scroll");
    picker().click();
    await Promise.resolve();
    picker().click();
    await until(
        () => !list.scrollTop && find("#board-filters input:focus"),
        "reopen lost the pinned destinations",
    );
    const previous = picker();
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    requireInBrowser(!previous.isConnected, "history suspension left old navigation mounted");
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await until(() => picker()?.dataset.value === "project:y", "browser history forgot this visit");
    requireInBrowser(
        choiceValues(picker()).slice(0, 3).join() === "all,daily,project:y" &&
            !find("#board-filters .dropdown-panel:popover-open"),
        "browser history reordered the recent visit or reopened the popup",
    );
}

export async function scopedNewSession(host) {
    const find = (query) => document.querySelector(query);
    const remote = { hostId: "remote-ssh:studio", hostLabel: "Studio", remote: true };
    host.health.remoteRegistry = [remote];
    host.projects.push(
        { ...remote, id: "x", label: "No creation", paths: ["/x"], canCreate: false },
        { ...remote, id: "y", label: "Available", paths: ["/y"] },
    );
    (await until(() => find("#refresh"), "missing refresh")).click();
    await until(
        () => choiceValues(find("#project-filter")).includes("project:x"),
        "missing remote projects",
    );
    chooseOption(find("#project-filter"), "project:x");
    await until(() => find("#project-filter").dataset.value === "project:x", "failed to enter X");
    find("#new-session").click();
    await until(() => find("#new-target[open] #new-host"), "picker missing");
    requireInBrowser(
        find("#new-host").dataset.value === `host:${remote.hostId}` &&
            !find("#new-project").dataset.value &&
            find("#new-target-open").disabled &&
            !host.newSessions.length,
        "an unavailable project defaulted to a different target",
    );
    chooseOption(find("#new-project"), "y");
    await until(() => !find("#new-target-open").disabled, "explicit alternate choice disabled");
    find("#new-target-cancel").click();
    requireInBrowser(!find("#new-target").open, "cancel did not close the new session picker");
    find("#refresh").click();
    await until(() => find("#project-filter:enabled"), "cancel did not unlock board");
    chooseOption(find("#project-filter"), "project:y");
    find("#filter-toggle").click();
    await until(() => find("#search:focus"), "scoped search missing");
    find("#new-session").click();
    await until(
        () => find("#new-target[open] #new-project")?.dataset.value === "y",
        "scoped search changed draft project",
    );
    find("#new-target-cancel").click();
    find("#refresh").click();
    await until(() => find("#filters-open:enabled"), "picker did not close");
    find("#filters-open").click();
    const hostButton = find('#host-filter [data-option-id="host:remote-ssh:studio"]');
    hostButton.focus();
    host.health.remoteRegistry = [];
    host.projects.splice(0);
    find("#refresh").click();
    await until(
        () => !hostButton.isConnected && document.activeElement === find("#filters-open"),
        "host disappearance lost keyboard focus",
    );
    requireInBrowser(!host.newSessions.length, "opening a target created a draft");
}
