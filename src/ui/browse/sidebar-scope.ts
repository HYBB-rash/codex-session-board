import type { MainConversation } from "../../extensions/desktop/main-conversation.js";
import type { BoardSnapshot } from "../controller";
import type { BoardSession } from "../session";

export type SidebarScope = "all" | "follow" | "unassigned" | `project:${string}`;

export function projectScope(id: string): `project:${string}` {
    return `project:${id}`;
}

export function currentSidebarSession(
    snapshot: Pick<BoardSnapshot, "accountScope" | "sessions"> | undefined,
    current: MainConversation | null,
) {
    if (!snapshot || !current || snapshot.accountScope !== current.accountScope) return;
    return snapshot.sessions.find(
        (session) =>
            !session.archived &&
            session.accountScope === current.accountScope &&
            session.threadId === current.threadId &&
            ("cloud" in current ? Boolean(session.cloudSource) : session.hostId === current.hostId),
    );
}

export function confirmedSidebarProject(session?: BoardSession): string | null | undefined {
    if (session?.presence === "cachedUnknown" || session?.projectIssue) return;
    if (session?.cloudSource) return session.projectId;
    if (session?.presence !== "present" || !session.catalogCurrent) return;
    const id = session.projectId;
    if (id === null || (typeof id === "string" && id.length > 0)) return id;
    return undefined;
}

export function sessionsInSidebarScope(
    sessions: readonly BoardSession[],
    scope: SidebarScope,
    current?: BoardSession,
) {
    const active = sessions.filter(({ archived }) => !archived);
    const follow = scope === "follow" ? confirmedSidebarProject(current) : undefined;
    if (scope === "all" || (scope === "follow" && follow === undefined)) return active;
    if (scope === "unassigned" || follow === null)
        return active.filter((card) => confirmedSidebarProject(card) === null);
    const selected = scope === "follow" ? follow : scope.slice("project:".length);
    return active.filter(({ projectId, projectIssue }) => projectId === selected && !projectIssue);
}
