/// <reference lib="dom" />

import { labels, oldArchiveSection } from "../extensions/placement.js";
import { type MountSidebarTaskView, sidebarDetached } from "../sidebar/contract.js";
import { sidebarInputBoundary } from "./interactions.js";

export const sidebarScrollMarker = "data-app-action-sidebar-scroll";
export const sidebarScroll = `[${sidebarScrollMarker}]`;
const taskView = "data-codex-enhancer-task-view";
const taskContainer = "data-codex-enhancer-tasks";
const windowsStoreBuild = "26.1212.2500.0";
const fedoraBuild = "26.1212.21740";
const windowRpcBuilds = new Map([
    ["/assets/348410.db75a7f5a0.js", fedoraBuild],
    ["/assets/348410.05d7693a3f.js", windowsStoreBuild],
    ["/assets/348410.ea3d945f39.js", "26.1209.41427"],
    ["/assets/348410.f9b642d3b6.js", "26.1209.21633"],
    ["/assets/348410.4632351aa0.js", "26.1209.22210"],
    ["/assets/348410.676ed1a9f4.js", "26.1209.32027"],
]);
const rendererBuilds = new Map([
    ...windowRpcBuilds,
    ["/assets/348410.beb5f48e0d.js", "26.1204.51411"],
    ["/assets/348410.72fffc68ce.js", "26.1201.41126"],
    ["/assets/348410.e9ea667b94.js", "26.1123.101703"],
]);

function rendererBuild() {
    const matches = [...document.querySelectorAll<HTMLScriptElement>("script[type=module][src]")]
        .map(({ src }) => new URL(src))
        .filter(({ origin }) => origin === location.origin)
        .flatMap(({ pathname }) => rendererBuilds.get(pathname) ?? []);
    if (matches.length > 1) return "ambiguous-renderer";
    return matches[0] ?? "legacy";
}

function sidebarBuild() {
    const build = rendererBuild();
    if (build === fedoraBuild && window.__officialPlatform !== "linux") return "legacy";
    return build === windowsStoreBuild ? "legacy" : build;
}

export function usesWindowRpc() {
    const build = rendererBuild();
    if (build === fedoraBuild) return window.__officialPlatform === "linux";
    if (build === windowsStoreBuild) return window.__officialPlatform === "win32";
    return [...windowRpcBuilds.values()].includes(build);
}

export function nativeModeControl(covered = false): HTMLButtonElement | undefined {
    const build = sidebarBuild();
    if (build === "legacy" || build === "ambiguous-renderer") return;
    const selector =
        '[data-sidebar-navigation-root="true"] nav button[data-size="lg"][data-optically-align="start"][aria-haspopup="menu"]';
    const candidates = [...document.querySelectorAll<HTMLButtonElement>(selector)];
    const controls = candidates.filter((control) =>
        control.checkVisibility({ visibilityProperty: true }),
    );
    if (covered && !controls.length && candidates.length === 1 && candidates[0]?.checkVisibility())
        return candidates[0];
    return controls.length === 1 ? controls[0] : undefined;
}

function visibleScrolls(checked: boolean) {
    const selector = checked ? `aside nav ${sidebarScroll}` : sidebarScroll;
    return [...document.querySelectorAll<HTMLElement>(selector)].filter(
        (element) =>
            element.getClientRects().length > 0 &&
            getComputedStyle(element).visibility === "visible" &&
            !element.closest("[inert], [aria-hidden='true']"),
    );
}

function locateScroll(checked: boolean) {
    const matches = visibleScrolls(checked);
    const candidates = matches.length;
    if (checked && candidates > 1) return { state: "ambiguous", candidates };
    const scroll = matches[0];
    return { state: scroll ? "ready" : "waiting", candidates, scroll };
}

function sectionVisibilityStyle() {
    const labelsToHide = [
        ...Object.values(labels),
        oldArchiveSection,
        "Projects",
        "Recents",
        "项目",
        "最近",
    ];
    const headings = labelsToHide.map(
        (label) => `[data-app-action-sidebar-section-heading="${CSS.escape(label)}"]`,
    );
    const style = document.createElement("style");
    style.setAttribute("data-codex-enhancer-task-style", "");
    style.textContent = `
        [data-codex-enhancer-mode] > span > span > span > svg,
        [data-codex-enhancer-selected] [role=menuitem]:not([data-codex-enhancer-choice]) > div > svg {
            display: none !important;
        }
        [data-codex-enhancer-mode] > span > span > span::after { content: "Enhancer"; }
        [data-codex-enhancer-choice]:focus { outline: none; }
        [${taskContainer}]:not([${taskView}]):not(:has(> *)) { display: none; }
        ${sidebarScroll}:has(> [${taskContainer}][${taskView}])
        [data-app-action-sidebar-section]:is(${headings.join(", ")}, :has([data-app-action-sidebar-thread-row])) {
            display: none !important;
        }
    `;
    return style;
}

