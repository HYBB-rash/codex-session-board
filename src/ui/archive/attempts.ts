import { shallowReactive } from "vue";
import { sameCardRevision } from "../../extensions/placement.js";
import { sameJsonValue } from "../../object.js";
import { type BoardSession, sessionRevision } from "../session.js";
import type { AccountResults } from "./recent-results.js";

type PendingArchive = {
    session: BoardSession;
    archived: boolean;
    attemptId: string | undefined;
    owner: AccountResults | undefined;
    submitting: boolean;
    finish(): void;
};

export function createArchiveAttempts() {
    const pending = shallowReactive(new Map<string, PendingArchive>());
    const uncertain = new Map<string, { attemptId: string; message: string }>();
    function settle(key: string) {
        const entry = pending.get(key);
        pending.delete(key);
        uncertain.delete(key);
        entry?.finish();
    }
    function retainAccount(scope?: string) {
        for (const [key, entry] of pending) if (scope !== entry.session.accountScope) settle(key);
    }
    return { pending, uncertain, settle, retainAccount, readingReceipts: false };
}

export type { PendingArchive };

export function attemptKey(card: BoardSession) {
    return JSON.stringify([
        card.accountScope,
        card.source,
        card.cloudSource,
        card.hostId,
        card.id,
        card.threadId,
        card.accessId,
    ]);
}

export function sameArchiveRevision(card: BoardSession, current: BoardSession) {
    return (
        sameCardRevision(card, current) &&
        card.updatedAt === current.updatedAt &&
        card.archiveTurnId === current.archiveTurnId &&
        card.archiveInputKey === current.archiveInputKey &&
        sameJsonValue(card.cloudArchiveTurn, current.cloudArchiveTurn)
    );
}

export function archiveBody(session: BoardSession, attemptId: string) {
    const { id, ...revision } = sessionRevision(session);
    const { updatedAt, archiveTurnId, archiveInputKey, cloudArchiveTurn } = session;
    return {
        id,
        attemptId,
        ...revision,
        updatedAt,
        ...(archiveTurnId !== undefined && { turnId: archiveTurnId }),
        ...(archiveInputKey !== undefined && { inputKey: archiveInputKey }),
        ...(cloudArchiveTurn && { cloudArchiveTurn }),
    };
}
