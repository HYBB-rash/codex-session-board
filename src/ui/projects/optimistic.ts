import { normalizedPath } from "../../extensions/project-identity.js";
import type {
    ManagedProject,
    ProjectSubmission,
} from "../../extensions/project-management-types.js";
import type { CatalogProject } from "../browse/scope";
import type { BoardSnapshot } from "../controller";
import type { BoardSession } from "../session";

export type ProjectProjection = (snapshot: BoardSnapshot) => BoardSnapshot;

export interface OptimisticProject {
    id: string;
    action: Exclude<ProjectSubmission["action"], "continue">;
    optimistic: ManagedProject | null;
    projection: ProjectProjection;
}

export function optimisticProject(
    submission: ProjectSubmission,
    project: ManagedProject | undefined,
    hostLabel: string | undefined,
): OptimisticProject | undefined {
    const { action, name, path } = submission;
    if (action === "continue") return;
    if (action === "create") return optimisticCreate(submission, hostLabel);
    if (!project) return;
    const { id } = project;
    const optimistic: ManagedProject | null =
        action === "remove"
            ? null
            : {
                  ...project,
                  actions: [],
                  ...(action === "rename" && name && { name }),
                  ...(action === "changeDirectory" &&
                      path && {
                          roots: [normalizedPath(path), ...project.roots.slice(1)],
                      }),
                  ...(action === "link" && {
                      native: "linked",
                      message: "已关联原生目录",
                  }),
              };
    return {
        id,
        action,
        optimistic,
        projection: (snapshot) => projectBoard(snapshot, id, action, optimistic),
    };
}

function optimisticCreate(
    { operationId, hostId, name, path }: ProjectSubmission,
    hostLabel: string | undefined,
): OptimisticProject | undefined {
    if (!hostId || !name || !path) return;
    const root = normalizedPath(path);
    const optimistic = {
        id: `pending:${operationId}`,
        hostId,
        name,
        roots: [root],
        actions: [],
        native: "linked",
        revision: "",
    } satisfies ManagedProject;
    const item: CatalogProject = {
        id: optimistic.id,
        hostId,
        ...(hostLabel && { hostLabel }),
        remote: hostId !== "local",
        label: name,
        paths: optimistic.roots,
        canCreate: false,
    };
    return {
        id: optimistic.id,
        action: "create",
        optimistic,
        projection(snapshot) {
            const rows = snapshot.projectCatalog.items;
            return rows.some((row) => row.hostId === hostId && row.paths.includes(root))
                ? snapshot
                : withProjects(snapshot, [...rows, item]);
        },
    };
}

function projectBoard(
    snapshot: BoardSnapshot,
    id: string,
    action: OptimisticProject["action"],
    desired: ManagedProject | null,
) {
    const items = snapshot.projectCatalog.items;
    if (!desired)
        return {
            ...withProjects(
                snapshot,
                items.filter((row) => row.id !== id),
            ),
            sessions: detachProject(snapshot.sessions, id),
            ...(snapshot.archivedSessions && {
                archivedSessions: detachProject(snapshot.archivedSessions, id),
            }),
        };
    if (action === "rename")
        return withProjects(
            snapshot,
            items.map((row) => (row.id === id ? { ...row, label: desired.name } : row)),
        );
    if (action === "changeDirectory")
        return withProjects(
            snapshot,
            items.map((row) =>
                row.id === id ? { ...row, paths: desired.roots, canCreate: false } : row,
            ),
        );
    return snapshot;
}

function withProjects(snapshot: BoardSnapshot, items: CatalogProject[]): BoardSnapshot {
    return { ...snapshot, projectCatalog: { ...snapshot.projectCatalog, items } };
}

function detachProject(sessions: BoardSession[], id: string) {
    return sessions.map((card) => (card.projectId === id ? { ...card, projectId: null } : card));
}

export function projectRows(rows: ManagedProject[], change: OptimisticProject | undefined) {
    if (!change) return rows;
    const { id, optimistic } = change;
    if (!optimistic) return rows.filter((row) => row.id !== id);
    const index = rows.findIndex((row) => row.id === id);
    if (index >= 0) return rows.with(index, optimistic);
    return change.action === "create" && !confirmedProjectChange(rows, change)
        ? [...rows, optimistic]
        : rows;
}

export function confirmedProjectChange(rows: ManagedProject[], change?: OptimisticProject) {
    if (!change) return false;
    const desired = change.optimistic;
    const row = rows.find(({ id }) => id === change.id);
    if (change.action === "remove") return !row;
    if (!desired) return false;
    if (change.action === "create")
        return rows.some(
            ({ hostId, name, roots, native }) =>
                hostId === desired.hostId &&
                name === desired.name &&
                roots[0] === desired.roots[0] &&
                native === "linked",
        );
    if (row?.native !== "linked") return false;
    if (change.action === "link") return true;
    if (change.action === "rename") return row.name === desired.name;
    return row.roots[0] === desired.roots[0];
}
