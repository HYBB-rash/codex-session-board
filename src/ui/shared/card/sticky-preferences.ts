import type { SessionAccess } from "../../session";
import { tryBrowserStorage } from "../browser-storage.js";

export function stickyIdentity(card: SessionAccess) {
    return JSON.stringify([
        card.accountScope,
        card.source,
        card.cloudSource,
        card.hostId,
        card.threadId,
        card.id,
    ]);
}

export function stickyHash(key: string) {
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
    return hash;
}

export function loadStickyChoices<T extends number>(key: string, options: readonly T[]) {
    const choices = new Map<number, T>();
    const entries: unknown = tryBrowserStorage(() => JSON.parse(localStorage.getItem(key) || "[]"));
    if (Array.isArray(entries)) {
        for (const entry of entries.slice(-256)) {
            if (!Array.isArray(entry)) continue;
            const [id, choice] = entry;
            if (Number.isSafeInteger(id) && options.includes(choice)) choices.set(id, choice);
        }
    }
    return choices;
}

export function rememberChoice<T extends number>(choices: Map<number, T>, id: number, value: T) {
    choices.delete(id);
    choices.set(id, value);
    const oldest = choices.keys().next().value;
    if (choices.size > 256 && oldest !== undefined) choices.delete(oldest);
}

export function saveStickyChoices(key: string, choices: ReadonlyMap<number, number>) {
    tryBrowserStorage(() => localStorage.setItem(key, JSON.stringify([...choices])));
}
