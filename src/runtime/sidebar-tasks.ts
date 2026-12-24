/// <reference lib="dom" />

import { sidebarBuild } from "../extensions/desktop/renderer.js";

import { labels, oldArchiveSection } from "../extensions/placement.js";
import { type MountSidebarTaskView, sidebarDetached } from "../sidebar/contract.js";
import { scrollbarStyle, watchScrollbar } from "../sidebar/scrollbar.js";
import { sidebarInputBoundary } from "./interactions.js";

export { nativeModeControl } from "../extensions/desktop/mode-control.js";
export { usesWindowRpc } from "../extensions/desktop/renderer.js";

export const sidebarScrollMarker = "data-app-action-sidebar-scroll";
export const sidebarScroll = `[${sidebarScrollMarker}]`;
const taskView = "data-codex-enhancer-task-view";
const taskContainer = "data-codex-enhancer-tasks";

const enhancedScroll = `${sidebarScroll}:has(> [${taskContainer}][${taskView}])`;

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
    const navigation = ":is([data-sidebar-primary-navigation], [data-sidebar-destination])";
    const wordmark = ':is(svg[data-no-autosize="true"], .sr-only + svg)';
    const style = document.createElement("style");
    style.setAttribute("data-codex-enhancer-task-style", "");
    style.textContent = `
        [data-codex-enhancer-mode] :has(+ ${wordmark}),
        [data-codex-enhancer-mode] ${wordmark},
        [data-codex-enhancer-selected] svg {
            display: none !important;
        }
        [data-codex-enhancer-mode] :has(> ${wordmark})::after { content: "Enhancer"; }
        [data-codex-enhancer-choice]:focus { outline: none; }
        [${taskContainer}]:not([${taskView}]):not(:has(> *)) { display: none; }
        ${scrollbarStyle(enhancedScroll)}
        ${enhancedScroll}
        [data-app-action-sidebar-section]:not(${navigation}, ${navigation} *, :has(${navigation})):is(${headings.join(", ")}, :has([data-app-action-sidebar-thread-row])) {
            display: none !important;
        }
    `;
    return style;
}

function observeSidebarLayout(place: () => void) {
    const size = new ResizeObserver(place);
    const children = new MutationObserver(([change]) => {
        if (change?.target instanceof HTMLElement) {
            observe(change.target);
            place();
        }
    });
    function observe(scroll: HTMLElement) {
        size.disconnect();
        const sidebar = scroll.closest("aside");
        if (sidebar) size.observe(sidebar);
        size.observe(scroll);
        for (const child of scroll.children) size.observe(child);
    }
    return {
        watch(scroll: HTMLElement) {
            children.observe(scroll, { childList: true });
            observe(scroll);
        },
        stop() {
            children.disconnect();
            size.disconnect();
        },
    };
}

function pinHandle(container: HTMLElement) {
    let sidebar: HTMLElement | null = null;
    let covered = false;
    let stopScrollbar: (() => void) | undefined;
    const handle = () => container.shadowRoot?.getElementById("board-expand");
    function hide() {
        const button = handle();
        if (button?.matches(":popover-open")) button.hidePopover();
    }
    function place() {
        const button = handle();
        const tools = button?.parentElement;
        const scroll = container.parentElement;
        if (
            !button ||
            !tools ||
            !sidebar ||
            !scroll ||
            covered ||
            !container.isConnected ||
            !container.hasAttribute(taskView)
        )
            return hide();
        const bounds = sidebar.getBoundingClientRect();
        const row = tools.getBoundingClientRect();
        const viewport = scroll.getBoundingClientRect();
        if (!bounds.width || !row.height || !viewport.height) return hide();
        if (!button.matches(":popover-open")) button.showPopover();
        const half = button.offsetHeight / 2;
        const top = Math.max(viewport.top, half);
        const bottom = Math.min(viewport.bottom, innerHeight - half);
        button.style.left = `${bounds.right}px`;
        button.style.top = `${Math.max(top, Math.min(row.top + row.height / 2, bottom))}px`;
    }
    const observer = observeSidebarLayout(place);
    function stop() {
        hide();
        container.dispatchEvent(new Event(sidebarDetached));
        observer.stop();
        stopScrollbar?.();
        stopScrollbar = undefined;
        sidebar?.removeEventListener("scroll", place, true);
        sidebar = null;
    }
    return {
        place,
        cover(next: boolean) {
            if (covered === next) return;
            covered = next;
            place();
        },
        attach() {
            stop();
            sidebar = container.closest("aside");
            if (!sidebar) return;
            if (container.parentElement) {
                observer.watch(container.parentElement);
                stopScrollbar = watchScrollbar(container, container.parentElement, enhancedScroll);
            }
            sidebar.addEventListener("scroll", place, true);
            place();
        },
        stop,
    };
}

function placeTasks(scroll: HTMLElement, container: HTMLElement) {
    let tail = scroll.lastElementChild;
    while (tail && (tail === container || tail.matches("[hidden], script, style, template")))
        tail = tail.previousElementSibling;
    const before = tail ? tail.nextElementSibling : scroll.firstElementChild;
    if (before === container) return false;
    if (container.parentElement === scroll && typeof scroll.moveBefore === "function")
        scroll.moveBefore(container, before);
    else scroll.insertBefore(container, before);
    return true;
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
        placeTasks(scroll, container);
        handle.attach();
        const unmount = mount({
            container,
            watchEnhancer(listener) {
                listeners.add(listener);
                listener(false);
                return () => listeners.delete(listener);
            },
            setNativeSectionsHidden(hidden) {
                if (signal.aborted) return;
                container.toggleAttribute(taskView, hidden);
                handle.place();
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
    let binding: ReturnType<typeof sidebarBuild> | undefined;
    let view: ReturnType<typeof mountView> | undefined;

    function attach(scroll: HTMLElement) {
        if (view) {
            const sameScroll = view.container.parentElement === scroll;
            if (placeTasks(scroll, view.container)) {
                if (sameScroll) view.handle.place();
                else view.handle.attach();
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

    function reconcile(suspended: boolean, menuOpen = false) {
        if (lifetime.signal.aborted || document.readyState === "loading") return;
        if (suspended) return view?.handle.cover(true);
        binding ??= sidebarBuild();
        const { scroll, state, candidates } =
            binding === "ambiguous-renderer"
                ? { state: "ambiguous", candidates: 0, scroll: undefined }
                : locateScroll(binding !== "legacy");
        if (scroll) {
            attach(scroll);
            view?.handle.cover(menuOpen);
        } else if (view?.container.parentElement) {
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
