import { desktopAdapterIssue } from "../../i18n/wire/desktopAdapter.js";
import type {
    ConversationRouteIdentity,
    ConversationTarget,
    NavigationChange,
    NavigationPage,
} from "../../navigation/contract.js";
import { isRecord } from "../../object.js";
import { isThreadId } from "./identity.js";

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
export const workspaceNavigation = "data-codex-enhancer-workspace-navigation";
export const workspaceNavigationEvent = "codex-enhancer:workspace-navigation";
export const workspaceRouteChanged = "data-codex-enhancer-workspace-route-changed";
export const stopWorkspaceWatch = "codex-enhancer:workspace-watch-stop";
export const conversationScrim = "data-codex-enhancer-conversation-scrim";
export const boardLocalDraft = "data-codex-enhancer-local-draft";
export const boardNewConversation = "data-codex-enhancer-board-new-conversation";
export const cloudDraftConversation = "data-codex-enhancer-cloud-draft-conversation";
export const cloudDraftProject = "data-codex-enhancer-cloud-draft-project";
const boardDestination = "data-codex-enhancer-board-destination";
const workspaceConversation = "data-codex-enhancer-workspace-conversation";
const archivingConversation = "data-codex-enhancer-archiving-conversation";

export function cloudConversationPath(threadId: string, projectId: string | null) {
    const conversation = `/c/${threadId}`;
    return projectId ? `/g/${projectId}${conversation}` : conversation;
}

function conversationKey(pathname: string, hostId: string): string {
    return JSON.stringify([pathname, hostId]);
}

function routeConversation(state?: RouteState): string {
    const { pathname, search } = state?.location ?? {};
    if (typeof search !== "string") return "";
    const cloud = cloudThreadOnRoute(pathname);
    if (cloud) return targetConversation({ cloud: true, threadId: cloud });
    if (!pathname?.startsWith("/local/")) return "";
    return conversationKey(pathname, new URLSearchParams(search).get("hostId") ?? "local");
}

function targetConversation(target: ConversationRouteIdentity): string {
    if ("cloud" in target) return cloudConversationPath(target.threadId, null);
    return conversationKey(`/local/${encodeURIComponent(target.threadId)}`, target.hostId);
}

export function submittedLocalDraft(location: RouteState["location"], id: string) {
    if (location?.pathname !== `/local/${id}` || !isRecord(location.state)) return false;
    const { submittedThreadId } = location.state;
    const hosts = new URLSearchParams(location.search).getAll("hostId");
    return (
        submittedThreadId === id &&
        (hosts.length === 0 || (hosts.length === 1 && hosts[0] === "local"))
    );
}

