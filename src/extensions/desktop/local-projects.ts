import { isRecord, object } from "../../object.js";
import { isThreadId, localHostId, type ThreadId } from "./identity.js";

export interface LocalProjectServices {
    threadProjectAssignments?: { readMemberships?(): Promise<unknown> };
    applicationState?: { read?(key: string): Promise<unknown> };
}

export type LocalMembership =
    | { kind: "project"; projectId: string }
    | { kind: "projectless" }
    | { kind: "unconfirmed" };

function localId(value: unknown): value is string {
    return typeof value === "string" && !!value.trim() && !value.startsWith("g-p-");
}

function lookup(value: unknown): Record<string, unknown> {
    if (value == null) return {};
    if (!isRecord(value)) throw new Error("原生项目映射无效");
    return value;
}

function state(reply: unknown) {
    const result = object<"value">(reply);
    if (!result || !Object.hasOwn(result, "value")) throw new Error("原生项目状态无效");
    return lookup(result.value);
}

function resolveMembership(
    assignment: unknown,
    projectless: boolean,
    host: unknown,
    projects: Record<string, unknown>,
): LocalMembership {
    if (host !== undefined && host !== localHostId) return { kind: "unconfirmed" };
    if (projectless && assignment === undefined) return { kind: "projectless" };
    const entry = object<"projectKind" | "projectId" | "hostId">(assignment);
    if (
        projectless ||
        entry?.projectKind !== "local" ||
        (entry.hostId !== undefined && entry.hostId !== localHostId) ||
        !localId(entry.projectId)
    )
        return { kind: "unconfirmed" };
    const id = entry.projectId;
    const mapped = Object.hasOwn(projects, id) ? projects[id] : id;
    return localId(mapped) ? { kind: "project", projectId: mapped } : { kind: "unconfirmed" };
}

export async function readLocalMemberships(
    services: LocalProjectServices | undefined,
    home: () => Promise<string>,
    threads: readonly ThreadId[],
) {
    const { threadProjectAssignments: registry, applicationState: application } = services ?? {};
    if (typeof registry?.readMemberships !== "function") return null;
    const memberships = object<"assignments" | "projectlessThreadIds">(
        await registry.readMemberships(),
    );
    if (!isRecord(memberships?.assignments) || !Array.isArray(memberships.projectlessThreadIds))
        throw new Error("原生会话项目归属无效");
    const { assignments } = memberships;
    const projectless = new Set<unknown>(memberships.projectlessThreadIds);
    const selected = threads.filter((id) => Object.hasOwn(assignments, id) || projectless.has(id));
    const results: Record<ThreadId, LocalMembership> = {};
    if (!selected.length) return results;
    if (typeof application?.read !== "function") throw new Error("无法核对原生项目映射");
    const [hosts, mapping, path] = await Promise.all([
        application.read("thread-project-membership-host-ids"),
        application.read("app-server-project-id-by-legacy-project-id-by-host"),
        home(),
    ]);
    const owners = state(hosts);
    const projects = lookup(state(mapping)[`local:${path}`]);
    for (const id of selected)
        results[id] = resolveMembership(assignments[id], projectless.has(id), owners[id], projects);
    return results;
}

export function localMembershipReply(value: unknown, threads: readonly ThreadId[]) {
    if (value === null) return;
    const error = "原生项目归属回执无效";
    if (!isRecord(value)) throw new Error(error);
    const allowed = new Set(threads);
    const result = new Map<ThreadId, LocalMembership>();
    for (const [id, entry] of Object.entries(value)) {
        if (!isThreadId(id) || !allowed.has(id)) throw new Error(error);
        const { kind, projectId } = object<"kind" | "projectId">(entry) ?? {};
        if (kind === "project" && localId(projectId)) result.set(id, { kind, projectId });
        else if (kind === "projectless" || kind === "unconfirmed") result.set(id, { kind });
        else throw new Error(error);
    }
    return result;
}
