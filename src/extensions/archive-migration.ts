import { serviceArchiveIssue } from "../i18n/wire/serviceArchive.js";
import type { ArchiveMove } from "./archive.js";
import type { HostId, LogicalSectionId, SidebarContext, Thread } from "./desktop/connection.js";
import { legacySectionNames, oldArchiveSection, placement, uniqueSection } from "./placement.js";

type Attempt = ArchiveMove & { from: LogicalSectionId; to: LogicalSectionId };

export type ArchiveMigrationDecision =
    | { action: "move" | "observed"; attempt: Attempt }
    | { action: "conflict"; reason: string }
    | { action: "unchanged" };

function migrationSection(context: SidebarContext, host: HostId, name: string) {
    const section = uniqueSection(context, name, host);
    const replica = section?.hostSectionIds?.[host];
    return section && replica ? { id: section.id, replica } : undefined;
}

function completedArchiveMove(previous?: ArchiveMove) {
    return Boolean(previous?.after || previous?.observed || previous?.rolledBack);
}

export function archiveMigrationDecision(
    context: SidebarContext,
    host: HostId,
    thread: Thread,
    previous: ArchiveMove | undefined,
    editable: boolean,
): ArchiveMigrationDecision {
    if (completedArchiveMove(previous)) return { action: "unchanged" };
    if (!previous && thread.section?.name !== oldArchiveSection) return { action: "unchanged" };
    const from = migrationSection(context, host, oldArchiveSection);
    const to = migrationSection(context, host, legacySectionNames.review);
    if (!from || !to)
        return {
            action: "conflict",
            reason: serviceArchiveIssue.moveSections,
        };
    if (!editable) return { action: "conflict", reason: serviceArchiveIssue.moveLocked };
    const before = placement(context, host, thread).version;
    const attempt = { from: from.id, to: to.id, before: previous?.before ?? before };
    if (previous && (previous.from !== from.id || previous.to !== to.id))
        return { action: "conflict", reason: serviceArchiveIssue.moveChanged };
    if (previous && thread.section?.id === to.replica) return { action: "observed", attempt };
    if (thread.section?.id !== from.replica || (previous && previous.before !== before))
        return { action: "conflict", reason: serviceArchiveIssue.moveConflict };
    return { action: "move", attempt };
}

export function canRollbackArchiveMove(
    context: SidebarContext,
    host: HostId,
    thread: Thread,
    move: ArchiveMove,
) {
    const from = migrationSection(context, host, oldArchiveSection);
    const to = migrationSection(context, host, legacySectionNames.review);
    return (
        move.after !== undefined &&
        !move.rolledBack &&
        from?.id === move.from &&
        to?.id === move.to &&
        placement(context, host, thread).version === move.after
    );
}
