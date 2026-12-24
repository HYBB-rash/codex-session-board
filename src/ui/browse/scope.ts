import type { BoardSnapshot } from "../controller";
import type { BoardSession } from "../session";
import type { ProjectTag } from "../shared/card/details";
import { type BoardFilterMemory, createBoardFilters } from "./filters";
import { localProjectFacts } from "./project-choices";

export interface HostIdentity {
    hostId?: string;
    hostLabel?: string;
    enabled?: boolean;
}

export interface HostOption extends HostIdentity {
    value: string;
}

export interface HostCatalog {
    error?: string | null;
    cached?: boolean;
    complete?: boolean;
    pending?: boolean;
    capturedAt?: number | null;
    issues?: unknown[];
    coverage?: unknown;
}

export interface CatalogProject extends HostIdentity {
    id: string;
    label: string;
    paths: string[];
    remote?: boolean;
    cached?: boolean;
    pendingDeletion?: boolean;
    canCreate?: boolean;
    createError?: string;
    origin?: "targetServer" | "targetLegacy" | "clientRemote";
}

export interface BrowsePorts {
    snapshot(): BoardSnapshot;
    locked(): boolean;
    changed(): void;
    announce(message: string): void;
    loadActiveCloudPage(): Promise<void>;
}

const projectOrigins = {
    targetServer: "主机项目",
    targetLegacy: "主机旧项目",
    clientRemote: "本机登记",
};
export const hostValue = (hostId?: string, local = false) => (local ? "local" : `host:${hostId}`);
const hostLabel = (host: HostIdentity) => host.hostLabel || host.hostId;

function optionsForHosts({ health, sessions, projectCatalog }: BoardSnapshot) {
    const hosts = new Map<string, HostOption>();
    for (const host of [
        ...(health.remoteConnections ?? []),
        ...(health.remoteConnectionErrors ?? []),
        ...sessions.filter((row) => row.remote),
        ...projectCatalog.items.filter((item) => item.remote),
        ...(projectCatalog.remoteHosts ?? []),
        ...(health.remoteRegistry ?? []),
    ]) {
        if (host.hostId) {
            const value = hostValue(host.hostId);
            hosts.set(value, { ...host, value });
        }
    }
    return [{ value: "local", hostLabel: "本机" }, ...hosts.values()];
}

function projectsOnHost({ projectCatalog }: BoardSnapshot, host: string) {
    return host === "all"
        ? projectCatalog.items
        : projectCatalog.items.filter(({ hostId, remote }) => hostValue(hostId, !remote) === host);
}

function nameForHost(host: HostOption, hosts: HostOption[]) {
    const label = hostLabel(host);
    const duplicate = hosts.filter((other) => hostLabel(other) === label).length > 1;
    return `${label}${duplicate ? ` · ${host.hostId || "local"}` : ""}`;
}

function sessionsOnHost({ sessions }: BoardSnapshot, host: string) {
    return sessions.filter(
        ({ cloudSource, hostId, remote }) =>
            host === "all" || (!cloudSource && hostValue(hostId, !remote) === host),
    );
}

function labelForProject(item: CatalogProject, snapshot: BoardSnapshot) {
    const name = (entry: CatalogProject) => localProjectFacts(entry).name;
    const itemName = name(item);
    const duplicates = projectsOnHost(snapshot, hostValue(item.hostId, !item.remote)).filter(
        (candidate) => name(candidate) === itemName,
    );
    const origin = item.origin && projectOrigins[item.origin];
    const label = itemName + (origin ? ` · ${origin}` : "");
    if (duplicates.length < 2) return label;
    const paths = item.paths.join(" · ");
    const identical = duplicates.filter(
        (candidate) => candidate.origin === item.origin && candidate.paths.join(" · ") === paths,
    );
    return `${label} · ${paths}${identical.length > 1 ? ` · ${item.id}` : ""}`;
}

