import { isCloudState } from "../../extensions/session-intent.js";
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

interface FailedEdit {
    title?: string;
    state: string;
    deferReason: string;
    message: string;
}

const failedEdits = new Map<string, FailedEdit>();

export function retainCloudPlacement(card: BoardSession, state: unknown, deferReason?: string) {
    if (!card.cloudManaged || !card.accountScope || !isCloudState(state)) return;
    const key = `pending:${draftKey(card)}`;
    const receipt = JSON.stringify({
        token: crypto.randomUUID(),
        version: card.version,
        inputVersion: card.inputVersion,
        state,
        deferReason,
    });
    tryBrowserStorage(() => sessionStorage.setItem(key, receipt));
    return () =>
        tryBrowserStorage(() => {
            if (sessionStorage.getItem(key) === receipt) sessionStorage.removeItem(key);
        });
}

function pendingCloudPlacement(card: BoardSession): FailedEdit | undefined {
    if (!card.cloudManaged || !card.accountScope) return;
    return tryBrowserStorage(() => {
        const raw = sessionStorage.getItem(`pending:${draftKey(card)}`);
        if (!raw) return;
        const pending = object<"version" | "inputVersion" | "state" | "deferReason">(
            JSON.parse(raw),
        );
        if (
            pending?.version !== card.version ||
            pending.inputVersion !== card.inputVersion ||
            !isCloudState(pending.state)
        )
            return;
        return {
            state: pending.state,
            deferReason: typeof pending.deferReason === "string" ? pending.deferReason : "",
            message: "上次保存未确认，请核对管理状态后保存或取消。",
        };
    });
}

export function failedEdit(card: BoardSession, update?: FailedEdit | null) {
    const key = draftKey(card);
    if (update === null) {
        failedEdits.delete(key);
        if (card.cloudManaged) tryBrowserStorage(() => sessionStorage.removeItem(`pending:${key}`));
    } else if (update) failedEdits.set(key, update);
    return failedEdits.get(key) ?? pendingCloudPlacement(card);
}

const reasonDrafts = new Map<string, { version: number; inputVersion: number; text: string }>();

export function reasonDraft(card: BoardSession, text?: string | null) {
    const key = draftKey(card);
    const { version, inputVersion } = card;
    if (text === null) reasonDrafts.delete(key);
    else if (text !== undefined) reasonDrafts.set(key, { version, inputVersion, text });
    const draft = reasonDrafts.get(key);
    return draft?.version === version && draft.inputVersion === inputVersion
        ? draft.text
        : undefined;
}

const titles = new Map<string, { original: string; text: string }>();

export function titleDraft(card: BoardSession, text?: string | null) {
    const key = draftKey(card);
    if (text === null) titles.delete(key);
    else if (text !== undefined) titles.set(key, { original: card.title, text });
    const draft = titles.get(key);
    return draft?.original === card.title ? draft.text : undefined;
}
