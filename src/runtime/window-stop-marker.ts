/// <reference lib="dom" />

import type { WindowStopRead } from "./board/window-stop.js";

type StopState = {
    turn: string;
    client: string;
    status: string | undefined;
    stopped: boolean;
};

export function bindWindowStop(
    owner: string,
    source: AbortSignal,
    localStop: (id: string) => StopState | undefined,
) {
    if (source.aborted) return;
    const previous = window.__codexEnhancerLocalStop;
    if (previous?.owner === owner && previous.source === source) return;
    previous?.release();
    let click: { at: number; thread: string; turn: string; client: string } | undefined;
    function selectedThread(event: MouseEvent) {
        if (!event.isTrusted) return;
        const button = event
            .composedPath()
            .find((node): node is HTMLButtonElement => node instanceof HTMLButtonElement);
        const row = button
            ?.closest("[data-composer-trailing-controls]")
            ?.closest("[data-app-action-timeline-scroll]");
        const markers = row?.querySelectorAll("[data-above-composer-conversation-id]");
        return markers?.length === 1
            ? markers[0]?.getAttribute("data-above-composer-conversation-id")
            : null;
    }
    function observe(event: MouseEvent) {
        const thread = selectedThread(event);
        if (!thread) return;
        click = undefined;
        try {
            const current = localStop(thread);
            if (current?.status === "inProgress" && !current.stopped)
                click = {
                    at: event.timeStamp,
                    thread,
                    turn: current.turn,
                    client: current.client,
                };
        } catch {
            return;
        }
    }
    function read({ clickedAt, threadId, turnId, client }: WindowStopRead) {
        if (
            !click ||
            click.at !== clickedAt ||
            click.thread !== threadId ||
            click.turn !== turnId ||
            click.client !== client
        )
            return;
        const current = localStop(threadId);
        if (current?.client !== click.client || current.turn !== turnId) return;
        if (current.status === "inProgress") return "running";
        if (current.status !== "interrupted") return;
        return current.stopped ? "user-stop" : "interrupted";
    }
    function release() {
        click = undefined;
        window.removeEventListener("click", observe, true);
        source.removeEventListener("abort", release);
        window.removeEventListener("pagehide", release);
        if (window.__codexEnhancerLocalStop?.release === release)
            delete window.__codexEnhancerLocalStop;
    }
    window.__codexEnhancerLocalStop = {
        owner,
        source,
        release,
        read,
    };
    window.addEventListener("click", observe, { capture: true, passive: true });
    source.addEventListener("abort", release, { once: true });
    window.addEventListener("pagehide", release, { once: true });
}
