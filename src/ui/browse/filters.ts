import { computed, nextTick, shallowReactive, shallowRef } from "vue";
import type { CloudProject } from "../../extensions/cloud-directory.js";
import { common } from "../../i18n/common";
import { searchTerms } from "../../i18n/core.js";
import { scopeText } from "../../i18n/scope.js";
import type { BoardSnapshot, CloudHistoryStatus } from "../controller";
import {
    type BoardSession,
    cloudSourceLabels,
    type SessionSummary,
    sessionSummaries,
} from "../session";
import type { MenuGroup } from "../shared/command-menu";
import type { Choice } from "../shared/selection";
import { boardAttention, dailyProject } from "./attention";
import { cloudProjectFilter, isCloudProjectFilter } from "./cloud-projects";
import { cloudProjectFacts, localProjectFacts, projectChoices } from "./project-choices";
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

const histories = (): Choice[] => [
    { id: "active", name: common("active") },
    { id: "cached", name: common("cached") },
];

const sources = (): Choice[] => [
    { id: "all", name: scopeText("allSources") },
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
    if (local)
        return (
            projectCatalog.error ||
            projectCatalog.cached ||
            projectCatalog.pending ||
            projectCatalog.incomplete ||
            !projectCatalog.loaded
        );
    if (remote) return remote.error || remote.cached || remote.pending || !remote.complete;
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
        projectUnavailable: false,
        matching: [] as BoardSession[],
        summaries: [] as SessionSummary[],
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
    let summaries: SessionSummary[] = [];
    let confirmedAttention: ReturnType<typeof boardAttention> | undefined;
    let catalogKey = "";
    let catalogOptions: Choice[] = [];

    function projectOptions(cloud: CloudProject[] = []) {
        const items = catalog.hostProjects("all");
        const key = JSON.stringify([items, cloud]);
        if (key === catalogKey) return catalogOptions;
        const options: Choice[] = [
            {
                id: "all",
                keywords: searchTerms(common.catalog.allSessions),
                get name() {
                    return common("allSessions");
                },
            },
            {
                id: dailyProject,
                keywords: searchTerms(common.catalog.daily),
                get name() {
                    return common("daily");
                },
            },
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

    let retainedHost: Choice | undefined;
    let retainedProject: Choice | undefined;

    function updateHosts() {
        const hosts: Choice[] = [
            {
                id: "all",
                get name() {
                    return scopeText("allHosts");
                },
            },
            ...catalog.hostOptions().map((host) => ({
                id: host.value,
                get name() {
                    const name = catalog.hostName(host);
                    return host.enabled === false ? scopeText("disconnected", { name }) : name;
                },
            })),
        ];
        const currentHost = hosts.find((option) => option.id === state.host);
        if (currentHost) retainedHost = currentHost;
        else {
            const id = state.host;
            const last = retainedHost?.id === id ? retainedHost : undefined;
            hosts.push({
                id,
                get name() {
                    return scopeText("removed", { name: last?.name ?? id });
                },
            });
        }
        view.hosts = hosts;
    }

    function missingProject(
        prior: Choice | undefined,
        projectingRemoval: boolean,
        unavailable: boolean,
    ) {
        if (!projectingRemoval && !unavailable) return undefined;
        return {
            ...prior,
            id: state.project,
            keywords: searchTerms(prior?.keywords, scopeText.catalog.unavailable),
            disabled: true,
            get name() {
                if (projectingRemoval) return prior?.name ?? common("project");
                return scopeText("unavailable", { name: prior?.name ?? scopeText("previous") });
            },
        };
    }

    function resolveProject(
        projects: Choice[],
        snapshot: BoardSnapshot,
        confirmed: BoardSnapshot,
        remote: HostCatalog | undefined,
    ) {
        const selected = projects.find((option) => option.id === state.project);
        view.projectUnavailable = false;
        if (selected) {
            retainedProject = selected;
            return projects;
        }
        const prior = retainedProject?.id === state.project ? retainedProject : undefined;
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
                      snapshot.cloudActiveStatus === "loading" ||
                      snapshot.cloudIssues?.length ||
                      snapshot.cloudActiveStatus === "incomplete" ||
                      snapshot.cloudActiveStatus === "more",
              )
            : projectCatalogUnavailable(local, sourceHost, snapshot, memory !== undefined);
        const retained = missingProject(prior, projectingRemoval, Boolean(unavailable));
        if (retained) {
            view.projectUnavailable = !projectingRemoval;
            return [...projects, retained];
        }
        state.project = "all";
        ports.announce(() => scopeText("deleted"));
        return projects;
    }

    const includesCloud = () =>
        state.host === "all" && state.history === "active" && state.source !== "codex";
    const searching = () => state.search && Boolean(state.query.trim());
    const includesWork = () =>
        includesCloud() &&
        (state.project === "all" ||
            state.project === dailyProject ||
            isCloudProjectFilter(state.project));
    const cloudSearch = () => searching() && includesWork();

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
            item?.label,
            ...(item?.paths ?? []),
        ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(query);
    }

    function summaryInScope(session: SessionSummary) {
        return (
            state.history === "active" &&
            (state.host === "all" ||
                (!session.cloudSource &&
                    state.host === hostValue(session.hostId, session.hostId === "local")))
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
        const entries = summaries.filter(summaryInScope);
        view.total = sessions.length + entries.length;
        const query = state.query.trim().toLowerCase();
        const matches = (session: BoardSession | SessionSummary) =>
            (state.source === "all" || state.source === (session.cloudSource ?? "codex")) &&
            matchesProject(session) &&
            (!searching() || matchesSearch(session, query, projectCatalog.items));
        view.matching = sessions.filter(matches);
        view.summaries = state.project === dailyProject ? [] : entries.filter(matches);
    }

    function update(snapshot: BoardSnapshot, confirmed = snapshot, stale = false) {
        if (confirmedSnapshot !== confirmed) {
            confirmedSnapshot = confirmed;
            summaries = sessionSummaries(confirmed);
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
        if (id === state.project) return;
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

    function showActiveSession() {
        if (ports.locked()) return;
        Object.assign(state, overview);
        ports.changed();
        root.getElementById("project-filter")?.focus();
    }

    function clearRestriction(kind: "search" | "filters" | "history") {
        if (ports.locked()) return;
        if (kind === "search") state.query = "";
        if (kind === "filters") Object.assign(state, { host: "all", source: "all" });
        if (kind === "history") state.history = "active";
        ports.changed();
        const target = { search: "search", filters: "filters-open", history: "view-open" };
        root.getElementById(target[kind])?.focus();
    }

    return {
        selectProject,
        selectedHost() {
            const group = selected.value?.group;
            if (!group || isCloudProjectFilter(state.project)) return state.host;
            return hostValue(group.id, group.id === "local");
        },
        selectedHostLabel: () =>
            selected.value?.group?.name ??
            view.hosts.find((item) => item.id === state.host)?.name ??
            scopeText("allHosts"),
        filterGroups: () => [
            group("host", common("host"), view.hosts),
            ...(view.cloudEnabled ? [group("source", scopeText("source"), sources())] : []),
        ],
        viewGroups: () => [group("history", common("sessionScope"), histories())],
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
        includesWork,
        includesCodex: () =>
            (state.source === "all" || state.source === "codex") &&
            !isCloudProjectFilter(state.project),
        clearRestriction,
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
