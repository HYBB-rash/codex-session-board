import type { NavigationEvent, NavigationObservation, NavigationPage } from "../contract.js";

type Conversation = Extract<NavigationPage, { kind: "conversation" }>["conversation"];

function sameConversation(left: Conversation, right: Conversation): boolean {
    if (left.threadId !== right.threadId) return false;
    if ("cloud" in left) return "cloud" in right;
    return !("cloud" in right) && left.hostId === right.hostId;
}

export function followConversation(
    navigation: NavigationObservation,
    acquire: (conversation: Conversation) => () => void,
): () => void {
    let held: { conversation: Conversation; release: () => void } | undefined;
    let unsubscribe: (() => void) | undefined;
    let stopped = false;
    let processing = false;
    const pending: NavigationPage[] = [];

    function releaseCurrent(): void {
        const previous = held;
        held = undefined;
        previous?.release();
    }

    function stop(): void {
        if (stopped) return;
        stopped = true;
        const detach = unsubscribe;
        unsubscribe = undefined;
        try {
            detach?.();
        } finally {
            releaseCurrent();
        }
    }

    function applyPage(page: NavigationPage): void {
        if (
            page.kind === "conversation" &&
            held &&
            sameConversation(held.conversation, page.conversation)
        )
            return;
        releaseCurrent();
        if (stopped || page.kind !== "conversation") return;
        const release = acquire(page.conversation);
        if (stopped) {
            release();
            return;
        }
        held = { conversation: page.conversation, release };
    }

    function onEvent(event: NavigationEvent): void {
        if (stopped) return;
        if ("end" in event || event.reason === "native-navigation") {
            stop();
            return;
        }
        pending.push(event.page);
        if (processing) return;
        processing = true;
        try {
            for (const page of pending) {
                if (stopped) break;
                applyPage(page);
            }
        } finally {
            pending.length = 0;
            processing = false;
        }
    }

    const detach = navigation.subscribe(onEvent);
    if (stopped) detach();
    else unsubscribe = detach;
    return stop;
}
