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
    ProjectSubmission,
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

function isProjectWrite(action: ProjectIntent["action"]): action is ProjectWriteAction {
    return action !== "link" && action !== "mirror";
}

function projectError(message: string, name = "ProjectConflict") {
    return Object.assign(new Error(message), { name });
}

function isProjectConflict(error: unknown, intent: ProjectIntent) {
    if (!(error instanceof Error)) return false;
    return (
        error.name === "ProjectConflict" ||
        (error.name === "ProjectConsentCancelled" && intent.action !== "mirror")
    );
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

function matchesProject(actual: ProjectChange | null, expected: ProjectChange | null) {
    if (!actual || !expected) return actual === expected;
    return actual.name === expected.name && sameRoots(actual.roots, expected.roots);
}

function sameProject(actual: ProjectValue | null, expected: ProjectValue | null) {
    return actual?.id === expected?.id && matchesProject(actual, expected);
}

function sameNative(actual: NativeProjectValue | null, expected: NativeProjectValue | null) {
    return actual?.hostId === expected?.hostId && sameProject(actual, expected);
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

function requireText(value: string | undefined, message: string) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || text.includes("\0")) throw projectError(message);
    return text;
}

function changeFor(input: ProjectSubmission, before: ProjectValue | null): ProjectChange | null {
    if (input.action === "remove") return null;
    const name =
        input.action === "rename" || !before
            ? requireText(input.name, "请填写项目名称")
            : before.name;
    if (input.action !== "create" && input.action !== "changeDirectory" && before)
        return { name, roots: before.roots };
    const path = typeof input.path === "string" ? input.path : "";
    if (!path || path.includes("\0")) throw projectError("请选择主机上已有的目录");
    if (!path.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(path))
        throw projectError("工作目录必须是目标主机上的绝对路径");
    const roots = [normalizedPath(path), ...(before?.roots.slice(1) ?? [])];
    if (new Set(roots.map(normalizedPath)).size !== roots.length)
        throw projectError("该工作目录已登记在这个项目中");
    return { name, roots };
}

function persistIntent(journal: ProjectJournal, intent: ProjectIntent): ProjectJournal {
    const intents = journal.intents.filter((entry) => entry.id !== intent.id);
    return {
        ...journal,
        intents: [
            ...intents.filter((entry) => entry.done).slice(-63),
            ...intents.filter((entry) => !entry.done),
            intent,
        ],
    };
}

function sameIntent(subject: ProjectIntent, other: ProjectIntent) {
    if (subject.key === other.key) return true;
    if (!subject.after || !other.after) return false;
    return subject.hostId === other.hostId && sameRoots(subject.after.roots, other.after.roots);
}

function intendedKey(host: ProjectHost, intent: ProjectIntent) {
    return intent.targetAfter ? host.key(intent.targetAfter.id) : intent.key;
}

function tracksBinding(host: ProjectHost, binding: ProjectBinding) {
    return (
        host.connected &&
        host.complete &&
        host.acceptsNativeHost(binding.native.hostId) &&
        host.key(binding.target.id) === binding.key
    );
}

function needsNativeConsent(intent: ProjectIntent, previous: NativeProjectValue) {
    const desired = desiredNativeProject(intent);
    return desired !== null && !sameRoots(desired.roots, previous.roots);
}

function repeatResult(intent: ProjectIntent) {
    return (
        intent.done ??
        ({ state: "pending", message: "已有操作待核对", projectId: intent.key } as const)
    );
}

function canContinue(input: ProjectSubmission, intent: ProjectIntent) {
    return input.action === "continue" && !intent.done;
}

