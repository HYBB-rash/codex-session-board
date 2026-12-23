type Module = { id: string; exports: Record<string, unknown> };
export type WindowModules = Readonly<Record<string, Module | undefined>>;
type Store = { get(atom: unknown, key: string | object): unknown };

export function withNativeIndicators(
    modules: WindowModules | undefined,
    scope: Store,
    hosts: string[],
    hostId: string,
    method: string,
    result: unknown,
    observe?: ErrorWatch["watch"],
    ids: Readonly<Record<string, string>> = {},
) {
    function selector(key: string, property: string) {
        const id = ids[key] ?? key;
        const loaded = modules && Object.hasOwn(modules, id) ? modules[id] : undefined;
        if (loaded?.id !== id || !Object.hasOwn(loaded.exports, property)) return;
        return loaded.exports[property];
    }
    function read(id: string, property: string, key: string | object) {
        const atom = selector(id, property);
        return atom == null ? undefined : scope.get(atom, key);
    }

    function summary(hostId: string, threadId: string) {
        const key = { hostId, threadId };
        const current = read("Biv6", "hO", key) as { summary?: unknown } | undefined;
        return (current?.summary ?? read("Biv6", "af", key)) as
            | {
                  conversationId?: unknown;
                  hostId?: unknown;
                  hasUnreadTurn?: unknown;
              }
            | undefined;
    }

    function sideError(threadId: string) {
        const side = read("Ioto", "S", threadId) as { error?: unknown } | null | undefined;
        if (side?.error === true) observe?.(threadId);
        if (side === null) return false;
        return side?.error;
    }

    function indicators(threadId: string) {
        const main = summary(hostId, threadId);
        if (main?.hostId !== hostId || main.conversationId !== threadId) return;
        const root = main.hasUnreadTurn;
        const owner = read("Biv6", "s", threadId);
        const conflict = hosts.some((host) => host !== hostId && summary(host, threadId) != null);
        if (conflict || (owner != null && owner !== hostId)) return;
        const aggregate =
            typeof root === "boolean"
                ? (read("Ioto", "I", { conversationId: threadId, fallbackRootUnread: root }) as
                      | { hasUnread?: unknown }
                      | undefined)
                : undefined;
        const unread = aggregate?.hasUnread ?? root;
        const error = sideError(threadId);
        return {
            ...(typeof unread === "boolean" && { hasUnreadTurn: unread }),
            ...(typeof error === "boolean" && { hasSideChatError: error }),
        };
    }

    function withIndicators(row: unknown) {
        if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string")
            return row;
        const { nativeIndicators: _ignored, ...thread } = row as typeof row & {
            nativeIndicators?: unknown;
        };
        try {
            const flags = indicators(row.id);
            return flags ? { ...thread, nativeIndicators: flags } : thread;
        } catch {
            return thread;
        }
    }

    if (!result || typeof result !== "object") return result;
    if (method === "thread/read" && "thread" in result)
        return { ...result, thread: withIndicators(result.thread) };
    if (method === "thread/list" && "data" in result && Array.isArray(result.data))
        return { ...result, data: result.data.map(withIndicators) };
    return result;
}

type WatchScope = Store & { watch?(observer: (reader: Store) => void): () => void };
interface ErrorWatch {
    owner: string;
    source: AbortSignal;
    watch(thread: string): void;
    release(): void;
}
declare global {
    interface Window {
        __codexEnhancerSideErrors?: ErrorWatch;
    }
}

export function bindIndicatorChanges(
    owner: string,
    source: AbortSignal,
    scope: WatchScope,
    modules: WindowModules | undefined,
    sideId = "Ioto",
) {
    const old = window.__codexEnhancerSideErrors;
    if (old?.owner === owner && old.source === source) return;
    old?.release();
    if (source.aborted || !scope.watch) return;
    const active = new Map<string, () => void>();
    function watch(thread: string) {
        if (
            source.aborted ||
            window.__codexEnhancerSideErrors?.watch !== watch ||
            active.has(thread) ||
            !scope.watch ||
            typeof thread !== "string"
        )
            return;
        try {
            const loaded = modules && Object.hasOwn(modules, sideId) ? modules[sideId] : undefined;
            if (loaded?.id !== sideId || !Object.hasOwn(loaded.exports, "S")) return;
            const { S: selector } = loaded.exports;
            if (selector == null) return;
            const unsubscribe = scope.watch((reader) => {
                try {
                    const flags = reader.get(selector, thread) as
                        | { error?: unknown }
                        | null
                        | undefined;
                    if (flags !== null && flags?.error !== false) return;
                } catch {
                    queueMicrotask(() => discard(thread, unsubscribe));
                    return;
                }
                queueMicrotask(() => invalidate(thread, unsubscribe));
            });
            if (typeof unsubscribe === "function") active.set(thread, unsubscribe);
        } catch {
            return;
        }
    }
    function discard(thread: string, unsubscribe: () => void) {
        if (active.get(thread) !== unsubscribe) return false;
        active.delete(thread);
        try {
            unsubscribe();
        } catch {
            return false;
        }
        return true;
    }
    function invalidate(thread: string, unsubscribe: () => void) {
        if (!discard(thread, unsubscribe)) return;
        if (!source.aborted && window.__codexEnhancerSideErrors?.release === release)
            window.dispatchEvent(
                new CustomEvent("codex-enhancer:side-indicator", { detail: thread }),
            );
    }
    function release() {
        source.removeEventListener("abort", release);
        window.removeEventListener("pagehide", release);
        for (const [thread, unsubscribe] of active) discard(thread, unsubscribe);
        if (window.__codexEnhancerSideErrors?.release === release)
            delete window.__codexEnhancerSideErrors;
    }
    window.__codexEnhancerSideErrors = { owner, source, watch, release };
    source.addEventListener("abort", release, { once: true });
    window.addEventListener("pagehide", release, { once: true });
}
