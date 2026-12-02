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