function draftSubmission(
    bound: string | null,
    previous: RouteState["location"],
    { historyAction, location }: RouteState,
) {
    if (historyAction !== "REPLACE" && historyAction !== "PUSH") return false;
    const thread = location?.pathname?.match(/^\/local\/([^/]+)$/)?.[1];
    const state = location?.state;
    if (!thread || !isRecord(state)) return false;
    const { submittedThreadId, pendingChatStart } = state;
    if (previous?.pathname === "/") {
        if (historyAction === "REPLACE" && bound && submittedLocalDraft(location, bound))
            return true;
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
const cloudRoute = /^\/(?:g\/([^/]+)\/)?c\/([^/]+)$/;
const namedProject = /^(g-p-(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}))-.+$/i;

export function canonicalCloudPath(path: string | undefined) {
    const match = path?.match(cloudRoute);
    const project = match?.[1]?.match(namedProject)?.[1];
    return project && match?.[2] ? cloudConversationPath(match[2], project) : path;
}

export function isLocalCloudDraftId(id: unknown): id is `local-chatgpt:${string}` {
    return (
        typeof id === "string" &&
        id.startsWith(cloudDraftPrefix) &&
        isThreadId(id.slice(cloudDraftPrefix.length))
    );
}

export function isCloudDraftId(id: unknown): id is string {
    return isThreadId(id) || isLocalCloudDraftId(id);
}

function cloudRouteId(path: string | undefined, project: string | null) {
    const match = canonicalCloudPath(path)?.match(cloudRoute);
    const id = match?.[2]?.replace(/%3a/i, ":");
    return !match?.[1] || match[1] === project ? id : undefined;
}

export function cloudThreadOnRoute(path: string | undefined) {
    const id = path?.match(cloudRoute)?.[2];
    return isThreadId(id) ? id : undefined;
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

function navigationPage(state: RouteState | undefined, hasDraft: boolean): NavigationPage {
    const { pathname, search } = state?.location ?? {};
    if (typeof pathname !== "string" || typeof search !== "string") return { kind: "unavailable" };
    const local = pathname.match(/^\/local\/([^/]+)$/)?.[1];
    if (isThreadId(local)) {
        const hostId = new URLSearchParams(search).get("hostId") ?? "local";
        return { kind: "conversation", conversation: { hostId, threadId: local } };
    }
    const cloud = cloudThreadOnRoute(pathname);
    if (cloud) return { kind: "conversation", conversation: { cloud: true, threadId: cloud } };
    return {
        kind:
            pathname === "/" || (hasDraft && local?.startsWith("client-new-thread:"))
                ? "draft"
                : "other",
    };
}

function workspaceChange(
    anchor: Element,
    state: RouteState,
    next: string,
    submitted: boolean,
): NavigationChange["reason"] {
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
    return submitted
        ? "draft-submitted"
        : archiveFallback
          ? "archive-fallback"
          : expected !== null &&
              (expected === next || expected === canonicalCloudPath(state.location?.pathname))
            ? "requested"
            : "native-navigation";
}

export function watchWorkspaceRoute(
    router: ConversationRouter,
    id: string,
    submittedCloudId?: SubmittedCloudId,
    retireOnNavigation = true,
): boolean {
    const anchor = document.querySelector(`[${workspaceWatch}="${id}"]`);
    if (!anchor || !router.state?.location || !router.subscribe) return false;
    if (anchor.hasAttribute(workspaceNavigation)) return true;
    const path = ({ location }: RouteState) =>
        `${location?.pathname ?? ""}${location?.search ?? ""}`;
    const hasDraft = () => anchor.querySelector(`[${boardNewConversation}]`) !== null;
    const publish = (state: RouteState, reason: NavigationChange["reason"]) => {
        const update: NavigationChange = { page: navigationPage(state, hasDraft()), reason };
        anchor.setAttribute(workspaceNavigation, JSON.stringify(update));
        anchor.dispatchEvent(new Event(workspaceNavigationEvent));
    };
    let previous = router.state;
    let active = true;
    anchor.setAttribute(workspaceConversation, routeConversation(previous));
    const stop = router.subscribe((state) => {
        if (!active) return;
        const next = path(state);
        if (next === path(previous) || replacesProjectSlug(previous, state)) {
            previous = state;
            return;
        }
        const draft = anchor.querySelector(`[${boardNewConversation}]`);
        const submitted =
            draft !== null &&
            (draftSubmission(anchor.getAttribute(boardLocalDraft), previous.location, state) ||
                cloudDraftSubmission(draft, previous.location, state, submittedCloudId));
        anchor.removeAttribute(boardLocalDraft);
        previous = state;
        const reason = workspaceChange(anchor, state, next, submitted);
        if (retireOnNavigation && reason === "native-navigation")
            anchor.setAttribute(workspaceRouteChanged, "");
        publish(state, reason);
    });
    if (typeof stop !== "function") return false;
    anchor.addEventListener(
        stopWorkspaceWatch,
        () => {
            active = false;
            stop();
        },
        { once: true },
    );
    publish(previous, "initial");
    return true;
}

function replacesProjectSlug(previous: RouteState, next: RouteState) {
    const from = previous.location?.pathname;
    const to = next.location?.pathname;
    return (
        next.historyAction === "REPLACE" &&
        from !== undefined &&
        to !== undefined &&
        from !== to &&
        previous.location?.search === next.location?.search &&
        canonicalCloudPath(from) === canonicalCloudPath(to)
    );
}

export function preserveBoardOnArchive(boardRoute: string, target: ConversationRouteIdentity) {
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
    openAttempt?: string,
): Promise<Awaited<T>> {
    const anchor = requireBoardRoute(boardRoute);
    if (openAttempt !== undefined && !conversationAnchor(openAttempt))
        throw new Error(desktopAdapterIssue.cancelled);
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
    if (!anchor) throw new Error(desktopAdapterIssue.leftBoard);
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
        return canonicalCloudPath(pathname) ===
            cloudConversationPath(target.threadId, target.projectId)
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
    const anchor = conversationAnchor(id);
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

function conversationAnchor(id: string) {
    return document.querySelector(`[${routeAnchor}="${id}"]`);
}
