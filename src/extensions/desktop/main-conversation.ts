import { isRecord } from "../../object.js";
import { sha256Hex } from "../encoding.js";
import type { ThreadRef } from "./connection.js";
import {
    type ConversationRouter,
    cloudThreadOnRoute,
    isLocalCloudDraftId,
} from "./conversation-route.js";
import { type HostId, hostId, isThreadId, type ThreadId } from "./identity.js";

export const mainWatchAnchor = "data-codex-enhancer-main-watch";
export const mainConversationValue = "data-codex-enhancer-main-conversation";
export const stopMainWatch = "codex-enhancer:main-conversation-stop";

type CloudThread = { cloud: true; threadId: ThreadId; draftId?: `local-chatgpt:${string}` };
type MainThread = ThreadRef | CloudThread;
type ResolveDraft = (draftId: string) => unknown;
export type MainConversation = MainThread & { accountScope: string };
export type WatchMainConversation = (
    listener: (conversation: MainConversation | null) => void,
) => () => void;

function readPublishedConversation(container: HTMLElement): MainConversation | null {
    const encoded = container.getAttribute(mainConversationValue);
    if (encoded === null) return null;
    let value: unknown;
    try {
        value = JSON.parse(encoded);
    } catch {
        return null;
    }
    if (!isRecord(value)) return null;
    const { accountScope, hostId: host, threadId, cloud } = value;
    if (typeof accountScope !== "string" || !isThreadId(threadId)) return null;
    if (cloud === true) {
        const { draftId } = value;
        if (draftId === undefined) return { accountScope, cloud, threadId };
        return isLocalCloudDraftId(draftId) ? { accountScope, cloud, threadId, draftId } : null;
    }
    const targetHost = typeof host === "string" ? hostId(host) : null;
    return targetHost ? { accountScope, hostId: targetHost, threadId } : null;
}

export function observeMainConversation(
    container: HTMLElement,
    listener: Parameters<WatchMainConversation>[0],
) {
    const publish = () => listener(readPublishedConversation(container));
    const observer = new MutationObserver(publish);
    publish();
    observer.observe(container, { attributes: true, attributeFilter: [mainConversationValue] });
    return () => observer.disconnect();
}

type RenderedConversation = { thread: MainThread | null; ready: boolean };
type ResolveHost = (marker: Element, threadId: ThreadId) => HostId | null;

const mainSurface = "main[data-app-shell-main-surface]";
const activePage = '[data-app-shell-active-page="true"]';
const inactivePage = '[hidden], [data-app-shell-active-page="false"]';
const focusArea = "data-app-shell-focus-area";
const timelineSelector = "[data-app-action-timeline-scroll]";
const openingSkeleton = "[data-thread-opening-skeleton]";
const conversationId = "data-above-composer-conversation-id";

function visible(element: Element) {
    return (
        !element.closest(inactivePage) &&
        element.checkVisibility?.({ visibilityProperty: true }) === true
    );
}

function activeMainSurface() {
    return [...document.querySelectorAll(mainSurface)].find(visible) ?? null;
}

function mainConversationLoading(surface: Element | null) {
    return [...(surface?.querySelectorAll(openingSkeleton) ?? [])].some((skeleton) => {
        const area = skeleton.closest(`[${focusArea}]`)?.getAttribute(focusArea);
        return (area === undefined || area === "main") && visible(skeleton);
    });
}

function readMainConversation(
    surface: Element | null,
    resolveHost: ResolveHost,
    resolveDraft: ResolveDraft,
    cloudId?: ThreadId,
): RenderedConversation {
    const thread = cloudId
        ? (cloudConversationPage(surface, cloudId, resolveDraft)?.thread ?? null)
        : renderedLocalThread(surface, resolveHost);
    return { thread, ready: thread !== null && !mainConversationLoading(surface) };
}

export function cloudConversationPage(
    surface: Element | null,
    threadId: ThreadId,
    resolveDraft?: ResolveDraft,
): { page: Element; thread: CloudThread } | undefined {
    const markers = [...(surface?.querySelectorAll(`[${conversationId}]`) ?? [])].filter(
        (marker) =>
            !marker.closest(inactivePage) &&
            marker.closest(activePage) &&
            marker.closest(`[${focusArea}]`)?.getAttribute(focusArea) === "main",
    );
    const marker = markers.length === 1 ? markers[0] : undefined;
    const page = marker?.closest(activePage);
    const value = marker?.getAttribute(conversationId);
    if (!page || !value?.startsWith("chatgpt:")) return;
    const key = value.slice("chatgpt:".length);
    const thread = { cloud: true as const, threadId };
    if (key === threadId) return { page, thread };
    if (!isLocalCloudDraftId(key) || resolveDraft?.(key) !== threadId) return;
    return { page, thread: { ...thread, draftId: key } };
}

