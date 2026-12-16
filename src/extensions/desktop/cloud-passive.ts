import { object } from "../../object.js";
import type { CatalogMemory, QueryClient } from "./cloud-client-catalog.js";

import type { loadedBranchSignals } from "./cloud-loaded-activity.js";

type Branches = ReturnType<typeof loadedBranchSignals>;
const slot = Symbol.for("codex-enhancer:passive-client");
interface Listener {
    cache: ReturnType<QueryClient["getQueryCache"]>;
    memory: CatalogMemory;
    branches: Branches | undefined;
    current(): boolean;
    key: string;
    watch: string;
    queries(): unknown[];
    stop(): void;
}
interface Registry {
    owners: WeakMap<object, object>;
    current?: Listener;
}
function registry(target: EventTarget): Registry {
    const previous = Object.getOwnPropertyDescriptor(target, slot)?.value as Registry | undefined;
    if (previous) return previous;
    const state: Registry = { owners: new WeakMap() };
    Object.defineProperty(target, slot, { value: state, configurable: true });
    return state;
}
const names = new Set([
    "chatgpt-conversation",
    "chatgpt-projects",
    "chatgpt-project-conversations",
    "chatgpt-archived-conversations",
    "chatgpt-conversations",
    "chatgpt-pinned-conversations",
]);
function relevant(query: unknown) {
    const { queryKey } = object(query) ?? {};
    return Array.isArray(queryKey) && names.has(queryKey[0]);
}
function acceptsEvent(event: unknown) {
    const { type, query, action } = object(event) ?? {};
    if (!relevant(query)) return false;
    if (type === "removed" || type === "added") return true;
    return type === "updated" && object<"type">(action)?.type !== "observerResultsUpdated";
}
function schedule(target: EventTarget, watch: string) {
    let pending: ReturnType<typeof setTimeout> | undefined;
    let last = 0;
    return {
        notify() {
            if (pending) return;
            pending = setTimeout(
                () => {
                    pending = undefined;
                    last = Date.now();
                    target.dispatchEvent(new Event(watch));
                },
                Math.max(40, last + 1000 - Date.now()),
            );
        },
        cancel() {
            clearTimeout(pending);
        },
    };
}
export function watchClientCache(
    target: EventTarget,
    client: QueryClient | undefined,
    key: string,
    watch?: string,
    branches?: Branches,
) {
    const cache = client?.getQueryCache();
    if (!cache) return;
    if (!watch && !Object.hasOwn(target, slot)) return;
    const state = registry(target);
    const previous = state.current;
    if (previous?.cache === cache && previous.key === key && (!watch || previous.watch === watch))
        return previous;
    if (!watch) return;
    previous?.stop();
    const events = new AbortController();
    const epoch = {};
    const queue = schedule(target, watch);
    const detach =
        typeof cache.subscribe === "function"
            ? cache.subscribe((event: unknown) => {
                  if (acceptsEvent(event)) queue.notify();
              })
            : undefined;
    branches?.bound.onBlocker((id) =>
        target.dispatchEvent(new CustomEvent(`${watch}:blocker`, { detail: id })),
    );
    if (branches?.stopClicked)
        target.addEventListener("click", branches.stopClicked, {
            capture: true,
            signal: events.signal,
        });
    const stopBranches = branches?.watch(queue.notify);
    function owned(query: unknown) {
        if (!relevant(query)) return false;
        const data = object<"data">(object<"state">(query)?.state)?.data;
        if (!data || typeof data !== "object") return false;
        if (!state.owners.has(data)) state.owners.set(data, epoch);
        return state.owners.get(data) === epoch;
    }
    const listener: Listener = {
        cache,
        key,
        watch,
        memory: {},
        branches,
        current: () => state.current === listener,
        queries: () => cache.getAll().filter(owned),
        stop() {
            if (events.signal.aborted) return;
            events.abort();
            queue.cancel();
            stopBranches?.();
            branches?.bound.clear();
            if (typeof detach === "function") detach();
            if (state.current === listener) delete state.current;
        },
    };
    state.current = listener;
    for (const name of ["offline", "pagehide", `${watch}:stop`])
        target.addEventListener(name, listener.stop, { signal: events.signal });
    return listener;
}
