import type { BoardSession } from "../session";
import { tryBrowserStorage } from "../shared/browser-storage";

const transientNotes = new Map<string, string>();

function draftKey(card: BoardSession) {
    const key = [card.hostId || "local", card.threadId || card.id];
    return `card-note:${JSON.stringify(card.accountScope ? [card.accountScope, ...key] : key)}`;
}

function legacyDraftKey({ accountScope, remote, id }: BoardSession) {
    return !accountScope && (!remote || id.startsWith("remote:")) ? `failed-note:${id}` : undefined;
}

export function writeDraft(card: BoardSession, value: string | null) {
    const key = draftKey(card);
    if (value === null) transientNotes.delete(key);
    else transientNotes.set(key, value);
    const stored = tryBrowserStorage(() => {
        if (value === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, value);
        const legacyKey = legacyDraftKey(card);
        if (legacyKey) sessionStorage.removeItem(legacyKey);
        return true;
    });
    return stored ?? false;
}

export function readDraft(card: BoardSession) {
    const key = draftKey(card);
    const stored = () => {
        const value = sessionStorage.getItem(key);
        if (value !== null) return value;
        const legacyKey = legacyDraftKey(card);
        const legacy = legacyKey ? sessionStorage.getItem(legacyKey) : null;
        if (legacy !== null) writeDraft(card, legacy);
        return legacy;
    };
    return transientNotes.get(key) ?? tryBrowserStorage(stored) ?? null;
}

interface FailedEdit {
    title?: string;
    state: string;
    deferReason: string;
    message: string;
}

const failedEdits = new Map<string, FailedEdit>();

export function failedEdit(card: BoardSession, update?: FailedEdit | null) {
    const key = draftKey(card);
    if (update === null) failedEdits.delete(key);
    else if (update) failedEdits.set(key, update);
    return failedEdits.get(key);
}
