import { shallowReactive } from "vue";
import type { VoiceIssue } from "../../i18n/edit-voice.js";
import { object } from "../../object.js";
import type { BoardSession } from "../session";
import { tryBrowserStorage } from "../shared/browser-storage";

const transientNotes = new Map<string, string>();

function draftKey(card: BoardSession) {
    if (card.cloudManaged)
        return `cloud-note:${JSON.stringify([card.accountScope, card.cloudSource, card.id])}`;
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

export function retainCloudReason(card: BoardSession, text: string) {
    if (!card.cloudManaged || !card.accountScope || card.state !== "deferred") return;
    const key = `pending-reason:${draftKey(card)}`;
    const receipt = tryBrowserStorage(() => {
        const value = JSON.stringify({
            token: crypto.randomUUID(),
            version: card.version,
            inputVersion: card.inputVersion,
            text,
        });
        sessionStorage.setItem(key, value);
        return value;
    });
    if (!receipt) return;
    return () =>
        tryBrowserStorage(() => {
            if (sessionStorage.getItem(key) === receipt) sessionStorage.removeItem(key);
        });
}

function pendingCloudReason(card: BoardSession, discard: boolean) {
    if (!card.cloudManaged || !card.accountScope || card.state !== "deferred") return;
    const key = `pending-reason:${draftKey(card)}`;
    return tryBrowserStorage(() => {
        const raw = sessionStorage.getItem(key);
        if (!raw) return;
        const pending = object<"version" | "inputVersion" | "text">(JSON.parse(raw));
        if (
            pending?.version !== card.version ||
            pending.inputVersion !== card.inputVersion ||
            typeof pending.text !== "string"
        )
            return;
        if (!discard) return pending.text;
        sessionStorage.removeItem(key);
        return undefined;
    });
}

interface ReasonDraft {
    version: number;
    inputVersion: number;
    text: string;
    notice: VoiceIssue | undefined;
}

const reasonDrafts = shallowReactive(new Map<string, ReasonDraft>());

function currentDraft(card: BoardSession) {
    const draft = reasonDrafts.get(draftKey(card));
    return draft?.version === card.version && draft.inputVersion === card.inputVersion
        ? draft
        : undefined;
}

export function reasonDraftNotice(card: BoardSession) {
    return currentDraft(card)?.notice;
}

export function reasonDraft(card: BoardSession, text?: string | null, notice?: VoiceIssue) {
    const key = draftKey(card);
    const { version, inputVersion } = card;
    if (text === null) {
        reasonDrafts.delete(key);
        return pendingCloudReason(card, true);
    }
    if (text !== undefined) reasonDrafts.set(key, { version, inputVersion, text, notice });
    return currentDraft(card)?.text ?? pendingCloudReason(card, false);
}

const titles = new Map<string, { original: string; text: string }>();

export function titleDraft(card: BoardSession, text?: string | null) {
    const key = draftKey(card);
    if (text === null) titles.delete(key);
    else if (text !== undefined) titles.set(key, { original: card.title, text });
    const draft = titles.get(key);
    return draft?.original === card.title ? draft.text : undefined;
}
