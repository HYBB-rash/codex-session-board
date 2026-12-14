import { dataHomePath, hostPath } from "./desktop/host-path.js";
import {
    type HostId,
    hostId,
    isRemoteControl,
    isSshHost,
    localHostId,
    type ThreadId,
} from "./desktop/identity.js";

export function projectKey<Id extends string | null>(host: string, id: Id): Id | string {
    return host === "local" ? id : `target:${JSON.stringify([host, "targetServer", id])}`;
}

export function projectKeyHost(project: string): HostId | null {
    const prefix = "target:";
    if (!project.startsWith(prefix)) return localHostId;
    const fields = parseProjectKeyPayload(project.slice(prefix.length));
    if (typeof fields?.[0] !== "string" || typeof fields[2] !== "string") return null;
    const owner = hostId(fields[0]);
    return owner && projectKey(owner, fields[2]) === project ? owner : null;
}

export function parseProjectKeyPayload(payload: string): unknown[] | null {
    try {
        const fields: unknown = JSON.parse(payload);
        return Array.isArray(fields) ? fields : null;
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return null;
    }
}

export interface ProjectIdentityEvidence {
    hostId: HostId;
    codexHome?: string;
    projects: ReadonlyMap<string, unknown>;
    members: ReadonlyMap<ThreadId, string | null>;
}

export interface ProjectRouteAlias {
    control: HostId;
    ssh: HostId;
    projectId: string;
    threadId: ThreadId;
    codexHome?: string;
}

export function normalizedPath(path: string) {
    return hostPath(path) ?? (path.replace(/\/+$/, "") || "/");
}

function dataHome(evidence: ProjectIdentityEvidence | undefined) {
    if (evidence?.codexHome === undefined) return;
    return dataHomePath(evidence.codexHome) ?? false;
}

function sharedRoute(control: ProjectIdentityEvidence, ssh: ProjectIdentityEvidence) {
    const controlHome = dataHome(control);
    const sshHome = dataHome(ssh);
    if (controlHome === false || sshHome === false) return false;
    if (controlHome && sshHome && controlHome !== sshHome) return false;
    const home = controlHome ?? sshHome;
    let alias: ProjectRouteAlias | undefined;
    for (const [threadId, projectId] of control.members) {
        if (!ssh.members.has(threadId)) continue;
        if (ssh.members.get(threadId) !== projectId) return false;
        if (alias || !projectId || !control.projects.has(projectId) || !ssh.projects.has(projectId))
            continue;
        alias = {
            control: control.hostId,
            ssh: ssh.hostId,
            projectId,
            threadId,
            ...(home === undefined ? {} : { codexHome: home }),
        };
    }
    return alias;
}

function previousRoute(
    previous: ProjectRouteAlias | undefined,
    evidence: ReadonlyMap<HostId, ProjectIdentityEvidence>,
): ProjectRouteAlias | undefined {
    if (!previous) return;
    const control = evidence.get(previous.control);
    const ssh = evidence.get(previous.ssh);
    for (const endpoint of [control, ssh]) {
        const home = dataHome(endpoint);
        if (home === false) return;
        if (home && previous.codexHome && home !== previous.codexHome) return;
    }
    if (control && ssh && sharedRoute(control, ssh) === false) return;
    return previous;
}

export function projectRouteAliases(
    routes: readonly ProjectIdentityEvidence[],
    previous: readonly ProjectRouteAlias[],
): ProjectRouteAlias[] {
    const evidence = new Map(routes.map((route) => [route.hostId, route]));
    const sshRoutes = routes.filter((route) => isSshHost(route.hostId));
    const previousByControl = new Map(previous.map((alias) => [alias.control, alias]));
    const controls = new Set([
        ...previousByControl.keys(),
        ...routes.map((route) => route.hostId).filter(isRemoteControl),
    ]);
    const aliases = [];
    for (const hostId of controls) {
        const alias = selectRoute(
            evidence.get(hostId),
            sshRoutes,
            previousRoute(previousByControl.get(hostId), evidence),
        );
        if (alias) aliases.push(alias);
    }
    return aliases;
}

function selectRoute(
    control: ProjectIdentityEvidence | undefined,
    sshRoutes: readonly ProjectIdentityEvidence[],
    previous: ProjectRouteAlias | undefined,
): ProjectRouteAlias | undefined {
    if (!control) return previous;
    const matches = sshRoutes.flatMap((ssh) => sharedRoute(control, ssh) || []);
    if (!matches.length) return previous;
    if (previous) {
        const matching = matches.find((match) => match.ssh === previous.ssh);
        if (!matching) return;
        if (previous.codexHome || !matching.codexHome) return previous;
        return { ...previous, codexHome: matching.codexHome };
    }
    return matches.length === 1 ? matches[0] : undefined;
}
