import { nextTick, shallowReactive, shallowRef } from "vue";
import type { CloudProject } from "../../extensions/cloud-directory.js";
import type { BoardSnapshot, CloudHistoryStatus } from "../controller";
import { type BoardSession, cloudSourceLabels } from "../session";
import {
    cloudDefaultProject,
    cloudProjectFilter,
    isCloudProjectFilter,
    labelledCloudProjects,
} from "./cloud-projects";
import type { BoardCatalog, BrowsePorts, HostCatalog } from "./scope";

interface FilterOption {
    value: string;
    label: string;
    path?: string;
    hostId?: string | undefined;
}

const overview = {
    host: "all",
    project: "all",
    history: "active",
    source: "all",
    search: false,
    query: "",
};

export type BoardFilterMemory = Map<string, typeof overview>;

const histories: FilterOption[] = [
    { value: "active", label: "活动" },
    { value: "cached", label: "历史缓存" },
];

const sources: FilterOption[] = [
    { value: "all", label: "全部来源" },
    { value: "codex", label: "Codex" },
    ...Object.entries(cloudSourceLabels).map(([value, label]) => ({ value, label })),
];

function projectCatalogUnavailable(
    local: boolean,
    remote: HostCatalog | undefined,
    { projectCatalog, health }: BoardSnapshot,
    remember: boolean,
) {
    if (remember) {
        const catalog = local ? health.catalog : remote;
        if (!catalog?.complete || catalog.pending) return true;
    }
    if (local) return projectCatalog.error || !projectCatalog.loaded;
    if (remote) return remote.error || remote.cached || !remote.complete;
    return health.remoteError;
}

