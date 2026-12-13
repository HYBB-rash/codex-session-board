import { shallowRef } from "vue";
import type { BoardPriorityEdit, PriorityFields } from "../extensions/priority-types.js";
import type { BoardSnapshot } from "./controller";
import type { ProjectProjection } from "./projects/optimistic";
import type { BoardSession, SessionAccess } from "./session";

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

type SessionPatch = Partial<
    Pick<
        BoardSession,
        | "state"
        | "note"
        | "deferReason"
        | "title"
        | "projectId"
        | "cloudProject"
        | "archived"
        | "archivedAt"
        | "archiveRestorePending"
    >
> &
    Pick<BoardSession, "projectIssue" | "projectAssignmentRevision">;

type Entry = { scope: BoardSnapshot["accountScope"] } & (
    | { card: BoardSession; patch: SessionPatch }
    | { priority: BoardPriorityEdit }
);

export function matchesPriority(card: PriorityFields, edit: BoardPriorityEdit) {
    const revision = card.priorityRevision;
    return revision?.editScope === edit.editScope && revision.recordKey === edit.recordKey;
}

export function priorityConfirmed(snapshot: BoardSnapshot, edit: BoardPriorityEdit, scope: string) {
    if (snapshot.accountScope !== scope) return false;
    return [...snapshot.sessions, ...(snapshot.todos ?? [])].some(
        (card) =>
            matchesPriority(card, edit) &&
            (card.priorityRevision?.version ?? 0) > edit.version &&
            (card.priority ?? null) === edit.value,
    );
}

export function projectPriority(
    snapshot: BoardSnapshot,
    edit: BoardPriorityEdit,
    confirmed = false,
) {
    const apply = <Card extends PriorityFields>(card: Card): Card => {
        const revision = card.priorityRevision;
        if (!revision || !matchesPriority(card, edit) || revision.version > edit.version)
            return card;
        return {
            ...card,
            priority: edit.value ?? undefined,
            priorityRevision: confirmed ? { ...revision, version: revision.version + 1 } : revision,
        };
    };
    return {
        ...snapshot,
        sessions: snapshot.sessions.map(apply),
        ...(snapshot.todos && { todos: snapshot.todos.map(apply) }),
    };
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
        if (!active || active.archived || active.version > card.version) return snapshot;
        return {
            ...snapshot,
            sessions: snapshot.sessions.map((row) => (matches(row) ? { ...row, ...patch } : row)),
        };
    }
    if (patch.archived ? history : active && !active.archived && !active.archiveRestorePending)
        return snapshot;
    const display = { ...current, ...patch };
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

export function createSessionChanges(
    native: (snapshot: BoardSnapshot) => BoardSnapshot = (data) => data,
) {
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
            (entry) =>
                entry.scope === scope &&
                ("card" in entry
                    ? matchesSession(card, entry.card)
                    : matchesPriority(card, entry.priority)),
        );
    }

    return {
        entries,
        projects,
        nativeRevision,
        nativeChanged() {
            nativeRevision.value++;
        },
        dropOtherAccounts(scope: BoardSnapshot["accountScope"]) {
            entries.value = entries.value.filter((entry) => entry.scope === scope);
            if (projects.value?.scope !== scope) projects.value = undefined;
        },
        showProjects(scope: BoardSnapshot["accountScope"], apply?: ProjectProjection) {
            projects.value = apply ? { scope, apply } : undefined;
        },
        busy,
        patch(scope: BoardSnapshot["accountScope"], card: BoardSession, patch: SessionPatch) {
            if (busy(scope, card)) throw new Error("此会话已有操作正在处理");
            return begin({ scope, card, patch });
        },
        priority(scope: string, edit: BoardPriorityEdit) {
            if (
                entries.value.some(
                    (entry) =>
                        entry.scope === scope &&
                        ("card" in entry
                            ? matchesPriority(entry.card, edit)
                            : entry.priority.editScope === edit.editScope &&
                              entry.priority.recordKey === edit.recordKey),
                )
            )
                throw new Error("此卡片已有操作正在处理");
            return begin({ scope, priority: edit });
        },
        project(snapshot: BoardSnapshot): BoardSnapshot {
            let result = nativeRevision.value ? native(snapshot) : snapshot;
            for (const entry of entries.value) {
                if (entry.scope !== snapshot.accountScope) continue;
                if ("card" in entry) result = projectSession(result, entry.card, entry.patch);
                else result = projectPriority(result, entry.priority);
            }
            const catalog = projects.value;
            return catalog && catalog.scope === snapshot.accountScope
                ? catalog.apply(result)
                : result;
        },
    };
}

export type SessionChanges = ReturnType<typeof createSessionChanges>;
