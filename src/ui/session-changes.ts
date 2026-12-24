import { shallowRef, triggerRef } from "vue";
import { localizedError } from "../i18n/diagnostics.js";
import { feedbackText } from "../i18n/feedback.js";
import { createArchiveAttempts } from "./archive/attempts.js";
import type { BoardSnapshot } from "./controller";
import type { ProjectProjection } from "./projects/optimistic";
import { type BoardSession, type SessionAccess, withSessionTitle } from "./session";

export function matchesSession(left: SessionAccess, right?: SessionAccess) {
    return (
        right?.id === left.id &&
        right.accountScope === left.accountScope &&
        right.accessId === left.accessId &&
        right.cloudSource === left.cloudSource &&
        right.source === left.source &&
        (right.hostId || "local") === (left.hostId || "local") &&
        (right.threadId || right.id) === (left.threadId || left.id)
    );
}

export function matchesSessionEdit(left: BoardSession, right: BoardSession) {
    return matchesSession(left, right) && left.sectionVersion === right.sectionVersion;
}

export function matchesSessionMove(card: BoardSession, latest?: BoardSession) {
    return (
        latest !== undefined &&
        matchesSessionEdit(card, latest) &&
        card.version === latest.version &&
        card.inputVersion === latest.inputVersion &&
        card.state === latest.state &&
        card.automaticState === latest.automaticState &&
        card.canDefer === latest.canDefer &&
        card.cloudManaged === latest.cloudManaged &&
        latest.readOnly === false &&
        !latest.archived &&
        latest.lifecycleManaged === true
    );
}

type SessionPatch = Partial<
    Pick<
        BoardSession,
        | "state"
        | "note"
        | "deferReason"
        | "title"
        | "projectId"
        | "archived"
        | "archivedAt"
        | "archiveRestorePending"
    >
> &
    Pick<BoardSession, "projectIssue" | "projectAssignmentRevision">;

interface Entry {
    scope: BoardSnapshot["accountScope"];
    card: BoardSession;
    patch: SessionPatch | null;
}

function canProjectEdit(card: BoardSession, active: BoardSession | undefined, patch: SessionPatch) {
    if (!active || active.archived || active.version > card.version) return false;
    if ("deferReason" in patch && !("state" in patch))
        return active.state === "deferred" && matchesSessionMove(card, active);
    return !("state" in patch) || card.cloudManaged || matchesSessionMove(card, active);
}

function applyPatch(row: BoardSession, patch: SessionPatch) {
    const updated = { ...row, ...patch };
    return patch.title === undefined ? updated : withSessionTitle(updated, patch.title);
}

function projectSession(snapshot: BoardSnapshot, card: BoardSession, patch: SessionPatch) {
    const matches = (row: BoardSession) => matchesSessionEdit(card, row);
    const active = snapshot.sessions.find(matches);
    const history = snapshot.archivedSessions?.find(matches);
    const current = active ?? history;
    if (!current) return snapshot;
    if (
        "projectAssignmentRevision" in patch &&
        current.projectAssignmentRevision !== card.projectAssignmentRevision
    )
        return snapshot;
    if (patch.archived === undefined) {
        if (!canProjectEdit(card, active, patch)) return snapshot;
        return {
            ...snapshot,
            sessions: snapshot.sessions.map((row) => (matches(row) ? applyPatch(row, patch) : row)),
        };
    }
    if (patch.archived ? history : active && !active.archived && !active.archiveRestorePending)
        return snapshot;
    const display = applyPatch(current, patch);
    return {
        ...snapshot,
        sessions: [
            ...snapshot.sessions.filter((row) => !matches(row)),
            ...(!display.archived ? [display] : []),
        ],
        archivedSessions: [
            ...(snapshot.archivedSessions ?? []).filter((row) => !matches(row)),
            ...(display.archived ? [display] : []),
        ],
    };
}

function projectEntry(data: BoardSnapshot, entry: Entry, surface: "board" | "sidebar") {
    if (!entry.patch || (surface === "sidebar" && entry.patch.archived !== undefined)) return data;
    return projectSession(data, entry.card, entry.patch);
}

export function createSessionChanges(
    native: (snapshot: BoardSnapshot) => BoardSnapshot = (data) => data,
) {
    const archives = createArchiveAttempts();
    const entries = shallowRef<readonly Entry[]>([]);
    const nativeRevision = shallowRef(0);
    const projects = shallowRef<{
        scope: BoardSnapshot["accountScope"];
        apply: ProjectProjection;
    }>();

    function begin(entry: Entry) {
        entries.value = [...entries.value, entry];
        return () => {
            if (entries.value.includes(entry))
                entries.value = entries.value.filter((candidate) => candidate !== entry);
        };
    }

    function busy(scope: BoardSnapshot["accountScope"], card: BoardSession) {
        return entries.value.some(
            (entry) => entry.scope === scope && matchesSession(card, entry.card),
        );
    }

    return {
        archives,
        entries,
        projects,
        nativeRevision,
        nativeChanged() {
            nativeRevision.value++;
        },
        dropOtherAccounts(scope: BoardSnapshot["accountScope"]) {
            archives.retainAccount(scope);
            entries.value = entries.value.filter((entry) => entry.scope === scope);
            if (projects.value?.scope !== scope) projects.value = undefined;
        },
        showProjects(scope: BoardSnapshot["accountScope"], apply?: ProjectProjection) {
            projects.value = apply ? { scope, apply } : undefined;
        },
        busy,
        patch(scope: BoardSnapshot["accountScope"], card: BoardSession, patch: SessionPatch) {
            if (busy(scope, card)) throw localizedError(() => feedbackText("busy"));
            const entry: Entry = { scope, card, patch };
            return Object.assign(begin(entry), {
                rollback() {
                    entry.patch = null;
                    triggerRef(entries);
                },
            });
        },
        project(snapshot: BoardSnapshot, surface: "board" | "sidebar" = "board"): BoardSnapshot {
            let result = nativeRevision.value ? native(snapshot) : snapshot;
            for (const entry of entries.value) {
                if (entry.scope !== snapshot.accountScope) continue;
                result = projectEntry(result, entry, surface);
            }
            const catalog = projects.value;
            return catalog && catalog.scope === snapshot.accountScope
                ? catalog.apply(result)
                : result;
        },
    };
}

export type SessionChanges = ReturnType<typeof createSessionChanges>;
