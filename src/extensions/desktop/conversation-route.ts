import { isRecord } from "../../object.js";
import { isThreadId } from "./identity.js";
import type { DesktopCommand } from "./main.js";

export type ConversationTarget = Extract<DesktopCommand, { kind: "watch-conversation" }>["target"];

interface RouteState {
    historyAction?: string;
    location?: { pathname?: string; search?: string; state?: unknown };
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
export const boardNewConversation = "data-codex-enhancer-board-new-conversation";
export const cloudDraftConversation = "data-codex-enhancer-cloud-draft-conversation";
export const cloudDraftProject = "data-codex-enhancer-cloud-draft-project";
const boardDestination = "data-codex-enhancer-board-destination";
const workspaceConversation = "data-codex-enhancer-workspace-conversation";
const archivingConversation = "data-codex-enhancer-archiving-conversation";

type ConversationIdentity = Pick<
    Extract<ConversationTarget, { hostId: string }>,
    "hostId" | "threadId"
>;

export function cloudConversationPath(threadId: string, projectId: string | null) {
    const conversation = `/c/${threadId}`;
    return projectId ? `/g/${projectId}${conversation}` : conversation;
}

function conversationKey(pathname: string, hostId: string): string {
    return JSON.stringify([pathname, hostId]);
}

function routeConversation(state?: RouteState): string {
    const { pathname, search } = state?.location ?? {};
    if (!pathname?.startsWith("/local/") || typeof search !== "string") return "";
    return conversationKey(pathname, new URLSearchParams(search).get("hostId") ?? "local");
}

function targetConversation(target: ConversationIdentity): string {
    return conversationKey(`/local/${encodeURIComponent(target.threadId)}`, target.hostId);
}

function draftSubmission(
    previous: RouteState["location"],
    { historyAction, location }: RouteState,
) {
    if (historyAction !== "REPLACE" && historyAction !== "PUSH") return false;
    const thread = location?.pathname?.match(/^\/local\/([^/]+)$/)?.[1];
    const state = location?.state;
    if (!thread || !isRecord(state)) return false;
    const { submittedThreadId, pendingChatStart } = state;
    if (previous?.pathname === "/") {
        return (
            submittedThreadId === thread &&
            (isThreadId(thread) ||
                (pendingChatStart === true && /^client-new-thread:[\da-f-]{36}$/.test(thread)))
        );
    }
    const prior = previous?.state;
    if (pendingChatStart !== true || !isRecord(prior)) return false;
    const { pendingChatStart: wasPending, submittedThreadId: previousDraftId } = prior;
    return (
        historyAction === "REPLACE" &&
        isThreadId(thread) &&
        typeof submittedThreadId === "string" &&
        submittedThreadId.startsWith("client-new-thread:") &&
        previous?.pathname === `/local/${submittedThreadId}` &&
        wasPending === true &&
        previousDraftId === submittedThreadId
    );
}

type SubmittedCloudId = (draftId: string) => string | undefined;
const cloudDraftPrefix = "local-chatgpt:";

export function isCloudDraftId(id: unknown): id is string {
    return (
        typeof id === "string" &&
        (isThreadId(id) ||
            (id.startsWith(cloudDraftPrefix) && isThreadId(id.slice(cloudDraftPrefix.length))))
    );
}

function cloudRouteId(path: string | undefined, project: string | null) {
    const match = path?.match(/^\/(?:g\/([^/]+)\/)?c\/([^/]+)$/);
    const id = match?.[2]?.replace(/%3a/i, ":");
    return !match?.[1] || match[1] === project ? id : undefined;
}

function cloudDraftSubmission(
    draft: Element,
    previous: RouteState["location"],
    { historyAction, location }: RouteState,
    submittedId?: SubmittedCloudId,
): boolean {
    const id = draft.getAttribute(cloudDraftConversation);
    if (!isCloudDraftId(id) || (historyAction !== "REPLACE" && historyAction !== "PUSH"))
        return false;
    const project = draft.getAttribute(cloudDraftProject);
    const { initialChatGptConversationId } = isRecord(previous?.state) ? previous.state : {};
    const fromHome = previous?.pathname === "/" && initialChatGptConversationId === id;
    if (!fromHome && cloudRouteId(previous?.pathname, project) !== id) return false;
    const next = cloudRouteId(location?.pathname, project);
    if (next === id && !isThreadId(next)) return true;
    if (!isThreadId(next) || (next !== id && next !== submittedId?.(id))) return false;
    draft.removeAttribute(cloudDraftConversation);
    draft.removeAttribute(cloudDraftProject);
    return true;
}

export function watchWorkspaceRoute(
    router: ConversationRouter,
    id: string,
    submittedCloudId?: SubmittedCloudId,
): boolean {
    const anchor = document.querySelector(`[${workspaceWatch}="${id}"]`);
    if (!anchor || !router.state?.location || !router.subscribe) return false;
    const path = ({ location }: RouteState) =>
        `${location?.pathname ?? ""}${location?.search ?? ""}`;
    let previous = router.state;
    anchor.setAttribute(workspaceConversation, routeConversation(router.state));
    const stop = router.subscribe((state) => {
        const next = path(state);
        if (next === path(previous)) {
            previous = state;
            return;
        }
        const draft = anchor.querySelector(`[${boardNewConversation}]`);
        const submitted =
            draft !== null &&
            (draftSubmission(previous.location, state) ||
                cloudDraftSubmission(draft, previous.location, state, submittedCloudId));
        previous = state;
        const expected = anchor.getAttribute(boardDestination);
        const archiving = anchor.getAttribute(archivingConversation);
        const archiveFallback =
            archiving !== null &&
            archiving === anchor.getAttribute(workspaceConversation) &&
            state.historyAction === "REPLACE" &&
            next === "/";
        anchor.setAttribute(workspaceConversation, routeConversation(state));
        anchor.removeAttribute(archivingConversation);
        anchor.removeAttribute(boardDestination);
        if (
            !submitted &&
            !archiveFallback &&
            expected !== next &&
            expected !== state.location?.pathname
        )
            anchor.setAttribute(workspaceRouteChanged, "");
    });
    anchor.addEventListener(stopWorkspaceWatch, stop, { once: true });
    return true;
}

export function preserveBoardOnArchive(boardRoute: string, target: ConversationIdentity) {
    const anchor = findBoardRoute(boardRoute);
    const key = targetConversation(target);
    if (anchor?.getAttribute(workspaceConversation) !== key) return;
    anchor.setAttribute(archivingConversation, key);
    return () => {
        if (anchor.getAttribute(archivingConversation) === key)
            anchor.removeAttribute(archivingConversation);
    };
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
    const anchor = findBoardRoute(boardRoute);
    if (!anchor) throw new Error("原看板已关闭或 Codex 已转到其他页面");
    return anchor;
}

function findBoardRoute(boardRoute: string) {
    return document.querySelector(
        `[${workspaceWatch}="${boardRoute}"]:not([${workspaceRouteChanged}])`,
    );
}

function routeState(state: RouteState | undefined, target: ConversationTarget): ConversationRoute {
    const { pathname, search } = state?.location ?? {};
    if (typeof pathname !== "string" || typeof search !== "string") return "unavailable";
    if ("cloud" in target)
        return pathname === cloudConversationPath(target.threadId, target.projectId)
            ? "current"
            : "changed";
    return routeConversation(state) === targetConversation(target) ? "current" : "changed";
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
    retire?: (close: () => void) => (() => void) | undefined,
): boolean {
    const anchor = document.querySelector(`[${routeAnchor}="${id}"]`);
    if (!anchor) return false;
    const stop = observeConversationRoute(router, target, (route) =>
        anchor.setAttribute(routeStatus, route),
    );
    if (!stop) return false;
    const detach = retire?.(() => {
        stop();
        anchor.setAttribute(routeStatus, "changed");
    });
    anchor.addEventListener(
        stopRouteWatch,
        () => {
            stop();
            detach?.();
        },
        { once: true },
    );
    return true;
}