function selectedNative(
    host: ProjectHost,
    project: ProjectValue,
    candidates: NativeProjectValue[],
    nativeId: string | undefined,
) {
    const matches = findCandidates(host, project, candidates).filter(
        (entry) => entry.hostId === host.id || host.nativeHostAvailable?.(entry.hostId),
    );
    const selected = nativeId
        ? matches.find(({ id }) => id === nativeId)
        : matches.length === 1
          ? matches[0]
          : undefined;
    if (!selected && (nativeId || matches.length)) throw projectError("请确认要关联的原生项目");
    return selected ?? null;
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

function settle(journal: ProjectJournal, intent: ProjectIntent, host: ProjectHost): ProjectJournal {
    const target = intent.targetAfter;
    const native = intent.nativeAfter;
    const key = intendedKey(host, intent);
    const nativeHost = native?.hostId ?? intent.nativeBefore?.hostId;
    const bindings = journal.bindings.filter(
        (entry) =>
            entry.native.hostId !== nativeHost || (entry.key !== key && entry.key !== intent.key),
    );
    if (!host.local && target && native) bindings.push({ key, target, native });
    const done = { state: "applied", projectId: key } as const;
    return persistIntent({ ...journal, bindings }, { ...intent, done });
}

export function createProjectManagement(ports: ProjectPorts) {
    let tail: Promise<unknown> = Promise.resolve();
    let observation: Promise<void> | undefined;
    const consents = new Map<string, RemovalConsent>();

    function serial<Result>(work: () => Promise<Result>): Promise<Result> {
        const run = tail.then(work, work);
        tail = run.catch(() => undefined);
        return run;
    }

    async function save(scope: string, journal: ProjectJournal) {
        if (scope !== (await ports.scope())) throw projectError("Codex 账号已变更");
        const next = { ...journal, revision: journal.revision + 1 };
        await ports.store(scope, next);
        return next;
    }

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

    async function requireConsent(
        input: ProjectSubmission,
        scope: string,
        key: string,
        hostId: string,
        projectId: string,
    ) {
        const consent = consents.get(key);
        if (
            !consent ||
            consent.scope !== scope ||
            consent.projectId !== key ||
            consent.revision !== input.revision ||
            consent.token !== input.token
        )
            throw projectError("请重新确认移除项目");
        consents.delete(key);
        const current = await ports.usage(hostId, projectId);
        if (current.active !== consent.active || current.archived !== consent.archived)
            throw projectError("会话归属数量已变更，请重新确认移除");
    }

    async function prepareCreate(input: ProjectSubmission, catalog: NativeProjectCatalog) {
        const host = ports.hosts().find(({ id }) => id === input.hostId);
        if (!host?.writable || !host.complete || !host.connected)
            throw projectError("目标主机尚未确认可以新建项目");
        if (!catalog.capabilities.get(host.id)?.canCreate)
            throw projectError("当前桌面版本未提供原生项目新建");
        if (!host.local && !(await ports.target.supportsWrite(host.id, "create")))
            throw projectError(unverifiedProjectWrite);
        const native = catalog.entries;
        const after = changeFor(input, null);
        if (!after?.roots[0]) throw projectError("请选择主机上已有的目录");
        await ports.target.validateDirectory(host.id, after.roots[0]);
        const existing = await ports.target.list(host.id);
        if (
            [...existing, ...native.filter((value) => host.acceptsNativeHost(value.hostId))].some(
                ({ roots }) => roots.some((root) => after.roots.includes(normalizedPath(root))),
            )
        )
            throw projectError("该目录已有项目登记，请使用现有项目");
        return {
            id: input.operationId,
            action: "create" as const,
            hostId: host.id,
            key: `pending:${input.operationId}`,
            nativeBefore: null,
            targetBefore: null,
            after,
        };
    }

    async function prepareExisting(
        input: ProjectSubmission,
        journal: ProjectJournal,
        catalog: NativeProjectCatalog,
        scope: string,
    ): Promise<ProjectIntent> {
        const { host, project } = sourceFor(input.projectId, input.hostId);
        const item = itemFor(host, project, journal, catalog, await supportedWrites(host));
        if (
            input.action === "create" ||
            input.action === "continue" ||
            !item.actions.includes(input.action) ||
            item.revision !== input.revision
        )
            throw projectError("项目或可用动作已变更，请刷新");
        const target = await ports.target.read(host.id, project.id);
        if (!sameProject(target, project)) throw projectError("目标项目已变更，请刷新");
        const native = catalog.entries;
        const bound = findBound(native, usableBinding(host, journal.bindings, item.id));
        const after = changeFor(input, project);
        if (input.action === "changeDirectory" && after)
            await checkChangedDirectory(host, project, after, native);
        if (input.action === "remove")
            await requireConsent(input, scope, item.id, host.id, project.id);
        return {
            id: input.operationId,
            action: input.action,
            hostId: host.id,
            key: item.id,
            nativeBefore: bound ?? selectedNative(host, project, native, input.nativeId),
            targetBefore: project,
            after,
        };
    }

    async function checkChangedDirectory(
        host: ProjectHost,
        project: ProjectValue,
        after: ProjectChange,
        native: NativeProjectValue[],
    ) {
        const path = normalizedPath(after.roots[0] ?? "");
        if (normalizedPath(project.roots[0] ?? "") === path) return;
        await ports.target.validateDirectory(host.id, path);
        const targets = await ports.target.list(host.id);
        const nativeMatches = findCandidates(host, project, native);
        if (
            targets.some(
                ({ id, roots }) =>
                    id !== project.id && roots.some((root) => normalizedPath(root) === path),
            ) ||
            native.some(
                (entry) =>
                    host.acceptsNativeHost(entry.hostId) &&
                    !nativeMatches.some(({ id }) => id === entry.id) &&
                    entry.roots.some((root) => normalizedPath(root) === path),
            )
        )
            throw projectError("该目录已有项目登记，请选择其他目录");
    }

    function nativeMatch(intent: ProjectIntent, native: NativeProjectValue[]) {
        const previous = intent.nativeAfter ?? intent.nativeBefore;
        if (previous)
            return (
                native.find(({ hostId, id }) => hostId === previous.hostId && id === previous.id) ??
                null
            );
        const desired = desiredNativeProject(intent);
        const candidates = native.filter(
            ({ hostId, roots }) =>
                hostId === intent.hostId && desired && sameRoots(roots, desired.roots),
        );
        if (candidates.length > 1) throw projectError("原生目录出现多个相同路径的项目");
        return candidates[0] ?? null;
    }

    async function confirmNative(intent: ProjectIntent) {
        const desired = desiredNativeProject(intent);
        const current = nativeMatch(intent, (await ports.native.catalog()).entries);
        if (matchesProject(current, desired) && (intent.nativeBefore || intent.nativeAttempted))
            return current;
        if (!sameNative(current, intent.nativeBefore))
            throw projectError("原生项目目录已变更，请核对两侧记录");
        const receipt = await ports.native.write(intent);
        const observed = nativeMatch(
            { ...intent, nativeAfter: receipt },
            (await ports.native.catalog()).entries,
        );
        if (desired && !receipt && sameNative(observed, intent.nativeBefore))
            throw projectError("目录授权未完成，项目没有保存", "ProjectConsentCancelled");
        if (!matchesProject(observed, desired)) throw new Error("尚未确认原生目录变更");
        return observed;
    }

    async function observeTarget(host: ProjectHost, intent: ProjectIntent) {
        const id = intent.targetAfter?.id ?? intent.targetBefore?.id ?? intent.targetId;
        if (id) return ports.target.read(host.id, id);
        if (!host.local || !intent.after) return null;
        const listed = await ports.target.list(host.id);
        const matches = listed.filter((project) => matchesProject(project, intent.after));
        if (matches.length > 1) throw projectError("目标主机出现多个同名同目录项目");
        return matches[0] ?? null;
    }

    async function confirmTarget(host: ProjectHost, intent: ProjectIntent) {
        const actual = await observeTarget(host, intent);
        if (matchesProject(actual, intent.after)) return actual;
        if (host.local || intent.action === "link" || intent.action === "mirror")
            throw new Error("尚未确认目标项目变更");
        if (!sameProject(actual, intent.targetBefore))
            throw projectError("目标项目已由其他窗口修改，请重新确认");
        const sent = await ports.target.write(host.id, intent);
        const read = await observeTarget(host, { ...intent, targetAfter: sent });
        if (!matchesProject(read, intent.after)) throw new Error("尚未确认目标项目变更");
        return read;
    }

    function intentHost(intent: ProjectIntent, allowReadOnly = false) {
        const id = intent.targetAfter?.id ?? intent.targetBefore?.id ?? intent.targetId;
        const nativeOnly = allowReadOnly || intent.action === "link" || intent.action === "mirror";
        return ports
            .hosts()
            .find(
                (host) =>
                    host.connected &&
                    host.complete &&
                    (host.writable || nativeOnly) &&
                    (host.id === intent.hostId || (id && host.key(id) === intent.key)),
            );
    }

    async function assertTargetExpectation(host: ProjectHost, intent: ProjectIntent) {
        const actual = await observeTarget(host, intent);
        const intended =
            intent.action === "link" || intent.action === "mirror"
                ? intent.targetBefore
                : intent.after;
        if (!sameProject(actual, intent.targetBefore) && !matchesProject(actual, intended))
            throw projectError("目标项目已变更，请重新确认");
    }

    async function assertWriteSupport(host: ProjectHost, intent: ProjectIntent) {
        const action = intent.action;
        if (
            !host.local &&
            isProjectWrite(action) &&
            !(await ports.target.supportsWrite(host.id, action))
        )
            throw new Error(unverifiedProjectWrite);
    }

    async function apply(scope: string, journal: ProjectJournal, intent: ProjectIntent) {
        const host = intentHost(intent);
        if (!host) return { state: "pending", message: "请重新连接项目所属主机" } as const;
        try {
            await assertWriteSupport(host, intent);
            await assertTargetExpectation(host, intent);
            journal = await save(
                scope,
                persistIntent(journal, { ...intent, nativeAttempted: true }),
            );
            const nativeAfter = await confirmNative(intent);
            intent = { ...intent, nativeAttempted: true, nativeAfter };
            journal = await save(scope, persistIntent(journal, intent));
            const targetAfter = await confirmTarget(host, intent);
            await save(scope, settle(journal, { ...intent, targetAfter }, host));
            return {
                state: "applied",
                projectId: intendedKey(host, { ...intent, targetAfter }),
            } as const;
        } catch (error) {
            const conflict = isProjectConflict(error, intent);
            const result = {
                state: conflict ? ("conflict" as const) : ("pending" as const),
                message: error instanceof Error ? error.message : String(error),
                projectId: intent.key,
            };
            if (conflict) await save(scope, persistIntent(journal, { ...intent, done: result }));
            return result;
        } finally {
            ports.changed();
        }
    }

    async function verifyOutstanding(
        scope: string,
        journal: ProjectJournal,
        intent: ProjectIntent,
    ) {
        if (intent.done || !intent.nativeAttempted) return;
        const host = intentHost(intent, true);
        if (!host) return;
        if (!host.local && intent.action === "create" && !intent.targetAfter) return;
        const native = nativeMatch(intent, (await ports.native.catalog()).entries);
        const actual = await observeTarget(host, intent);
        if (
            matchesProject(native, desiredNativeProject(intent)) &&
            matchesProject(actual, intent.after)
        ) {
            await save(
                scope,
                settle(journal, { ...intent, nativeAfter: native, targetAfter: actual }, host),
            );
            ports.changed();
        } else if (
            host.local &&
            intent.action === "remove" &&
            intent.nativeAfter === null &&
            sameNative(native, intent.nativeBefore) &&
            sameProject(actual, intent.targetBefore)
        ) {
            const done = { state: "conflict", message: "已在 Codex 原生目录撤销移除" } as const;
            await save(scope, persistIntent(journal, { ...intent, done }));
            ports.changed();
        }
    }

    async function submit(input: ProjectSubmission) {
        if (!ports.enabled()) throw projectError("当前配置尚未启用项目管理");
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.operationId))
            throw projectError("项目操作 ID 无效");
        const scope = await ports.scope();
        let journal = await ports.load(scope);
        const previous = journal.intents.find(({ id }) => id === input.operationId);
        if (previous)
            return canContinue(input, previous)
                ? apply(scope, journal, previous)
                : repeatResult(previous);
        if (input.action === "continue") throw projectError("操作已变更，请刷新");
        const native = await ports.native.catalog();
        const intent =
            input.action === "create"
                ? await prepareCreate(input, native)
                : await prepareExisting(input, journal, native, scope);
        if (journal.intents.some((entry) => !entry.done && sameIntent(entry, intent)))
            throw projectError("该项目或目录已有操作待核对");
        journal = await save(scope, persistIntent(journal, intent));
        return apply(scope, journal, intent);
    }

    async function mirrorBinding(scope: string, journal: ProjectJournal, binding: ProjectBinding) {
        if (journal.intents.some((intent) => !intent.done && intent.key === binding.key)) return;
        const host = ports.hosts().find((entry) => tracksBinding(entry, binding));
        if (!host) return;
        const current = host.projects.find(({ id }) => id === binding.target.id);
        if (current && sameProject(current, binding.target)) return;
        const actual = await ports.target.read(host.id, binding.target.id);
        if (!sameProject(actual, current ?? null)) return;
        const native = findBound((await ports.native.catalog()).entries, binding) ?? null;
        if (!sameNative(native, binding.native)) return;
        const intent: ProjectIntent = {
            id: crypto.randomUUID(),
            key: binding.key,
            action: "mirror",
            hostId: host.id,
            nativeBefore: binding.native,
            targetBefore: actual,
            targetId: binding.target.id,
            after: actual,
        };
        const next = await save(scope, persistIntent(journal, intent));
        if (!needsNativeConsent(intent, binding.native)) await apply(scope, next, intent);
    }

    async function observe() {
        if (!ports.enabled()) return;
        const scope = await ports.scope();
        const { bindings, intents } = await ports.load(scope);
        for (const intent of intents.filter((entry) => !entry.done))
            await verifyOutstanding(scope, await ports.load(scope), intent);
        for (const binding of bindings)
            await mirrorBinding(scope, await ports.load(scope), binding);
    }

    return {
        readCatalog,
        removalPreview,
        submit: (input: ProjectSubmission) => serial(() => submit(input)),
        observe: () => {
            observation ??= serial(observe).finally(() => {
                observation = undefined;
            });
            return observation;
        },
    };
}
