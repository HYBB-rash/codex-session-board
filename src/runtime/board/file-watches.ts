import { hostId, isUuid } from "../../extensions/desktop/identity.js";
import { runtimeIssue } from "../../i18n/wire/runtime.js";

export const fileWatchChannel = "codex-enhancer:file-watch";

export function createWindowWatches() {
    const byHost = new Map<string, Set<string>>();
    return (host: unknown, id: unknown, action: unknown) => {
        if (typeof host !== "string" || !hostId(host) || !isUuid(id))
            throw new Error(runtimeIssue.owner);
        const pending = byHost.get(host) ?? new Set<string>();
        if (action === "released") {
            pending.delete(id);
            if (!pending.size) byHost.delete(host);
            return [];
        }
        if (action !== "register") throw new Error(runtimeIssue.watch);
        pending.add(id);
        byHost.set(host, pending);
        return [...pending].filter((previous) => previous !== id);
    };
}
