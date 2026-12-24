import { common } from "../../i18n/common.js";
import type { LiveText } from "../../i18n/core.js";
import { displayDiagnostic } from "../../i18n/diagnostics.js";
import { scopeText } from "../../i18n/scope.js";
import type { BoardSnapshot } from "../controller";
import { type BoardSession, cloudProjectName } from "../session";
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
    announce(message: LiveText): void;
    loadActiveCloudPage(): Promise<void>;
}

export const hostValue = (hostId?: string, local = false) => (local ? "local" : `host:${hostId}`);
const hostLabel = (host: HostIdentity) => host.hostLabel || host.hostId;

function optionsForHosts({ health, sessions, projectCatalog }: BoardSnapshot): HostOption[] {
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
    return [
        {
            value: "local",
            get hostLabel() {
                return scopeText("local");
            },
        },
        ...hosts.values(),
    ];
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

function labelForProject(
    item: CatalogProject,
    snapshot: BoardSnapshot,
    origin = item.origin && scopeText(item.origin),
) {
    const name = (entry: CatalogProject) => localProjectFacts(entry).name;
    const itemName = name(item);
    const duplicates = projectsOnHost(snapshot, hostValue(item.hostId, !item.remote)).filter(
        (candidate) => name(candidate) === itemName,
    );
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
    if (pending) return scopeText("unknown");
    return session.remote
        ? `${scopeText("workspace")} · ${hostLabel(session)}`
        : scopeText("workspace");
}

function projectDetails(
    session: BoardSession,
    label: string,
    attention: boolean,
    item?: CatalogProject,
) {
    const info = [label];
    if (item?.paths.length) info.push(scopeText("folders", { paths: item.paths.join(" · ") }));
    if (session.cwd) info.push(scopeText("cwd", { path: session.cwd }));
    const source =
        session.source === "runtime"
            ? scopeText("auto")
            : session.source === "codex"
              ? scopeText("native")
              : scopeText("past");
    info.push(scopeText("status", { source: session.manual ? scopeText("manual") : source }));
    if (session.remote) info.push(scopeText("host", { name: hostLabel(session) ?? "" }));
    if (attention)
        info.push(
            (session.projectIssue && displayDiagnostic(session.projectIssue)) || scopeText("stale"),
        );
    return info;
}

export interface SessionProject extends ProjectTag {
    readonly searchLabels: readonly string[];
}

function presentCloudProject(session: BoardSession, loading: boolean): SessionProject {
    const pending = Boolean(session.projectId && !session.cloudProject);
    const missing = loading ? "loading" : "missing";
    const fallback = pending ? missing : "defaultCloud";
    const label = cloudProjectName(session) ?? scopeText(fallback);
    return {
        label,
        summary: label,
        pending,
        info: [label],
        get searchLabels() {
            if (session.cloudProjectMissing) return Object.values(common.catalog.untitledProject);
            return session.cloudProject
                ? [session.cloudProject]
                : Object.values(scopeText.catalog[fallback]);
        },
    };
}

function projectSummary(name: string, pending: boolean, cached: boolean) {
    if (pending) return scopeText("pending", { name });
    return cached ? scopeText("cached", { name }) : name;
}

function projectSearchLabels(
    snapshot: BoardSnapshot,
    item: CatalogProject | undefined,
    label: string,
    pending: boolean,
) {
    if (!item) return Object.values(scopeText.catalog[pending ? "unknown" : "workspace"]);
    if (!item.origin) return [label];
    return Object.values(scopeText.catalog[item.origin]).map((origin) =>
        labelForProject(item, snapshot, origin),
    );
}

function presentProject(
    session: BoardSession,
    snapshot: BoardSnapshot,
    host: string,
): SessionProject {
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
        summary: projectSummary(summaryLabel, Boolean(pending && item), cached),
        pending: pending || cached,
        info: projectDetails(session, label, pending || cached, item),
        get searchLabels() {
            return projectSearchLabels(snapshot, item, label, pending);
        },
    };
}

function createBoardCatalog(snapshot: BrowsePorts["snapshot"]) {
    const hostOptions = () => optionsForHosts(snapshot());
    return {
        hostOptions,
        hostName: (host: HostOption) => nameForHost(host, hostOptions()),
        hostProjects: (host: string) => projectsOnHost(snapshot(), host),
        hostSessions: (host: string) => sessionsOnHost(snapshot(), host),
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