export function createBoardFilters(
    catalog: BoardCatalog,
    ports: Omit<BrowsePorts, "snapshot">,
    memory?: BoardFilterMemory,
) {
    const state = shallowReactive({ ...overview });
    const view = shallowReactive({
        hosts: [] as FilterOption[],
        projects: [] as FilterOption[],
        hostLabel: "全部主机",
        scope: "",
        matching: [] as BoardSession[],
        total: 0,
        locked: false,
        cloudEnabled: false,
        cloudActiveStatus: undefined as CloudHistoryStatus | undefined,
        projectUnavailable: true,
    });
    const searchInput = shallowRef<HTMLInputElement>();
    const loadingCloud = shallowRef(false);
    const projectMenu = shallowRef<HTMLSelectElement>();
    let catalogKey = "";
    let catalogOptions: FilterOption[] = [];

    function projectOptions(host: string, cloud?: CloudProject[]) {
        const items = catalog.hostProjects(host);
        const key = JSON.stringify([host, items, cloud]);
        if (key === catalogKey) return catalogOptions;
        const options: FilterOption[] = [{ value: "all", label: "全部项目" }];
        if (host !== "all") options.push({ value: "default", label: "默认工作区" });
        for (const item of items) {
            options.push({
                value: `project:${item.id}`,
                label: catalog.projectLabel(item),
                path: item.paths.join(" · "),
                hostId: item.remote ? item.hostId : undefined,
            });
        }
        if (cloud) {
            options.push({ value: cloudDefaultProject, label: "云端默认工作区" });
            for (const { id, label } of labelledCloudProjects(cloud))
                options.push({ value: cloudProjectFilter(id), label: `云端 · ${label}` });
        }
        catalogKey = key;
        catalogOptions = options;
        return options;
    }

    function updateHosts() {
        const hosts: FilterOption[] = [
            { value: "all", label: "全部主机" },
            ...catalog.hostOptions().map((host) => ({
                value: host.value,
                label: catalog.hostName(host) + (host.enabled === false ? " · 未连接" : ""),
            })),
        ];
        const currentHost = hosts.find((option) => option.value === state.host);
        view.hostLabel =
            currentHost?.label ?? `${view.hostLabel.replace(/ · 已移除$/, "")} · 已移除`;
        if (!currentHost) hosts.push({ value: state.host, label: view.hostLabel });
        view.hosts = hosts;
    }

    function missingProject(
        prior: FilterOption | undefined,
        projectingRemoval: boolean,
        unavailable: boolean,
    ) {
        if (projectingRemoval) return prior ?? { value: state.project, label: "项目" };
        if (!unavailable) return undefined;
        const previous = prior?.label ?? "上次选择的项目";
        return {
            value: state.project,
            label: `${previous.replace(/ · 资料暂不可读$/, "")} · 资料暂不可读`,
        };
    }

    function resolveProject(
        projects: FilterOption[],
        snapshot: BoardSnapshot,
        confirmed: BoardSnapshot,
        remote: HostCatalog | undefined,
    ) {
        const selected = projects.find((option) => option.value === state.project);
        if (selected) return { projects, selected };
        const prior = view.projects.find((option) => option.value === state.project);
        const projectingRemoval =
            confirmed !== snapshot &&
            confirmed.projectCatalog.items.some(({ id }) => `project:${id}` === state.project);
        const unavailable = isCloudProjectFilter(state.project)
            ? Boolean(snapshot.cloudLoading || snapshot.cloudIssues?.length)
            : projectCatalogUnavailable(
                  state.host === "local",
                  remote,
                  snapshot,
                  memory !== undefined,
              );
        const retained = missingProject(prior, projectingRemoval, Boolean(unavailable));
        if (retained) return { projects: [...projects, retained], selected: retained };
        state.project = "all";
        ports.announce("项目已移除，已回到当前主机的全部项目。");
        return { projects, selected: projects[0] };
    }

    const includesCloud = () =>
        state.host === "all" && state.history === "active" && state.source !== "codex";
    const searching = () => state.search && Boolean(state.query.trim());
    const cloudSearch = () => searching() && includesCloud();

    function scopedCloudProjects(snapshot: BoardSnapshot) {
        if (!includesCloud()) return undefined;
        return snapshot.cloudProjects ?? (snapshot.cloudLoading ? [] : undefined);
    }

    function updateProjects(snapshot: BoardSnapshot, confirmed: BoardSnapshot) {
        const allHosts = state.host === "all";
        const remote = catalog.hostCatalog(state.host);
        const cloud = scopedCloudProjects(snapshot);
        if (!cloud && isCloudProjectFilter(state.project)) state.project = "all";
        view.projectUnavailable = allHosts
            ? cloud === undefined
            : !snapshot.projectCatalog.loaded && (state.host === "local" || !remote);
        const { projects, selected } = resolveProject(
            projectOptions(state.host, cloud),
            snapshot,
            confirmed,
            remote,
        );
        view.projects = projects;
        const history = histories.find((option) => option.value === state.history)?.label ?? "活动";
        const projectScope = state.search ? "全部项目 · 搜索" : (selected?.label ?? "全部项目");
        view.scope = `${view.hostLabel} · ${projectScope} · ${history}`;
    }

    function matchesProject(session: BoardSession) {
        if (state.project === "all") return true;
        if (state.project === cloudDefaultProject)
            return Boolean(session.cloudSource) && session.projectId === null;
        if (state.project === "default") return session.projectId === null && !session.projectIssue;
        return `project:${session.projectId}` === state.project;
    }

    function matchesSearch(
        session: BoardSession,
        query: string,
        projects: BoardSnapshot["projectCatalog"]["items"],
    ) {
        if (!query) return true;
        const item = projects.find((project) => project.id === session.projectId);
        return [
            session.title,
            session.cwd,
            session.hostLabel,
            session.cloudProject,
            item && catalog.projectLabel(item),
        ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(query);
    }

    function updateSessions({ projectCatalog }: BoardSnapshot) {
        const sessions = catalog.hostSessions(state.host).filter((session) => {
            if (session.archived) return false;
            if (state.history === "cached") return session.presence === "cachedUnknown";
            return (
                Boolean(session.cloudSource) ||
                session.presence !== "cachedUnknown" ||
                session.catalogCurrent ||
                session.archivePending
            );
        });
        view.total = sessions.length;
        const query = state.query.trim().toLowerCase();
        const bySource =
            state.source === "all"
                ? sessions
                : sessions.filter((session) => state.source === (session.cloudSource ?? "codex"));
        view.matching = state.search
            ? bySource.filter((session) => matchesSearch(session, query, projectCatalog.items))
            : bySource.filter(matchesProject);
    }

    function update(snapshot: BoardSnapshot, confirmed = snapshot) {
        view.cloudEnabled = snapshot.cloudIssues !== undefined;
        view.cloudActiveStatus = snapshot.cloudActiveStatus;
        if (!view.cloudEnabled) state.source = "all";
        updateHosts();
        updateProjects(snapshot, confirmed);
        updateSessions(snapshot);
        updateLock();
    }

    function updateLock() {
        view.locked = ports.locked();
    }

    function select(field: "host" | "project" | "history" | "source", event: Event) {
        const menu = event.currentTarget as HTMLSelectElement;
        if (ports.locked() || (field === "project" && view.projectUnavailable)) {
            menu.value = state[field];
            return;
        }
        state[field] = menu.value;
        if (field === "host") {
            state.project = "all";
            if (state.host === "local") state.history = "active";
            ports.announce("");
        }
        ports.changed();
    }

    async function toggle() {
        if (ports.locked()) return;
        state.search = !state.search;
        ports.changed();
        await nextTick();
        (state.search ? searchInput : projectMenu).value?.focus();
    }

    async function loadOlderCloudPage(event: MouseEvent) {
        if (loadingCloud.value || ports.locked()) return;
        const button = event.currentTarget as HTMLButtonElement;
        const restoreFocus = button.matches(":focus");
        const root = button.getRootNode() as Document | ShadowRoot;
        loadingCloud.value = true;
        try {
            await ports.loadActiveCloudPage();
        } finally {
            loadingCloud.value = false;
            await nextTick();
            if (restoreFocus && !button.isConnected && !root.activeElement)
                searchInput.value?.focus();
        }
    }

    const menus = {
        host: { name: "主机", label: "选择主机", options: () => view.hosts },
        project: { name: "项目", label: "选择项目", options: () => view.projects },
        history: { name: "会话", label: "选择会话范围", options: () => histories },
        source: { name: "来源", label: "选择会话来源", options: () => sources },
    };

    function FilterMenu({ field }: { field: keyof typeof menus }) {
        const project = field === "project";
        const Wrapper = project ? "div" : "label";
        const id = `${field}-filter`;
        const { name, label, options } = menus[field];
        return (
            <Wrapper class="filter-field" for={project ? undefined : id}>
                {project ? <span>{name}</span> : name}
                <select
                    id={id}
                    aria-label={label}
                    ref={project ? projectMenu : undefined}
                    hidden={project && state.search}
                    value={state[field]}
                    disabled={view.locked || (project && view.projectUnavailable)}
                    onChange={(event) => select(field, event)}>
                    {options().map(({ value, label, path, hostId }) => (
                        <option key={value} value={value} title={path} data-host-id={hostId}>
                            {label}
                        </option>
                    ))}
                </select>
            </Wrapper>
        );
    }

    function BoardFilters() {
        const partial =
            cloudSearch() && view.cloudActiveStatus && view.cloudActiveStatus !== "complete";
        return (
            <>
                <FilterMenu field="host" />
                <FilterMenu field="project" />
                <FilterMenu field="history" />
                {view.cloudEnabled && <FilterMenu field="source" />}
                <input
                    id="search"
                    type="search"
                    placeholder={`搜索${view.hostLabel}上的会话…`}
                    aria-label="搜索会话、项目名称或路径"
                    ref={searchInput}
                    value={state.query}
                    hidden={!state.search}
                    disabled={view.locked}
                    onInput={(event) => {
                        state.query = (event.currentTarget as HTMLInputElement).value;
                        ports.changed();
                    }}
                />
                <button
                    id="filter-toggle"
                    class="quiet"
                    type="button"
                    aria-controls="project-filter search"
                    aria-pressed={state.search}
                    disabled={view.locked}
                    onClick={toggle}>
                    {state.search ? "选择项目" : "搜索会话"}
                </button>
                {cloudSearch() && view.cloudActiveStatus === "more" && (
                    <button
                        id="cloud-active-more"
                        class="quiet"
                        type="button"
                        disabled={view.locked || loadingCloud.value}
                        onClick={loadOlderCloudPage}>
                        {loadingCloud.value ? "正在读取云端会话…" : "加载更多云端会话"}
                    </button>
                )}
                <span
                    id="count"
                    class="count">{`匹配 ${view.matching.length} / ${partial ? "当前主机已读取" : "当前主机范围共"} ${view.total} 条`}</span>
            </>
        );
    }

    function showActiveSession() {
        Object.assign(state, overview);
        ports.changed();
    }

    return {
        component: BoardFilters,
        state,
        view,
        searching,
        update,
        updateLock,
        showActiveSession,
        restore(account: string) {
            const saved = memory?.get(account);
            if (saved) Object.assign(state, saved);
        },
        remember(account: string) {
            memory?.set(account, { ...state });
        },
    };
}
