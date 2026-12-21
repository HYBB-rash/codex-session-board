/// <reference lib="dom" />

import { sidebarBuild } from "../extensions/desktop/renderer.js";

import { labels, oldArchiveSection } from "../extensions/placement.js";
import { type MountSidebarTaskView, sidebarDetached } from "../sidebar/contract.js";
import { sidebarInputBoundary } from "./interactions.js";

export { nativeModeControl } from "../extensions/desktop/mode-control.js";
export { usesWindowRpc } from "../extensions/desktop/renderer.js";

export const sidebarScrollMarker = "data-app-action-sidebar-scroll";
export const sidebarScroll = `[${sidebarScrollMarker}]`;
const taskView = "data-codex-enhancer-task-view";
const taskContainer = "data-codex-enhancer-tasks";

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
        ${sidebarScroll}:has(> [${taskContainer}][${taskView}])
        [data-app-action-sidebar-section]:not(${navigation}, ${navigation} *, :has(${navigation})):is(${headings.join(", ")}, :has([data-app-action-sidebar-thread-row])) {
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
        const contentRight = viewport.left + scroll.clientLeft + scroll.clientWidth;
        const right = Math.min(bounds.right, contentRight) - 1;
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
        place,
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
