import type {
    ManagedProject,
    ManagedProjects,
    NativeProjectCapabilities,
    NativeProjectCatalog,
    NativeProjectValue,
    ProjectBinding,
    ProjectChange,
    ProjectIntent,
    ProjectJournal,
    ProjectRemovalPreview,
    ProjectValue,
    ProjectWriteAction,
} from "./project-management-types.js";

export interface ProjectHost {
    id: string;
    label: string;
    local: boolean;
    connected: boolean;
    complete: boolean;
    writable: boolean;
    acceptsNativeHost(hostId: string): boolean;
    nativeHostAvailable?(hostId: string): boolean;
    key(projectId: string): string;
    projects: ProjectValue[];
}

interface ProjectPorts {
    enabled(): boolean;
    scope(): Promise<string>;
    hosts(): ProjectHost[];
    load(scope: string): Promise<ProjectJournal>;
    store(scope: string, journal: ProjectJournal): Promise<void>;
    target: {
        supportsWrite(hostId: string, action: ProjectWriteAction): Promise<boolean>;
        validateDirectory(hostId: string, path: string): Promise<void>;
        list(hostId: string): Promise<ProjectValue[]>;
        read(hostId: string, id: string): Promise<ProjectValue | null>;
        write(hostId: string, intent: ProjectIntent): Promise<ProjectValue | null>;
    };
    native: {
        catalog(): Promise<NativeProjectCatalog>;
        write(intent: ProjectIntent): Promise<NativeProjectValue | null>;
    };
    usage(hostId: string, id: string): Promise<Pick<ProjectRemovalPreview, "active" | "archived">>;
    changed(): void;
}

interface RemovalConsent extends ProjectRemovalPreview {
    scope: string;
    projectId: string;
    revision: string;
}

const writeActions: readonly ProjectWriteAction[] = [
    "create",
    "rename",
    "changeDirectory",
    "remove",
];

const unverifiedProjectWrite = "当前 SSH 连接尚未确认支持项目写入";

function projectError(message: string, name = "ProjectConflict") {
    return Object.assign(new Error(message), { name });
}

function normalizedPath(path: string) {
    return path.replace(/\/+$/, "") || "/";
}

function sameRoots(left: string[], right: string[]) {
    return (
        left.length === right.length &&
        left.every((root, index) => normalizedPath(root) === normalizedPath(right[index] ?? ""))
    );
}

function revisionOf(project: ProjectValue, native: NativeProjectValue | null) {
    return JSON.stringify([project.id, project.name, project.roots, native]);
}

function findCandidates(host: ProjectHost, project: ProjectValue, native: NativeProjectValue[]) {
    const eligible = native.filter((entry) => host.acceptsNativeHost(entry.hostId));
    const direct = eligible.filter((entry) => entry.id === project.id);
    if (direct.length) return direct;
    return eligible.filter((entry) =>
        host.local
            ? sameRoots(entry.roots, project.roots)
            : project.roots.some((root) => sameRoots(entry.roots, [root])),
    );
}

function findBound(native: NativeProjectValue[], binding: ProjectBinding | undefined) {
    return native.find(
        (entry) => entry.id === binding?.native.id && entry.hostId === binding.native.hostId,
    );
}

function usableBinding(host: ProjectHost, bindings: ProjectBinding[], key: string) {
    const associated = bindings.filter(
        ({ key: id, native }) => id === key && host.acceptsNativeHost(native.hostId),
    );
    return (
        associated.find(({ native }) => native.hostId === host.id) ??
        associated.find(({ native }) => host.nativeHostAvailable?.(native.hostId))
    );
}

function ownedEntry(journal: ProjectJournal, key: string, native: NativeProjectValue) {
    return journal.bindings.some(
        (binding) =>
            binding.key !== key &&
            binding.native.id === native.id &&
            binding.native.hostId === native.hostId,
    );
}

