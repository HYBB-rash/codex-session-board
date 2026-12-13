import {
    preserveBoardOnArchive,
    stopWorkspaceWatch,
    workspaceNavigation,
    workspaceNavigationEvent,
    workspaceWatch,
} from "../extensions/desktop/conversation-route.js";
import type {
    LocalConversationTarget,
    Navigation,
    NavigationChange,
    NavigationEnd,
    NavigationEvent,
} from "../navigation/contract.js";

export function bindWorkspaceNavigation(
    panel: HTMLElement,
    protect: boolean,
    open?: (target: LocalConversationTarget, owner: string) => Promise<unknown>,
) {
    let id = crypto.randomUUID();
    let suspended = false;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const unavailable: NavigationChange = { page: { kind: "unavailable" }, reason: "initial" };
    let update = unavailable;
    let end: NavigationEnd | undefined;
    const listeners = new Set<(event: NavigationEvent) => void>();
    panel.setAttribute(workspaceWatch, id);
    panel.addEventListener(
        workspaceNavigationEvent,
        () => {
            if (suspended) return;
            const value = panel.getAttribute(workspaceNavigation);
            if (!value) return;
            update = JSON.parse(value) as NavigationChange;
            for (const listener of [...listeners]) {
                if (end) return;
                if (listeners.has(listener)) listener(update);
            }
        },
        { signal },
    );
    const visitEnd = (visit: string) => end ?? (suspended || id !== visit ? "closed" : undefined);
    const navigation: Navigation = {
        current: () => update.page,
        async open(target) {
            if (end) return end;
            if (!open || suspended) return "unavailable";
            const visit = id;
            try {
                await open(target, visit);
                return visitEnd(visit) ?? "opened";
            } catch (error) {
                const reason = visitEnd(visit);
                if (reason) return reason;
                throw error;
            }
        },
        subscribe(listener) {
            if (end) {
                listener({ end });
                return () => {};
            }
            listeners.add(listener);
            try {
                listener({ page: update.page, reason: "initial" });
            } catch (error) {
                listeners.delete(listener);
                throw error;
            }
            return () => listeners.delete(listener);
        },
        status(target) {
            const { page } = update;
            if (end === "target-changed") return "target-changed";
            if (page.kind === "unavailable") return "unavailable";
            if (page.kind !== "conversation") return "target-changed";
            const current = page.conversation;
            const sameHost =
                "hostId" in current
                    ? "hostId" in target && current.hostId === target.hostId
                    : "cloud" in target;
            return sameHost && current.threadId === target.threadId ? "current" : "target-changed";
        },
        protectArchive(target) {
            return (!end && protect && preserveBoardOnArchive(id, target)) || (() => {});
        },
    };
    function suspend() {
        if (suspended) return;
        suspended = true;
        update = unavailable;
        panel.removeAttribute(workspaceWatch);
        panel.removeAttribute(workspaceNavigation);
        panel.dispatchEvent(new Event(stopWorkspaceWatch));
    }
    return {
        get id() {
            return id;
        },
        suspend,
        resume() {
            if (!suspended || end) return;
            suspended = false;
            id = crypto.randomUUID();
            panel.removeAttribute(workspaceNavigation);
            panel.setAttribute(workspaceWatch, id);
        },
        signal,
        navigation,
        end: () => end,
        stop(reason: NavigationEnd) {
            if (end) return;
            end = reason;
            update = unavailable;
            lifetime.abort(reason);
            suspend();
            const pending = [...listeners];
            listeners.clear();
            for (const listener of pending) {
                try {
                    listener({ end });
                } catch (error) {
                    window.reportError(error);
                }
            }
        },
    };
}
