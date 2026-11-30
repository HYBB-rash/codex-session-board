import type { HostId, ThreadId } from "./desktop/connection.js";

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

export function isRemoteControl(hostId: HostId): boolean {
    return /^remote-control[-:]/.test(hostId);
}

function isSsh(hostId: HostId): boolean {
    return /^remote-ssh[-:]/.test(hostId);
}

function dataHome(evidence: ProjectIdentityEvidence | undefined): string | undefined {
    const path = evidence?.codexHome;
    return path?.startsWith("/") ? path.replace(/\/+$/, "") || "/" : undefined;
}

function sameSource(
    control: ProjectIdentityEvidence,
    ssh: ProjectIdentityEvidence,
): ProjectRouteAlias | undefined {
    const controlHome = dataHome(control);
    const sshHome = dataHome(ssh);
    if (controlHome && sshHome && controlHome !== sshHome) return;
    const home = controlHome ?? sshHome;
    let witnessed: ProjectRouteAlias | undefined;
    for (const [threadId, projectId] of control.members) {
        if (!ssh.members.has(threadId)) continue;
        if (ssh.members.get(threadId) !== projectId) return;
        if (
            !witnessed &&
            projectId &&
            control.projects.has(projectId) &&
            ssh.projects.has(projectId)
        )
            witnessed = {
                control: control.hostId,
                ssh: ssh.hostId,
                projectId,
                threadId,
                ...(home === undefined ? {} : { codexHome: home }),
            };
    }
    return witnessed;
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
        if (home && previous.codexHome && home !== previous.codexHome) return;
    }
    if (!control || !ssh) return previous;
    const controlHome = dataHome(control);
    const sshHome = dataHome(ssh);
    if (controlHome && sshHome && controlHome !== sshHome) return;
    for (const [threadId, projectId] of control.members) {
        if (ssh.members.has(threadId) && ssh.members.get(threadId) !== projectId) return;
    }
    return previous;
}

export function projectRouteAliases(
    routes: readonly ProjectIdentityEvidence[],
    previous: readonly ProjectRouteAlias[],
): ProjectRouteAlias[] {
    const evidence = new Map(routes.map((route) => [route.hostId, route]));
    const sshRoutes = routes.filter((route) => isSsh(route.hostId));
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
    const matches = sshRoutes.flatMap((ssh) => sameSource(control, ssh) ?? []);
    if (!matches.length) return previous;
    if (previous) {
        const matching = matches.find((match) => match.ssh === previous.ssh);
        if (!matching) return;
        if (previous.codexHome || !matching.codexHome) return previous;
        return { ...previous, codexHome: matching.codexHome };
    }
    return matches.length === 1 ? matches[0] : undefined;
}
