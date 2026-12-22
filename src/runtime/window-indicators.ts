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
) {
    function selector(id: string, property: string) {
        const loaded = modules?.[id];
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
        if (side?.error === true) observe?.(selector("Ioto", "S"), threadId);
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
    watch(selector: unknown, thread: string): void;
    release(): void;
}
declare global {
    interface Window {
        __codexEnhancerSideErrors?: ErrorWatch;
    }
}

export function bindIndicatorChanges(owner: string, source: AbortSignal, scope: WatchScope) {
    const old = window.__codexEnhancerSideErrors;
    if (old?.owner === owner && old.source === source) return;
    old?.release();
    if (source.aborted || !scope.watch) return;
    const active = new Map<string, () => void>();
    function watch(selector: unknown, thread: string) {
        if (source.aborted || active.has(thread) || !selector || !scope.watch) return;
        const unsubscribe = scope.watch((reader) => {
            const flags = reader.get(selector, thread) as { error?: unknown } | null | undefined;
            if (flags !== null && flags?.error !== false) return;
            queueMicrotask(() => invalidate(thread, unsubscribe));
        });
        active.set(thread, unsubscribe);
    }
    function invalidate(thread: string, unsubscribe: () => void) {
        if (active.get(thread) !== unsubscribe) return;
        active.delete(thread);
        unsubscribe();
        if (!source.aborted && window.__codexEnhancerSideErrors?.release === release)
            window.dispatchEvent(
                new CustomEvent("codex-enhancer:side-indicator", { detail: thread }),
            );
    }
    function release() {
        source.removeEventListener("abort", release);
        window.removeEventListener("pagehide", release);
        for (const unsubscribe of active.values()) unsubscribe();
        active.clear();
        if (window.__codexEnhancerSideErrors?.release === release)
            delete window.__codexEnhancerSideErrors;
    }
    window.__codexEnhancerSideErrors = { owner, source, watch, release };
    source.addEventListener("abort", release, { once: true });
    window.addEventListener("pagehide", release, { once: true });
}
