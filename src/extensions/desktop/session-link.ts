import { type HostId, isSshHost, isThreadId, localHostId, type ThreadId } from "./identity.js";

export type SessionLink = { url: string } | { unavailable: "disconnected" | "unconfirmed" };

export function sessionLinkUrl(hostId: HostId, threadId: string): string | undefined {
    if (!isThreadId(threadId) || (hostId !== localHostId && !isSshHost(hostId))) return;
    const url = new URL(`codex://threads/${threadId}`);
    if (hostId !== localHostId) url.searchParams.set("hostId", hostId);
    return url.href;
}

export function cloudSessionLinkUrl(threadId: ThreadId): string {
    return `https://chatgpt.com/c/${encodeURIComponent(threadId)}`;
}