export function renderedCloudConversation(threadId: ThreadId, resolveDraft?: ResolveDraft) {
    const surface = activeMainSurface();
    if (mainConversationLoading(surface)) return;
    return cloudConversationPage(surface, threadId, resolveDraft);
}

export function renderedCloudPage(threadId: string, container?: HTMLElement) {
    if (!isThreadId(threadId)) return null;
    return (
        renderedCloudConversation(threadId, (draftId) => {
            const current = container && readPublishedConversation(container);
            return current && "cloud" in current && current.draftId === draftId
                ? current.threadId
                : undefined;
        })?.page ?? null
    );
}

function renderedLocalThread(surface: Element | null, resolveHost: ResolveHost): ThreadRef | null {
    const timelines = [...(surface?.querySelectorAll(timelineSelector) ?? [])].filter(
        (timeline) =>
            timeline.closest(activePage) &&
            timeline.closest(`[${focusArea}]`)?.getAttribute(focusArea) === "main" &&
            visible(timeline),
    );
    const marker =
        timelines.length === 1 ? timelines[0]?.querySelector(`[${conversationId}]`) : null;
    const threadId = marker?.getAttribute(conversationId);
    const hostId = marker && isThreadId(threadId) ? resolveHost(marker, threadId) : null;
    return hostId && isThreadId(threadId) ? { hostId, threadId } : null;
}

function sameThread(left: MainThread | null, right: MainThread | null) {
    if (!left || !right || left.threadId !== right.threadId) return false;
    if ("cloud" in left) return "cloud" in right;
    return "hostId" in right && left.hostId === right.hostId;
}

export function trackMainConversation(
    readAccount: () => string | undefined,
    readView: () => RenderedConversation,
    publish: (current: MainConversation | null) => void,
    scopeFor: (account: string) => Promise<string> = sha256Hex,
) {
    let owner: { account: string | undefined; scope?: string } | undefined;
    let previous: MainThread | null = null;
    let retired: MainThread | null = null;
    let stopped = false;

    function accountOwner(account: string | undefined) {
        if (owner && owner.account === account) return owner;
        retired = previous ?? retired;
        previous = null;
        const next: NonNullable<typeof owner> = { account };
        owner = next;
        publish(null);
        if (account)
            void scopeFor(account).then((scope) => {
                if (stopped || owner !== next) return;
                next.scope = scope;
                refresh();
            });
        return next;
    }

    function refresh() {
        if (stopped) return;
        const account = readAccount();
        const { thread, ready } = readView();
        const { scope } = accountOwner(account);
        if (!account) {
            retired = thread ?? retired;
            return;
        }
        if (!thread || sameThread(thread, retired)) {
            publish(null);
            return;
        }
        previous = thread;
        if (ready) retired = null;
        publish(ready && scope ? { ...thread, accountScope: scope } : null);
    }

    return {
        refresh,
        stop: () => {
            stopped = true;
        },
    };
}

function observeMainSurface(refresh: () => void) {
    let surface = activeMainSurface();
    const observer = new MutationObserver((records) => {
        const current = activeMainSurface();
        if (
            current === surface &&
            !records.some(({ target }) => current?.contains(target) || target.contains(current))
        )
            return;
        surface = current;
        refresh();
    });
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
            conversationId,
            focusArea,
            "data-app-shell-active-page",
            "hidden",
            "class",
            "style",
        ],
    });
    return () => observer.disconnect();
}

export function watchMainConversation(
    anchor: Element,
    router: ConversationRouter,
    resolveHost: ResolveHost,
    resolveDraft: ResolveDraft,
    readAccount: () => string | undefined,
    watchAccount: (refresh: () => void) => () => void,
) {
    const events = new AbortController();
    const tracker = trackMainConversation(
        readAccount,
        () =>
            readMainConversation(
                activeMainSurface(),
                resolveHost,
                resolveDraft,
                cloudThreadOnRoute(router.state?.location?.pathname),
            ),
        (current) => {
            if (!current) anchor.removeAttribute(mainConversationValue);
            else {
                const value = JSON.stringify(current);
                if (anchor.getAttribute(mainConversationValue) !== value)
                    anchor.setAttribute(mainConversationValue, value);
            }
        },
    );
    const stopRoute = router.subscribe?.(tracker.refresh);
    const stopAccount = watchAccount(tracker.refresh);
    const stopView = observeMainSurface(tracker.refresh);
    const stop = () => {
        events.abort();
        tracker.stop();
        stopRoute?.();
        stopAccount();
        stopView();
        anchor.removeAttribute(mainConversationValue);
    };
    anchor.addEventListener(stopMainWatch, stop, { signal: events.signal });
    window.addEventListener("pagehide", stop, { signal: events.signal });
    tracker.refresh();
    return true;
}