function pinHandle(container: HTMLElement) {
    let sidebar: HTMLElement | null = null;
    function place() {
        const bounds = sidebar?.getBoundingClientRect();
        const button = container.shadowRoot?.getElementById("board-expand");
        if (!button || !bounds?.width) return;
        const rect = button.getBoundingClientRect();
        if (!rect.width) return;
        const scroll = container.parentElement;
        if (!scroll) return;
        const viewport = scroll.getBoundingClientRect();
        const rail =
            scroll.scrollHeight > scroll.clientHeight ? viewport.width - scroll.clientWidth : 0;
        const right = Math.min(bounds.right, viewport.right - rail) - 1;
        const edge = button.offsetLeft + right - rect.right;
        const outset = right - container.getBoundingClientRect().right;
        const middle = button.offsetTop + bounds.top - rect.top + (bounds.height - rect.height) / 2;
        button.style.setProperty("--drawer-outset", `${outset}px`);
        container.style.setProperty("--drawer-edge", `${edge}px`);
        container.style.setProperty("--drawer-middle", `${middle}px`);
    }
    const observer = new ResizeObserver(place);
    function stop() {
        container.dispatchEvent(new Event(sidebarDetached));
        observer.disconnect();
        sidebar?.removeEventListener("scroll", place, true);
    }
    return {
        attach() {
            const current = container.closest("aside");
            stop();
            sidebar = current;
            if (!sidebar) return;
            observer.observe(sidebar);
            observer.observe(container);
            if (container.parentElement) observer.observe(container.parentElement);
            sidebar.addEventListener("scroll", place, true);
            place();
        },
        stop,
    };
}

function mountView(scroll: HTMLElement, mount: MountSidebarTaskView, signal: AbortSignal) {
    const container = document.createElement("section");
    container.setAttribute(taskContainer, "");
    const handle = pinHandle(container);
    const style = sectionVisibilityStyle();
    const listeners = new Set<(active: boolean) => void>();
    function remove() {
        handle.stop();
        container.removeAttribute(taskView);
        container.remove();
        style.remove();
    }
    try {
        document.head.append(style);
        scroll.prepend(container);
        handle.attach();
        const unmount = mount({
            container,
            watchEnhancer(listener) {
                listeners.add(listener);
                listener(false);
                return () => listeners.delete(listener);
            },
            setNativeSectionsHidden(hidden) {
                if (!signal.aborted) container.toggleAttribute(taskView, hidden);
            },
        });
        const stopInput = sidebarInputBoundary(container);
        return {
            container,
            handle,
            show(active: boolean) {
                if (!active && container.hasAttribute(taskView))
                    container.dispatchEvent(new Event(sidebarDetached));
                for (const listener of listeners) listener(active);
            },
            release() {
                try {
                    stopInput?.();
                    unmount();
                } finally {
                    remove();
                }
            },
        };
    } catch (error) {
        remove();
        throw error;
    }
}

export function taskSidebarSurface(
    mount: MountSidebarTaskView,
    proof: (stage: string, detail: Record<string, unknown>) => void,
) {
    const lifetime = new AbortController();
    let status: string | undefined;
    let binding: ReturnType<typeof rendererBuild> | undefined;
    let view: ReturnType<typeof mountView> | undefined;

    function attach(scroll: HTMLElement) {
        if (view) {
            if (view.container.parentElement !== scroll) {
                scroll.prepend(view.container);
                view.handle.attach();
            }
            return;
        }
        try {
            const mounted = mountView(scroll, mount, lifetime.signal);
            if (lifetime.signal.aborted) mounted.release();
            else view = mounted;
        } catch (error) {
            status = "mount-failed";
            lifetime.abort();
            proof("task-sidebar-surface", { state: status, build: binding, error: String(error) });
        }
    }

    function reconcile(suspended: boolean) {
        if (lifetime.signal.aborted || suspended || document.readyState === "loading") return;
        binding ??= sidebarBuild();
        const { scroll, state, candidates } =
            binding === "ambiguous-renderer"
                ? { state: "ambiguous", candidates: 0, scroll: undefined }
                : locateScroll(binding !== "legacy");
        if (scroll) attach(scroll);
        else if (view?.container.parentElement) {
            view.handle.stop();
            view.container.remove();
        }
        if (!lifetime.signal.aborted && status !== state) {
            status = state;
            proof("task-sidebar-surface", { state, build: binding, candidates });
        }
    }

    return {
        get container() {
            return view?.container;
        },
        show: (active: boolean) => view?.show(active),
        reconcile,
        stop() {
            if (lifetime.signal.aborted) return;
            lifetime.abort();
            const owned = view;
            view = undefined;
            owned?.release();
        },
    };
}
