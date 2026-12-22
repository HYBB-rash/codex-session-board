import { nextTick, shallowReactive, shallowRef, type VNode } from "vue";
import type { CloudProject } from "../../extensions/cloud-directory.js";
import type { RecoveringSession } from "../../extensions/service.js";
import type { BoardSnapshot, CloudHistoryStatus } from "../controller";
import { type BoardSession, cloudSourceLabels } from "../session";
import { type Choice, Selection } from "../shared/selection";
import { cloudDefaultProject, cloudProjectFilter, isCloudProjectFilter } from "./cloud-projects";
import {
    cloudProjectFacts,
    localProjectFacts,
    projectChoices,
    projectSearch,
} from "./project-choices";
import { type BoardCatalog, type BrowsePorts, type HostCatalog, hostValue } from "./scope";

const overview = {
    host: "all",
    project: "all",
    history: "active",
    source: "all",
    search: false,
    query: "",
};

export type BoardFilterMemory = Map<string, typeof overview>;

const histories: Choice[] = [
    { id: "active", name: "活动" },
    { id: "cached", name: "历史缓存" },
];

const sources: Choice[] = [
    { id: "all", name: "全部来源" },
    { id: "codex", name: "Codex" },
    ...Object.entries(cloudSourceLabels).map(([id, name]) => ({ id, name })),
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
    root: Document | ShadowRoot,
    catalog: BoardCatalog,
    ports: Omit<BrowsePorts, "snapshot">,
    memory?: BoardFilterMemory,
) {
    const state = shallowReactive({ ...overview });
    const view = shallowReactive({
        hosts: [] as Choice[],
        projects: [] as Choice[],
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
    let catalogKey = "";
    let catalogOptions: Choice[] = [];

    function projectOptions(host: string, cloud?: CloudProject[]) {
        const items = catalog.hostProjects(host);
        const key = JSON.stringify([host, items, cloud]);
        if (key === catalogKey) return catalogOptions;
        const options: Choice[] = [{ id: "all", name: "全部项目" }];
        if (host !== "all") options.push({ id: "default", name: "默认工作区" });
        if (cloud) options.push({ id: cloudDefaultProject, name: "ChatGPT 默认工作区" });
        options.push(
            ...projectChoices(
                items.map((item) => localProjectFacts(item)),
                ({ id }) => `project:${id}`,
            ),
        );
        if (cloud)
            options.push(
                ...projectChoices(cloud.map(cloudProjectFacts), ({ id }) => cloudProjectFilter(id)),
            );
        catalogKey = key;
        catalogOptions = options;
        return options;
    }

    function updateHosts() {
        const hosts: Choice[] = [
            { id: "all", name: "全部主机" },
            ...catalog.hostOptions().map((host) => ({
                id: host.value,
                name: catalog.hostName(host) + (host.enabled === false ? " · 未连接" : ""),
            })),
        ];
        const currentHost = hosts.find((option) => option.id === state.host);
        view.hostLabel =
            currentHost?.name ?? `${view.hostLabel.replace(/ · 已移除$/, "")} · 已移除`;
        if (!currentHost) hosts.push({ id: state.host, name: view.hostLabel });
        view.hosts = hosts;
    }

    function missingProject(
        prior: Choice | undefined,
        projectingRemoval: boolean,
        unavailable: boolean,
    ) {
        if (projectingRemoval)
            return { ...prior, id: state.project, name: prior?.name ?? "项目", disabled: true };
        if (!unavailable) return undefined;
        const previous = prior?.name ?? "上次选择的项目";
        return {
            ...prior,
            id: state.project,
            disabled: true,
            name: `${previous.replace(/ · 资料暂不可读$/, "")} · 资料暂不可读`,
        };
    }

    function resolveProject(
        projects: Choice[],
        snapshot: BoardSnapshot,
        confirmed: BoardSnapshot,
        remote: HostCatalog | undefined,
    ) {
        const selected = projects.find((option) => option.id === state.project);
        if (selected) return { projects, selected };
        const prior = view.projects.find((option) => option.id === state.project);
        const projectingRemoval =
            confirmed !== snapshot &&
            confirmed.projectCatalog.items.some(({ id }) => `project:${id}` === state.project);
        const selectedHost = prior?.group?.id;
        const sourceHost =
            state.host === "all" && selectedHost && selectedHost !== "local"
                ? catalog.hostCatalog(`host:${selectedHost}`)
                : remote;
        const local = state.host === "local" || selectedHost === "local";
        const unavailable = isCloudProjectFilter(state.project)
            ? Boolean(
                  snapshot.cloudLoading ||
                      snapshot.cloudIssues?.length ||
                      snapshot.cloudActiveStatus === "incomplete",
              )
            : projectCatalogUnavailable(local, sourceHost, snapshot, memory !== undefined);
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
            ? cloud === undefined &&
              !snapshot.projectCatalog.loaded &&
              !catalog.hostProjects("all").length
            : !snapshot.projectCatalog.loaded && (state.host === "local" || !remote);
        const { projects, selected } = resolveProject(
            projectOptions(state.host, cloud),
            snapshot,
            confirmed,
            remote,
        );
        view.projects = projects;
        const history = histories.find((option) => option.id === state.history)?.name ?? "活动";
        const projectScope = state.search ? "全部项目 · 搜索" : (selected?.name ?? "全部项目");
        view.scope = `${view.hostLabel} · ${projectScope} · ${history}`;
    }

    function matchesProject(
        session: Pick<BoardSession, "projectId" | "projectIssue" | "cloudSource">,
    ) {
        if (state.project === "all") return true;
        if (state.project === cloudDefaultProject)
            return Boolean(session.cloudSource) && session.projectId === null;
        if (state.project === "default") return session.projectId === null && !session.projectIssue;
        return `project:${session.projectId}` === state.project;
    }

    function matchesSearch(
        session: Pick<BoardSession, "title" | "projectId" | "cwd" | "hostLabel" | "cloudProject">,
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

    function matchesRecovery(
        session: Pick<
            RecoveringSession,
            "title" | "hostLabel" | "hostId" | "cloudSource" | "cloudProject" | "projectId"
        >,
    ) {
        if (state.history !== "active") return false;
        if (state.source !== "all" && state.source !== (session.cloudSource ?? "codex"))
            return false;
        if (session.cloudSource && !includesCloud()) return false;
        if (
            state.host !== "all" &&
            state.host !== hostValue(session.hostId, session.hostId === "local")
        )
            return false;
        return state.search
            ? matchesSearch(session, state.query.trim().toLowerCase(), [])
            : matchesProject(session);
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

    function select(field: keyof typeof menus, value: string) {
        if (ports.locked() || (field === "project" && view.projectUnavailable)) return;
        if (!menus[field].options().some((option) => option.id === value && !option.disabled))
            return;
        state[field] = value;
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
        if (state.search) searchInput.value?.focus();
        else root.querySelector<HTMLElement>("#project-filter")?.focus();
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

    function FilterMenu({ field }: { field: keyof typeof menus }): VNode {
        const project = field === "project";
        const id = `${field}-filter`;
        const { name, label, options } = menus[field];
        return (
            <label class="filter-field" for={id} hidden={project && state.search}>
                {name}
                <Selection
                    id={id}
                    label={label}
                    options={options()}
                    selected={state[field]}
                    {...(project && { search: projectSearch })}
                    disabled={view.locked || (project && view.projectUnavailable)}
                    onChoose={(value) => select(field, value)}
                />
            </label>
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
                        {loadingCloud.value ? "正在读取 ChatGPT 会话…" : "加载更多 ChatGPT 会话"}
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
        matchesRecovery,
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