function itemActions(
    host: ProjectHost,
    ready: boolean,
    project: ProjectValue,
    entry: NativeProjectValue | null | undefined,
    pending: boolean,
    capabilities: NativeProjectCapabilities | undefined,
    supported: ReadonlySet<ProjectWriteAction>,
): ManagedProject["actions"] {
    if (!ready) return [];
    if (pending) return ["continue"];
    if (!entry)
        return !host.local && project.roots.length && capabilities?.canCreate ? ["link"] : [];
    if (!host.writable) return [];
    return writeActions.filter((action): action is Exclude<ProjectWriteAction, "create"> => {
        if (action === "create" || !supported.has(action)) return false;
        if (action === "remove") return capabilities?.canRemove === true;
        return (
            capabilities?.canEdit === true &&
            (action === "rename" || host.local || project.roots.length === 1)
        );
    });
}

function nativeStatus(
    pending: boolean,
    entry: NativeProjectValue | null | undefined,
    candidates: number,
): ManagedProject["native"] {
    if (pending) return "pending";
    if (entry) return "linked";
    return candidates > 1 ? "ambiguous" : "unlinked";
}

function itemFor(
    host: ProjectHost,
    project: ProjectValue,
    journal: ProjectJournal,
    catalog: NativeProjectCatalog | null,
    supported: ReadonlySet<ProjectWriteAction>,
): ManagedProject {
    const id = host.key(project.id);
    const binding = usableBinding(host, journal.bindings, id);
    const intent = journal.intents.find(
        (entry) =>
            !entry.done &&
            (entry.key === id ||
                (entry.hostId === host.id && entry.targetBefore?.id === project.id)),
    );
    const native = catalog?.entries ?? [];
    const candidates = findCandidates(host, project, native);
    const entry =
        findBound(native, binding) ??
        (host.local && candidates.length === 1 ? candidates[0] : null);
    const occupied = candidates.some((candidate) => ownedEntry(journal, id, candidate));
    const ready = host.connected && host.complete && catalog !== null && !occupied;
    const capabilities = catalog?.capabilities.get(entry?.hostId ?? host.id);
    const actions = itemActions(
        host,
        ready,
        project,
        entry,
        Boolean(intent),
        capabilities,
        supported,
    );
    return {
        id,
        hostId: host.id,
        name: project.name,
        roots: project.roots,
        revision: revisionOf(project, entry || null),
        actions,
        native: nativeStatus(Boolean(intent), entry, candidates.length),
        ...(candidates.length > 1 && {
            candidates: candidates.map(({ id, name, roots }) => ({
                id,
                name,
                path: roots.join("、"),
            })),
        }),
        ...(intent && { operationId: intent.id, message: "同步待确认" }),
        ...(!intent && !host.writable && { message: "项目写入需要连接到同一数据源的 SSH" }),
        ...(occupied && { message: "该原生目录已关联到其他项目" }),
    };
}

function pendingItems(journal: ProjectJournal, hosts: ProjectHost[], items: ManagedProject[]) {
    return journal.intents.flatMap((intent): ManagedProject[] => {
        if (intent.done || items.some((item) => item.operationId === intent.id)) return [];
        const host = hosts.find(
            (candidate) =>
                candidate.id === intent.hostId || candidate.acceptsNativeHost(intent.hostId),
        );
        if (!host) return [];
        const project = intent.targetBefore ?? intent.targetAfter ?? intent.after;
        if (!project) return [];
        return [
            {
                id: intent.key,
                hostId: host.id,
                name: project.name,
                roots: project.roots,
                revision: "",
                actions: host.connected ? ["continue"] : [],
                native: "pending",
                message: "同步待确认",
                operationId: intent.id,
            },
        ];
    });
}

