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
) {
    function read(id: string, property: string, key: string | object) {
        const loaded = modules?.[id];
        if (loaded?.id !== id || !Object.hasOwn(loaded.exports, property)) return;
        const atom = loaded.exports[property];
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
        const side = read("Ioto", "S", threadId) as { error?: unknown } | null | undefined;
        return {
            ...(typeof unread === "boolean" && { hasUnreadTurn: unread }),
            ...(side === null || typeof side?.error === "boolean"
                ? { hasSideChatError: side?.error === true }
                : {}),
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
