import { shallowRef } from "vue";
import { type LiveText, readText } from "../../i18n/core";
import { displayDiagnostic } from "../../i18n/diagnostics";
import type { BoardSession, SessionAccess } from "../session";
import { matchesSession } from "../session-changes";

export function resultTarget(session: BoardSession) {
    const { id, accountScope, accessId, source, cloudSource, hostId, threadId, title } = session;
    return {
        id,
        ...(accountScope && { accountScope }),
        ...(accessId && { accessId }),
        ...(source && { source }),
        ...(cloudSource && { cloudSource }),
        ...(hostId && { hostId }),
        ...(threadId && { threadId }),
        title,
        ...(session.titleMissing && { titleMissing: true as const }),
        ...(session.hostLabel && { hostLabel: session.hostLabel }),
    };
}

export type ResultTarget = ReturnType<typeof resultTarget>;

export type ResultOutcome =
    | { kind: "archived" | "restored" }
    | { kind: "archive-rejected" | "restore-rejected" | "restore-partial"; message: LiveText };

export type RecentResult = ResultOutcome & {
    key: string;
    target: ResultTarget;
    time: number;
    unread: boolean;
    shownInBubble: boolean;
};

export interface ArchiveAttempt {
    target: ResultTarget;
    attemptId: string;
    body: object;
    loss?: { reason: LiveText };
}

export interface CloudArchiveAttempt {
    key: string;
    target: ResultTarget;
    threadId: string;
    archived: boolean;
    inline(): boolean;
}

function createAccountResults(scope: string) {
    const entries = shallowRef<RecentResult[]>([]);
    const bubble = shallowRef<string>();
    const archives = new Map<string, ArchiveAttempt>();
    const cloudArchives = new Map<string, CloudArchiveAttempt>();
    const restoring = new Map<string, ResultTarget>();

    function removeAttempts(live: (target: ResultTarget) => boolean) {
        for (const [id, { target }] of archives) if (!live(target)) archives.delete(id);
        for (const [id, { target }] of cloudArchives) if (!live(target)) cloudArchives.delete(id);
        for (const [id, target] of restoring) if (!live(target)) restoring.delete(id);
    }

    function retain(sessions: ReadonlyMap<string, SessionAccess>) {
        const live = (target: ResultTarget) => matchesSession(target, sessions.get(target.id));
        removeAttempts(live);
        const kept = entries.value.filter(({ target }) => live(target));
        if (kept.length === entries.value.length) return;
        if (!kept.some(({ key }) => key === bubble.value)) bubble.value = undefined;
        entries.value = kept;
    }

    function record(key: string, target: ResultTarget, outcome: ResultOutcome, show: boolean) {
        const result = {
            ...outcome,
            key,
            target,
            time: Date.now() / 1000,
            unread: true,
            shownInBubble: show,
        };
        entries.value = [result, ...entries.value.filter((entry) => entry.key !== key)].slice(
            0,
            20,
        );
        bubble.value = show ? key : undefined;
    }

    function markRead() {
        entries.value = entries.value.map((entry) =>
            entry.unread ? { ...entry, unread: false } : entry,
        );
    }

    return { scope, entries, bubble, archives, cloudArchives, restoring, record, retain, markRead };
}

export type AccountResults = ReturnType<typeof createAccountResults>;

export function createWindowResults() {
    const active = shallowRef<AccountResults>();
    function select(scope: string) {
        if (active.value?.scope !== scope) active.value = createAccountResults(scope);
        return active.value;
    }
    return { active, select };
}

export type WindowResults = ReturnType<typeof createWindowResults>;

export function resultReason(outcome: ResultOutcome) {
    return "message" in outcome ? displayDiagnostic(readText(outcome.message)) : "";
}
