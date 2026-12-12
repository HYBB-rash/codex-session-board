import { hostId, isUuid } from "../../extensions/desktop/identity.js";

export const fileWatchChannel = "codex-enhancer:file-watch";

export function createWindowWatches() {
    const byHost = new Map<string, Set<string>>();
    return (host: unknown, id: unknown, action: unknown) => {
        if (typeof host !== "string" || !hostId(host) || !isUuid(id))
            throw new Error("文件监听归属无效");
        const pending = byHost.get(host) ?? new Set<string>();
        if (action === "released") {
            pending.delete(id);
            if (!pending.size) byHost.delete(host);
            return [];
        }
        if (action !== "register") throw new Error("文件监听请求无效");
        pending.add(id);
        byHost.set(host, pending);
        return [...pending].filter((previous) => previous !== id);
    };
}