function sessionProjectLabel(
    session: BoardSession,
    snapshot: BoardSnapshot,
    pending: boolean,
    item?: CatalogProject,
) {
    if (item) return labelForProject(item, snapshot);
    if (pending) return "项目待确认";
    return session.remote ? `默认工作区 · ${hostLabel(session)}` : "默认工作区";
}

function projectDetails(
    session: BoardSession,
    label: string,
    attention: boolean,
    item?: CatalogProject,
) {
    const info = [label];
    if (item?.paths.length) info.push(`项目目录：${item.paths.join(" · ")}`);
    if (session.cwd) info.push(`工作目录：${session.cwd}`);
    const source =
        session.source === "runtime"
            ? "自动流转"
            : session.source === "codex"
              ? "原生状态"
              : "历史状态";
    info.push(`状态来源：${session.manual ? "人工确认" : source}`);
    if (session.remote) info.push(`主机：${hostLabel(session)}`);
    if (attention)
        info.push(session.projectIssue || "项目资料尚未确认更新，当前显示上次可用信息。");
    return info;
}

function presentCloudProject(session: BoardSession, loading: boolean): ProjectTag {
    const pending = Boolean(session.projectId && !session.cloudProject);
    const unknownProject = loading ? "ChatGPT 项目资料读取中" : "ChatGPT 项目不可见";
    const label = session.cloudProject ?? (pending ? unknownProject : "ChatGPT 默认工作区");
    return { label, summary: label, pending, info: [label] };
}

function presentProject(session: BoardSession, snapshot: BoardSnapshot, host: string): ProjectTag {
    const catalog = snapshot.projectCatalog;
    const item = catalog.items.find((candidate) => candidate.id === session.projectId);
    const pending = Boolean(
        session.projectIssue ||
            (session.projectId && !item) ||
            (!session.remote && !catalog.loaded),
    );
    const cached = Boolean(item && (item.cached || (!session.remote && catalog.error)));
    const label = sessionProjectLabel(session, snapshot, pending, item);
    const hostSuffix = session.remote && host === "all" ? ` · ${hostLabel(session)}` : "";
    const summaryLabel = label.includes(hostSuffix) ? label : label + hostSuffix;
    return {
        label,
        summary: summaryLabel + (pending && item ? " · 归属待确认" : cached ? " · 缓存" : ""),
        pending: pending || cached,
        info: projectDetails(session, label, pending || cached, item),
    };
}

function createBoardCatalog(snapshot: BrowsePorts["snapshot"]) {
    const hostOptions = () => optionsForHosts(snapshot());
    return {
        hostOptions,
        hostName: (host: HostOption) => nameForHost(host, hostOptions()),
        hostProjects: (host: string) => projectsOnHost(snapshot(), host),
        hostSessions: (host: string) => sessionsOnHost(snapshot(), host),
        projectLabel: (item: CatalogProject) => labelForProject(item, snapshot()),
        hostCatalog: (host: string) =>
            snapshot().health.remoteConnections?.find((item) => hostValue(item.hostId) === host)
                ?.catalog,
    };
}

export type BoardCatalog = ReturnType<typeof createBoardCatalog>;

export function createBoardBrowse(
    root: Document | ShadowRoot,
    ports: BrowsePorts,
    memory?: BoardFilterMemory,
) {
    const catalog = createBoardCatalog(ports.snapshot);
    const filters = createBoardFilters(
        root,
        catalog,
        {
            ...ports,
            changed() {
                for (const cards of root.querySelectorAll<HTMLElement>(".cards"))
                    cards.scrollTop = 0;
                ports.changed();
            },
        },
        memory,
    );
    return {
        filters,
        catalog,
        projectPresentation: (session: BoardSession) =>
            session.cloudSource
                ? presentCloudProject(session, ports.snapshot().cloudLoading === true)
                : presentProject(session, ports.snapshot(), filters.state.host),
    };
}
