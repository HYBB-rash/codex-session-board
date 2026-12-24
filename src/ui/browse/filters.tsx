import { computed, nextTick, shallowReactive, shallowRef, type VNode } from "vue";
import type { CloudProject } from "../../extensions/cloud-directory.js";
import type { RecoveringSession } from "../../extensions/service.js";
import type { BoardSnapshot, CloudHistoryStatus } from "../controller";
import { type BoardSession, cloudSourceLabels } from "../session";
import type { MenuGroup } from "../shared/command-menu";
import { type Choice, Selection } from "../shared/selection";
import { boardAttention, dailyProject } from "./attention";
import { cloudProjectFilter, isCloudProjectFilter } from "./cloud-projects";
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

export type BoardFilterMemory = Map<
    string,
    {
        scope: typeof overview;
        recent: readonly string[];
        owner?: string | undefined;
    }
>;

const histories: Choice[] = [
    { id: "active", name: "活动会话" },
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
        matching: [] as BoardSession[],
        total: 0,
        locked: false,
        cloudEnabled: false,
        cloudActiveStatus: undefined as CloudHistoryStatus | undefined,
        recent: [] as readonly string[],
        attention: undefined as ReturnType<typeof boardAttention> | undefined,
    });
    const searchInput = shallowRef<HTMLInputElement>();
    const loadingCloud = shallowRef(false);
    let owner: string | undefined;
    let confirmedSnapshot: BoardSnapshot | undefined;
    let confirmedAttention: ReturnType<typeof boardAttention> | undefined;
    let catalogKey = "";
    let catalogOptions: Choice[] = [];

    function projectOptions(cloud: CloudProject[] = []) {
        const items = catalog.hostProjects("all");
        const key = JSON.stringify([items, cloud]);
        if (key === catalogKey) return catalogOptions;
        const options: Choice[] = [
            { id: "all", name: "全部会话" },
            { id: dailyProject, name: "日常会话" },
        ];
        options.push(
            ...projectChoices(
                items.map((item) => localProjectFacts(item)),
                ({ id }) => `project:${id}`,
            ),
        );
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
        if (selected) return projects;
        const prior = view.projects.find((option) => option.id === state.project);
        const projectingRemoval =
            confirmed !== snapshot &&
            confirmed.projectCatalog.items.some(({ id }) => `project:${id}` === state.project);
        const selectedHost = prior?.group?.id ?? owner;
        const sourceHost =
            state.host === "all" && selectedHost && selectedHost !== "local"
                ? catalog.hostCatalog(`host:${selectedHost}`)
                : remote;
        const local = state.host === "local" || selectedHost === "local";
        const unavailable = isCloudProjectFilter(state.project)
            ? Boolean(
                  snapshot.cloudLoading ||
                      snapshot.cloudIssues?.length ||
                      snapshot.cloudActiveStatus === "incomplete" ||
                      snapshot.cloudActiveStatus === "more",
              )
            : projectCatalogUnavailable(local, sourceHost, snapshot, memory !== undefined);
        const retained = missingProject(prior, projectingRemoval, Boolean(unavailable));
        if (retained) return [...projects, retained];
        state.project = "all";
        ports.announce("项目已移除，已返回全部会话。");
        return projects;
    }

    const includesCloud = () =>
        state.host === "all" && state.history === "active" && state.source !== "codex";
    const searching = () => state.search && Boolean(state.query.trim());
    const cloudSearch = () =>
        searching() &&
        includesCloud() &&
        (state.project === "all" ||
            state.project === dailyProject ||
            isCloudProjectFilter(state.project));

    function updateProjects(snapshot: BoardSnapshot, confirmed: BoardSnapshot) {
        if (snapshot.cloudEnabled === false && isCloudProjectFilter(state.project))
            state.project = "all";
        view.projects = resolveProject(
            projectOptions(snapshot.cloudEnabled === false ? [] : snapshot.cloudProjects),
            snapshot,
            confirmed,
            catalog.hostCatalog(state.host),
        );
        if (!selected.value?.disabled) owner = selected.value?.group?.id;
    }

    const selected = computed(() => view.projects.find((item) => item.id === state.project));
    function matchesProject(session: Pick<BoardSession, "id" | "projectId">) {
        if (state.project === "all") return true;
        if (state.project === dailyProject)
            return session.projectId === null && confirmedAttention?.daily.has(session.id);
        return Boolean(session.projectId) && `project:${session.projectId}` === state.project;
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
            "id" | "title" | "hostLabel" | "hostId" | "cloudSource" | "cloudProject" | "projectId"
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
        return (
            state.project !== dailyProject &&
            matchesProject(session) &&
            (!searching() || matchesSearch(session, state.query.trim().toLowerCase(), []))
        );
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
        view.matching = sessions.filter(
            (session) =>
                (state.source === "all" || state.source === (session.cloudSource ?? "codex")) &&
                matchesProject(session) &&
                (!searching() || matchesSearch(session, query, projectCatalog.items)),
        );
    }

    function update(snapshot: BoardSnapshot, confirmed = snapshot, stale = false) {
        if (confirmedSnapshot !== confirmed) {
            confirmedSnapshot = confirmed;
            confirmedAttention = boardAttention(confirmed);
        }
        view.attention = stale ? undefined : confirmedAttention;
        view.cloudEnabled = snapshot.cloudEnabled ?? snapshot.cloudIssues !== undefined;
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

    function selectProject(id: string) {
        if (ports.locked()) return;
        const choice = view.projects.find((item) => item.id === id && !item.disabled);
        if (!choice) return;
        if (id === "all") return showActiveSession();
        state.project = id;
        if (choice.group) visitProject(id, choice.group.id);
        else Object.assign(state, { host: "all", source: "all" });
        state.history = "active";
        state.query = "";
        state.search = false;
        ports.changed();
    }

    function visitProject(id: string, host: string) {
        const work = isCloudProjectFilter(id);
        view.recent = [id, ...view.recent.filter((key) => key !== id)].slice(0, 5);
        if (hostValue(host, host === "local") !== state.host || work) state.host = "all";
        if (state.source !== (work ? "work" : "codex")) state.source = "all";
    }

    function selectHost(id: string) {
        const group = selected.value?.group;
        if (id === "all") return;
        if (group && hostValue(group.id, group.id === "local") !== id) state.project = "all";
        if (state.source !== "codex") state.source = "all";
        if (id === "local") state.history = "active";
        ports.announce("");
    }

    function selectSource(value: string) {
        if (value === "all") return;
        if (value !== "codex") {
            state.host = "all";
            state.history = "active";
        }
        if (
            selected.value?.group &&
            value !== (isCloudProjectFilter(state.project) ? "work" : "codex")
        )
            state.project = "all";
    }

    function selectHistory(value: string) {
        if (value === "active") return;
        if (state.project === dailyProject || isCloudProjectFilter(state.project))
            state.project = "all";
        if (state.source !== "codex") state.source = "all";
    }

    const apply = { host: selectHost, source: selectSource, history: selectHistory };
    function selectField(field: keyof typeof apply, value: string) {
        if (ports.locked() || state[field] === value) return;
        state[field] = value;
        apply[field](value);
        ports.changed();
    }

    function group(field: keyof typeof apply, label: string, options: Choice[]): MenuGroup {
        return {
            id: `${field}-filter`,
            label,
            options,
            selected: state[field],
            choose(id) {
                if (options.some((option) => option.id === id && !option.disabled))
                    selectField(field, id);
            },
        };
    }

    async function toggle() {
        if (ports.locked()) return;
        const resetResults = searching();
        state.search = !state.search;
        if (!state.search) state.query = "";
        if (resetResults) ports.changed();
        await nextTick();
        if (state.search) searchInput.value?.focus();
        else root.querySelector<HTMLElement>("#filter-toggle")?.focus();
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
            <label class="filter-field" for={id}>
                {name}
                <Selection
                    id={id}
                    label={label}
                    options={options()}
                    selected={state[field]}
                    {...(project && { search: projectSearch })}
                    disabled={view.locked}
                    onChoose={(value) =>
                        field === "project" ? selectProject(value) : selectField(field, value)
                    }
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
                    {state.search ? "关闭搜索" : "搜索会话"}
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
                    hidden={!searching()}
                    class="count">{`匹配 ${view.matching.length} / ${partial ? "当前主机已读取" : "当前主机范围共"} ${view.total} 条`}</span>
            </>
        );
    }

    function showActiveSession() {
        if (ports.locked()) return;
        Object.assign(state, overview);
        ports.changed();
        root.querySelector<HTMLElement>("#project-filter")?.focus({ preventScroll: true });
    }

    return {
        component: BoardFilters,
        selectProject,
        selectedHost() {
            const group = selected.value?.group;
            if (!group || isCloudProjectFilter(state.project)) return state.host;
            return hostValue(group.id, group.id === "local");
        },
        filterGroups: () => [
            group("host", "主机", view.hosts),
            ...(view.cloudEnabled ? [group("source", "来源", sources)] : []),
        ],
        viewGroups: () => [group("history", "会话范围", histories)],
        searchInput,
        toggle,
        search(value: string) {
            if (!ports.locked() && state.search) {
                state.query = value;
                ports.changed();
            }
        },
        searchAllProjects() {
            if (ports.locked()) return;
            state.project = "all";
            ports.changed();
            searchInput.value?.focus();
        },
        loadingCloud,
        loadOlderCloudPage,
        cloudSearch,
        matchesRecovery,
        state,
        view,
        searching,
        update,
        updateLock,
        showActiveSession,
        restore(account: string) {
            const saved = memory?.get(account);
            if (!saved) return;
            Object.assign(state, saved.scope);
            owner = saved.owner;
            view.recent = saved.recent;
        },
        remember(account: string) {
            memory?.set(account, { scope: { ...state }, recent: view.recent, owner });
        },
    };
}

export type BoardFilters = ReturnType<typeof createBoardFilters>;
