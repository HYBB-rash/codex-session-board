export function sidebarOrder() {
    const { tasks } = window.fixture;
    const scroll = tasks.parentElement;
    const navigation = scroll.querySelectorAll(
        "[data-sidebar-primary-navigation], [data-sidebar-destination]",
    );
    const visible = [...navigation].filter((node) =>
        node.checkVisibility({ visibilityProperty: true }),
    );
    const top = tasks.getBoundingClientRect().top;
    const bottom = Math.max(0, ...visible.map((node) => node.getBoundingClientRect().bottom));
    const last = [...scroll.children].filter((node) => node.checkVisibility()).at(-1);
    return { visible: visible.length, bottom, top, last: last === tasks };
}

export function trackSidebar() {
    const { tasks } = window.fixture;
    const scroll = tasks.parentElement;
    const host = scroll?.closest("aside");
    if (!host?.isConnected || !scroll.matches("aside nav [data-app-action-sidebar-scroll]"))
        throw Error("missing native sidebar owner");
    const proof = { scroll, host, removed: false, detached: false };
    window.fixture.sidebar = proof;
    const observer = new MutationObserver((changes) => {
        if (!changes.some((change) => [...change.removedNodes].includes(tasks))) return;
        proof.removed = true;
        observer.disconnect();
    });
    observer.observe(scroll, { childList: true });
    tasks.addEventListener(
        "codex-enhancer:sidebar-detached",
        () => {
            proof.detached = true;
        },
        { once: true },
    );
}

export function hiddenSidebar() {
    const { tasks, sidebar } = window.fixture;
    const { host, scroll, removed, detached } = sidebar;
    return {
        oldHostConnected: host.isConnected,
        removed,
        detached,
        released: !tasks.isConnected && !tasks.parentNode,
        tasks: document.querySelectorAll("[data-codex-enhancer-tasks]").length,
        retained: scroll.isConnected,
        visible: scroll.checkVisibility({ visibilityProperty: true }),
        parked: !!scroll.closest("[inert][data-sidebar-collapsed]"),
    };
}

export function restoredSidebar() {
    const { tasks, sidebar } = window.fixture;
    const views = document.querySelectorAll("[data-codex-enhancer-tasks]");
    const parent = tasks.parentElement;
    const host = parent?.closest("aside");
    return {
        oldHostConnected: sidebar.host.isConnected,
        newHost: !!host?.isConnected && host !== sidebar.host,
        sameScroll: parent === sidebar.scroll,
        oldScrollConnected: sidebar.scroll.isConnected,
        sameView: views[0] === tasks,
        tasks: views.length,
        styles: document.querySelectorAll("[data-codex-enhancer-task-style]").length,
        active:
            !!parent?.matches("aside nav [data-app-action-sidebar-scroll]") &&
            !parent.closest("[inert],[aria-hidden=true],[data-sidebar-collapsed]") &&
            parent.checkVisibility({ visibilityProperty: true }),
    };
}