function unresolvedBindings(
    journal: ProjectJournal,
    hosts: ProjectHost[],
    items: ManagedProject[],
    catalog: NativeProjectCatalog | null,
) {
    const represented = new Set(items.map(({ id }) => id));
    const entries = catalog?.entries ?? [];
    const unresolved: ManagedProject[] = [];
    for (const binding of journal.bindings) {
        if (represented.has(binding.key) || !findBound(entries, binding)) continue;
        const host = hosts.find((candidate) => candidate.key(binding.target.id) === binding.key);
        if (!host) continue;
        unresolved.push({
            id: binding.key,
            hostId: host.id,
            name: binding.target.name,
            roots: binding.target.roots,
            revision: "",
            actions: [],
            native: "pending",
            message: "远端项目或原生入口待核对，已保留原生登记",
        });
        represented.add(binding.key);
    }
    return unresolved;
}

export function desiredNativeProject(intent: ProjectIntent): ProjectChange | null {
    if (!intent.after || intent.hostId === "local" || intent.after.roots.length === 1)
        return intent.after;
    const existing = intent.nativeBefore?.roots;
    const root =
        existing?.find((value) => intent.after?.roots.some((next) => sameRoots([next], [value]))) ??
        intent.after.roots[0];
    return root ? { name: intent.after.name, roots: [root] } : null;
}

export function createProjectManagement(ports: ProjectPorts) {
    const consents = new Map<string, RemovalConsent>();

    async function supportedWrites(host: ProjectHost): Promise<Set<ProjectWriteAction>> {
        if (!host.connected || !host.complete || !host.writable) return new Set();
        if (host.local) return new Set(writeActions);
        const checks = await Promise.all(
            writeActions.map(async (action) =>
                (await ports.target.supportsWrite(host.id, action).catch(() => false))
                    ? [action]
                    : [],
            ),
        );
        return new Set(checks.flat());
    }

    async function readCatalog(): Promise<ManagedProjects> {
        const enabled = ports.enabled();
        const hosts = ports.hosts();
        if (!enabled) return { enabled, hosts: [], items: [] };
        const scope = await ports.scope();
        const [journal, native, supported] = await Promise.all([
            ports.load(scope),
            ports.native.catalog().catch(() => null),
            Promise.all(
                hosts.map(async (host) => [host.id, await supportedWrites(host)] as const),
            ).then((entries) => new Map(entries)),
        ]);
        if (scope !== (await ports.scope())) throw projectError("Codex 账号已变更");
        const items = hosts.flatMap((host) =>
            host.projects.map((project) =>
                itemFor(host, project, journal, native, supported.get(host.id) ?? new Set()),
            ),
        );
        items.push(...pendingItems(journal, hosts, items));
        items.push(...unresolvedBindings(journal, hosts, items, native));
        return {
            enabled,
            hosts: hosts.map(({ id, label, writable, local, connected, complete }) => ({
                id,
                label,
                canCreate:
                    writable &&
                    connected &&
                    complete &&
                    supported.get(id)?.has("create") === true &&
                    native?.capabilities.get(id)?.canCreate === true,
                ...(!writable && { reason: "项目写入需要连接到同一数据源的 SSH" }),
                ...(!local &&
                    writable &&
                    supported.get(id)?.size !== writeActions.length && {
                        reason: unverifiedProjectWrite,
                    }),
                ...(native === null && { reason: "当前窗口的原生项目目录不可用" }),
            })),
            items,
        };
    }

    function sourceFor(key: string | undefined, hostId?: string) {
        for (const host of ports.hosts()) {
            const project = host.projects.find((value) => host.key(value.id) === key);
            if (project && (!hostId || hostId === host.id)) return { host, project };
        }
        throw projectError("项目列表已变更，请刷新后重试");
    }

    async function removalPreview(key: string, revision: string): Promise<ProjectRemovalPreview> {
        const scope = await ports.scope();
        const item = (await readCatalog()).items.find(({ id }) => id === key);
        if (!item?.actions.includes("remove") || item.revision !== revision)
            throw projectError("项目已变更，请刷新并重新确认移除");
        const { host, project } = sourceFor(key);
        const counts = await ports.usage(host.id, project.id);
        const token = crypto.randomUUID();
        consents.set(key, { scope, projectId: key, revision, token, ...counts });
        return { ...counts, token };
    }

    return { readCatalog, removalPreview };
}
