import type { DesktopCommand } from "./main.js";

export type ConversationTarget = Extract<DesktopCommand, { kind: "watch-conversation" }>["target"];

interface RouteState {
    location?: { pathname?: string; search?: string };
}

export interface ConversationRouter {
    state?: RouteState;
    subscribe?(listener: (state: RouteState) => void): () => void;
}

export type ConversationRoute = "current" | "changed" | "unavailable";
export const routeAnchor = "data-codex-enhancer-conversation-watch";
export const routeStatus = "data-codex-enhancer-conversation-route";
export const stopRouteWatch = "codex-enhancer:conversation-watch-stop";
export const workspaceWatch = "data-codex-enhancer-workspace-watch";
export const workspaceRouteChanged = "data-codex-enhancer-workspace-route-changed";
export const stopWorkspaceWatch = "codex-enhancer:workspace-watch-stop";
const boardDestination = "data-codex-enhancer-board-destination";

export function watchWorkspaceRoute(router: ConversationRouter, id: string): boolean {
    const anchor = document.querySelector(`[${workspaceWatch}="${id}"]`);
    if (!anchor || !router.state?.location || !router.subscribe) return false;
    const path = ({ location }: RouteState) =>
        `${location?.pathname ?? ""}${location?.search ?? ""}`;
    let previous = path(router.state);
    const stop = router.subscribe((state) => {
        const next = path(state);
        if (next === previous) return;
        previous = next;
        const expected = anchor.getAttribute(boardDestination);
        anchor.removeAttribute(boardDestination);
        if (expected !== next && expected !== state.location?.pathname)
            anchor.setAttribute(workspaceRouteChanged, "");
    });
    anchor.addEventListener(stopWorkspaceWatch, stop, { once: true });
    return true;
}

export async function navigateBesideBoard<T>(
    boardRoute: string | undefined,
    destination: string,
    navigate: () => T,
): Promise<Awaited<T>> {
    const anchor = requireBoardRoute(boardRoute);
    anchor?.setAttribute(boardDestination, destination);
    try {
        return await navigate();
    } finally {
        if (anchor?.getAttribute(boardDestination) === destination)
            anchor.removeAttribute(boardDestination);
    }
}

export function requireBoardRoute(boardRoute?: string) {
    if (boardRoute === undefined) return null;
    const anchor = document.querySelector(
        `[${workspaceWatch}="${boardRoute}"]:not([${workspaceRouteChanged}])`,
    );
    if (!anchor) throw new Error("原看板已关闭或 Codex 已转到其他页面");
    return anchor;
}

function routeState(state: RouteState | undefined, target: ConversationTarget): ConversationRoute {
    const { pathname, search } = state?.location ?? {};
    if (typeof pathname !== "string" || typeof search !== "string") return "unavailable";
    const hostId = new URLSearchParams(search).get("hostId") ?? "local";
    return pathname === `/local/${encodeURIComponent(target.threadId)}` && hostId === target.hostId
        ? "current"
        : "changed";
}

export function observeConversationRoute(
    router: ConversationRouter,
    target: ConversationTarget,
    publish: (route: ConversationRoute) => void,
): (() => void) | undefined {
    if (typeof router.subscribe !== "function") return;
    let active = true;
    let last: ConversationRoute | undefined;
    function update(state: RouteState | undefined) {
        if (!active || (last && last !== "current")) return;
        const next = routeState(state, target);
        if (next !== last) publish(next);
        last = next;
    }
    const unsubscribe = router.subscribe(update);
    if (typeof unsubscribe !== "function") return;
    update(router.state);
    return () => {
        if (!active) return;
        active = false;
        unsubscribe();
    };
}

export function watchConversationRoute(
    router: ConversationRouter,
    target: ConversationTarget,
    id: string,
): boolean {
    const anchor = document.querySelector(`[${routeAnchor}="${id}"]`);
    if (!anchor) return false;
    const stop = observeConversationRoute(router, target, (route) =>
        anchor.setAttribute(routeStatus, route),
    );
    if (!stop) return false;
    anchor.addEventListener(stopRouteWatch, stop, { once: true });
    return true;
}
