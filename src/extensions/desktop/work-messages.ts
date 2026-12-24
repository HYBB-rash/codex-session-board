import { assistanceError } from "../../i18n/assistance.js";
import { whileActive } from "../../runtime/requests.js";
import { sha256Hex } from "../encoding.js";
import type { QueryClient } from "./cloud-client-catalog.js";
import { cloudGeneration, cloudPage } from "./cloud-composer.js";
import { watchClientCache } from "./cloud-passive.js";
import { accountKey, isUuid } from "./identity.js";
import { type DesktopModules, loadedExports } from "./native-modules.js";
import { recognizedEntry, sidebarBuild } from "./renderer.js";
import { signedIn } from "./verified-login.js";
import { readWorkMessages, type WorkAccess, type WorkSession, workReviews } from "./work-detail.js";

export type { WorkSession } from "./work-detail.js";

type Reader = { get(atom: unknown): unknown };
interface Binding {
    scope: Reader & {
        queryClient: QueryClient;
        query: { fetch(atom: unknown, id: string): Promise<unknown> };
        watch(check: (reader: Reader) => void): () => void;
    };
    abortController: AbortController;
}
interface Context {
    target: EventTarget;
    generation: string;
    current(): boolean;
    signal: AbortSignal;
}

function modules(loader: DesktopModules) {
    const checks: (() => boolean)[] = [];
    function cached(id: string, names: string[], ...markers: string[]) {
        const factory = loader.m[id];
        const exports = loadedExports(loader, id);
        if (
            !Object.hasOwn(loader.m, id) ||
            !factory ||
            !exports ||
            !markers.every((marker) => factory.toString().includes(marker))
        )
            throw assistanceError("workUnavailable");
        const selected = Object.fromEntries(names.map((name) => [name, exports[name]]));
        checks.push(
            () =>
                loader.m[id] === factory &&
                loadedExports(loader, id) === exports &&
                names.every(
                    (name) => Object.hasOwn(exports, name) && exports[name] === selected[name],
                ),
        );
        return selected;
    }
    const env = cached("iDH4", ["l"], "getManagerForHost");
    const identity = cached(
        "SPnB",
        ["P", "chatGptAuthenticatedUserId$", "chatGptAuthenticatedAccountId$"],
        "chatGptAuthenticatedUserId$",
        "chatGptAuthenticatedAccountId$",
    );
    const queries = cached(
        "pio6",
        ["chatGptConversationQueryById$"],
        "chatGptConversationQueryById$:()=>",
        '"chatgpt-conversation"',
        "mergeActiveBranch",
        "conversation_deleted",
    );
    return { env, identity, queries, intact: () => checks.every((check) => check()) };
}

function workModules(loader: DesktopModules) {
    const { env, identity, queries, intact } = modules(loader);
    const { l: getBinding } = env;
    const { chatGptConversationQueryById$: query } = queries;
    const {
        chatGptAuthenticatedUserId$: user,
        chatGptAuthenticatedAccountId$: workspace,
        P: auth,
    } = identity;
    if (typeof getBinding !== "function" || !query || !auth || !workspace || !user)
        throw assistanceError("workUnavailable");
    const binding: Binding = getBinding();
    function owner(reader: Reader) {
        const accountId = reader.get(workspace);
        const userId = reader.get(user);
        if (
            typeof userId !== "string" ||
            !userId ||
            typeof accountId !== "string" ||
            !accountId ||
            !signedIn(reader.get(auth), userId, accountId)
        )
            return;
        return { accountId, userId };
    }
    const current = () => intact() && getBinding() === binding;
    return { binding, owner, current, query };
}

export async function bindWorkMessages<T>(
    loader: DesktopModules,
    context: Context,
    read: (access: WorkAccess) => T | Promise<T>,
): Promise<T> {
    context.signal.throwIfAborted();
    const { binding, owner, current, query } = workModules(loader);
    const { scope } = binding;
    const account = owner(scope);
    if (!account) throw assistanceError("workUnavailable");
    const key = accountKey(account);
    const listener = watchClientCache(context.target, scope.queryClient, key);
    if (!listener) throw assistanceError("workUnavailable");
    const revoke = new AbortController();
    const signal = AbortSignal.any([context.signal, binding.abortController.signal, revoke.signal]);
    const valid = (reader: Reader) => {
        const next = owner(reader);
        return (
            next &&
            accountKey(next) === key &&
            current() &&
            context.current() &&
            listener.current() &&
            scope.queryClient.getQueryCache() === listener.cache
        );
    };
    const check = () => {
        signal.throwIfAborted();
        if (!valid(scope)) throw assistanceError("workUnavailable");
    };
    const stop = scope.watch((reader) => {
        try {
            if (valid(reader)) return;
        } catch {}
        revoke.abort(assistanceError("workUnavailable"));
    });
    try {
        const accountScope = await sha256Hex(key);
        check();
        const result = await whileActive(signal, async () =>
            read({
                listener,
                generation: context.generation,
                accountScope,
                accountId: account.accountId,
                current: check,
                fetch: (id) => scope.query.fetch(query, id),
            }),
        );
        check();
        return result;
    } finally {
        stop();
    }
}

async function fromWindow<T>(signal: AbortSignal, read: (access: WorkAccess) => T | Promise<T>) {
    signal.throwIfAborted();
    const entry = recognizedEntry();
    const src = entry?.src;
    const panels = () =>
        document.querySelectorAll<HTMLElement>(`[${cloudPage}][${cloudGeneration}]`);
    const panel = panels()[0];
    const generation = panel?.getAttribute(cloudGeneration);
    if (!entry || !src || !panel || !isUuid(generation) || !isUuid(panel.getAttribute(cloudPage)))
        throw assistanceError("workUnavailable");
    const current = () => {
        const shown = panels();
        return (
            shown.length === 1 &&
            shown[0] === panel &&
            !panel.hidden &&
            !document.hidden &&
            navigator.onLine &&
            panel.getAttribute(cloudGeneration) === generation &&
            recognizedEntry() === entry &&
            entry.src === src &&
            sidebarBuild() === "26.1215.41732"
        );
    };
    if (!current()) throw assistanceError("workUnavailable");
    const loader: DesktopModules = (await import(src)).__webpack_require__;
    return bindWorkMessages(loader, { target: window, generation, current, signal }, read);
}

export async function recentWorkMessages(session: WorkSession, signal: AbortSignal) {
    const active = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
    return whileActive(active, () =>
        fromWindow(active, (access) => readWorkMessages(access, session)),
    );
}

export async function cachedWorkReviews<T extends WorkSession>(
    sessions: T[],
    signal?: AbortSignal,
) {
    if (!sessions.some((session) => session.cloudSource === "work" && session.state === "review"))
        return sessions;
    try {
        const excerpts = await fromWindow(signal ?? new AbortController().signal, (access) =>
            workReviews(access, sessions),
        );
        return sessions.map((session) =>
            excerpts.has(session.id)
                ? { ...session, reviewExcerpt: excerpts.get(session.id) }
                : session,
        );
    } catch {
        return sessions;
    }
}
