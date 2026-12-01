import {
    finalAnswer,
    type Phase,
    phaseIsFromTurn,
    projectedTitle,
    runtimePhase,
    turnInput,
} from "./activity.js";
import {
    type ArchiveItem,
    type ArchiveMove,
    ArchivePreconditionError,
    ArchiveReadUnavailable,
    type ArchiveRestore,
    type ArchiveTarget,
    archiveHistory,
    type BoardLedger,
    createArchive,
    emptyLedger,
    NewInputError,
    type SortPreference,
} from "./archive.js";
import { archiveMigrationDecision, canRollbackArchiveMove } from "./archive-migration.js";
import {
    cardId,
    cardThread,
    type DesktopConnection,
    type HostConnection,
    type HostId,
    type HostProject,
    hostManagementError,
    interactiveThread,
    isDefiniteNativeWriteFailure,
    type LogicalSectionId,
    localHostId,
    hostId as nativeHostId,
    nativeRequestTimeoutMs,
    requireManagedHost,
    type SidebarContext,
    type Thread,
    type ThreadId,
    type Turn,
} from "./desktop/connection.js";
import { type DraftInput, type DraftRecord, stageDraft, unresolvedDrafts } from "./drafts.js";
import {
    type BoardState,
    labels,
    migratedState,
    oldArchiveSection,
    type Placement,
    placement,
    presentState,
    sectionBindings,
    sectionFor,
    visibleStates,
} from "./placement.js";
import { previewReply } from "./preview.js";
import {
    isRemoteControl,
    type ProjectIdentityEvidence,
    type ProjectRouteAlias,
    projectRouteAliases,
} from "./project-identity.js";
import { createProjectManagement, type ProjectHost } from "./project-management.js";
import type { ProjectJournal, ProjectSubmission } from "./project-management-types.js";
import { createProjectRegistries, toProjectValue } from "./project-registry.js";
import type {
    CardRecord,
    LegacyCachedCard,
    LoadedBoardRecords,
    PhaseIntent,
    RecordChange,
    RecordWrite,
    TitleResolution,
} from "./records.js";
import { type BoardSettings, defaults } from "./settings.js";
import {
    createSideChatObserver,
    emptySideChatActivity,
    type SideChatActivity,
} from "./side-chat.js";
import { type ArchiveClaim, createTaskStore, isTaskConflict } from "./task-store.js";
import { type CachedTodo, createTodoService } from "./todo/service.js";
import type { TodoStoreTarget } from "./todo/store.js";
import type { TodoDeleteRequest, TodoOpenRequest, TodoRecord, TodoTarget } from "./todo/types.js";

interface BoardPorts {
    load(account: string): Promise<LoadedBoardRecords>;
    save(update: RecordWrite): Promise<void>;
    preparePhase(update: PhaseIntent): Promise<boolean>;
    settleTitle(resolution: TitleResolution): Promise<boolean>;
    loadLedger(account: string): Promise<BoardLedger>;
    writeLedger(account: string, ledger: BoardLedger): Promise<void>;
    projectJournal?(account: string, value?: ProjectJournal): Promise<unknown>;
    settings(account: string): Promise<BoardSettings>;
    titleEpoch(account: string): Promise<number>;
    closePage(): void;
    authority(account: string | undefined): void;
    updateStatus(start: boolean): Promise<unknown>;
    loadTaskCache?(account: string): Promise<Card[]>;
    saveTaskCache?(account: string, cards: Card[]): Promise<void>;
    loadTodoCache?(account: string): Promise<CachedTodo[]>;
    saveTodoCache?(account: string, cards: CachedTodo[]): Promise<void>;
    proof(stage: string, detail: Record<string, unknown>): void;
}

interface HostSnapshot {
    active: Map<ThreadId, Thread>;
    archived: Map<ThreadId, Thread>;
    currentActive: Set<ThreadId>;
    currentArchived: Set<ThreadId>;
    projects: Map<string, HostProject>;
    connection?: HostConnection;
    error?: string;
    lastRead?: number;
    scanComplete?: boolean;
    projectRead?: boolean | undefined;
    projectError?: string;
    archiveError?: string;
    archiveRead?: boolean;
    archiveMigrationError?: string;
    runtimeError?: string;
    runtimeVerified?: boolean;
    historyError?: string;
    taskStore?: Awaited<ReturnType<ReturnType<typeof createTaskStore>["target"]>>;
    taskError?: string;
    taskConfirmedAt?: number;
    archiveClaims?: Map<string, ArchiveClaim>;
}

interface HistoryRead {
    sequence: number;
    error?: string;
    turnId?: string | null;
    inputKey?: string | null;
}

function projectSubmission(body: object | undefined): ProjectSubmission {
    const input = body as Partial<ProjectSubmission> | undefined;
    const actions = ["create", "rename", "changeDirectory", "remove", "link", "continue"];
    if (typeof input?.operationId !== "string" || !actions.includes(input.action ?? ""))
        throw new Error("项目操作参数无效");
    return input as ProjectSubmission;
}

interface Edit {
    id: string;
    state: BoardState | null;
    note?: string;
    deferReason?: string;
    version: number;
    inputVersion: number;
    sectionVersion: string | null;
}

export interface Card {
    id: string;
    accountScope: string;
    hostId: HostId;
    threadId: Thread["id"];
    title: string;
    cwd: string;
    projectId: string | null;
    updatedAt: number;
    state: BoardState | null;
    sideChatActivity: SideChatActivity;
    sectionVersion: string | null;
    version: number;
    inputVersion: number;
    note: string;
    deferReason?: string | null;
    canDefer?: boolean;
    manual: boolean;
    remote: boolean;
    ordinary: boolean;
    canOpen: boolean;
    readOnly: boolean;
    presence: "present" | "cachedUnknown";
    catalogCurrent: boolean;
    archived: boolean;
    source: "codex";
    followUp: boolean;
    canArchive: boolean;
    archiveReason?: string;
    archiveChecking?: boolean;
    archiveMessage?: string;
    archiveTurnId?: string | null;
    archiveInputKey?: string | null;
    archiveRestorePending?: boolean;
    canRestore?: boolean;
    legacyArchivePlacement?: boolean;
    hostLabel: string;
    previewTurnId?: string;
    reason?: string;
    titleSyncPending?: boolean;
    titleSyncError?: string;
    observationError?: string;
    observationWarning?: string;
    archivePending: boolean;
    taskStateConfirmedAt?: number;
}

const emptyRecord: CardRecord = { note: "", version: 0, inputVersion: 0 };
const titleRpcBudgetMs = 3000;
const titleRetryDelayMs = 30000;
const historyPollBudgetMs = 3000;
const unsupportedOperation = "当前看板尚未接入这项操作";
const emptyHost = (): HostSnapshot => ({
    active: new Map(),
    archived: new Map(),
    currentActive: new Set(),
    currentArchived: new Set(),
    projects: new Map(),
});
const errorText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
const accountKey = (context: SidebarContext): string =>
    JSON.stringify([context.accountId, context.userId]);
async function scopeDigest(account: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
        "",
    );
}

function sectionScopeSuffix(scope: string): string {
    return `,${JSON.stringify(scope)}]`;
}

function scopedSectionVersion(position: Placement, scope: string): string {
    return position.version.slice(0, -1) + sectionScopeSuffix(scope);
}

function projectKey(hostId: HostId, id: string): string {
    return hostId === "local" ? id : `target:${JSON.stringify([hostId, "targetServer", id])}`;
}

function projectKeyHost(project: string): HostId | null {
    const prefix = "target:";
    if (!project.startsWith(prefix)) return localHostId;
    let fields: unknown;
    try {
        fields = JSON.parse(project.slice(prefix.length));
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return null;
    }
    if (!Array.isArray(fields) || typeof fields[0] !== "string" || typeof fields[2] !== "string")
        return null;
    const owner = nativeHostId(fields[0]);
    return owner && projectKey(owner, fields[2]) === project ? owner : null;
}

function changedInput(current: CardRecord, input: string | null): input is string {
    return input !== null && input !== current.inputKey;
}

function observedRecord(
    current: CardRecord,
    turn: Turn | undefined,
    phase: Phase | null,
    leftDeferPlacement: boolean,
) {
    const input = turnInput(turn);
    const inputChanged = changedInput(current, input);
    const phaseChanged =
        phase !== null &&
        (current.phaseKey !== phase.key || phaseIsFromTurn(current.pendingPhaseKey, phase.turnId));
    const answer = turn && finalAnswer(turn) ? turn.id : undefined;
    if (
        !inputChanged &&
        !phaseChanged &&
        !leftDeferPlacement &&
        (!answer || answer === current.previewTurnId)
    )
        return;
    const next: CardRecord = {
        ...current,
        ...(input !== null ? { inputKey: input } : {}),
        version: current.version + 1,
        inputVersion: current.inputVersion + Number(inputChanged),
        ...(phase ? { phaseKey: phase.key } : {}),
        ...(answer ? { previewTurnId: answer } : {}),
    };
    if (leftDeferPlacement) delete next.deferred;
    return { next, phaseChanged };
}

function remainingTitleTime(deadline: number): number {
    const remaining = deadline - performance.now();
    if (remaining < 1) throw new Error("Codex 标题同步超时");
    return Math.floor(remaining);
}

function isNewPhase(phase: Phase, current: CardRecord, since: number): boolean {
    if (phaseIsFromTurn(current.pendingPhaseKey, phase.turnId)) return true;
    if (phase.key === current.phaseKey) return false;
    const sameTurn = phaseIsFromTurn(current.phaseKey, phase.turnId);
    if (phase.terminal && (phase.at ?? 0) <= Math.floor(current.selectedAt ?? 0)) return false;
    return sameTurn || (phase.at !== null && phase.at >= Math.floor(since));
}

function phaseForObservation(thread: Thread, latest: Turn | undefined, historyTimeout?: number) {
    return historyTimeout === undefined ? runtimePhase(thread.status, latest) : null;
}

function titleSettlement(
    account: string,
    id: string,
    expected: number,
    failure: string | undefined,
): TitleResolution {
    return { account, id, expected, ...(failure === undefined ? {} : { failure }) };
}

function settledTitleRecord(
    record: CardRecord,
    title: NonNullable<CardRecord["title"]>,
    failure: string | undefined,
): CardRecord {
    const { title: _pending, ...rest } = record;
    return failure ? { ...rest, title: { ...title, error: failure } } : rest;
}

function addUnseenThreads(rows: Map<ThreadId, Thread>, threads: readonly Thread[]): void {
    for (const thread of threads) {
        if (interactiveThread(thread) && !rows.has(thread.id)) rows.set(thread.id, thread);
    }
}

function moveDestination(
    context: SidebarContext,
    host: HostId,
    state: BoardState | null,
    mode: BoardSettings["mode"],
) {
    const destination =
        state && sectionFor(context, state, state === "deferred" ? host : undefined);
    if (!destination || !Object.hasOwn(visibleStates(mode), state ?? "")) {
        if (state === "deferred")
            throw new Error("请在 Codex 侧栏为此主机准备唯一的「待处理」分区");
        throw new Error("当前 Codex 侧栏缺少唯一的目标状态分区");
    }
    return destination;
}

function savedDeferReason(record: CardRecord, position: Placement): string | null {
    return record.deferred?.sectionVersion === position.version ? record.deferred.reason : null;
}

function leftDeferred(
    record: CardRecord | undefined,
    context: SidebarContext,
    host: HostId,
    thread: Thread,
): boolean {
    return Boolean(
        record?.deferred &&
            record.deferred.sectionVersion !== placement(context, host, thread).version,
    );
}

function requiredDeferReason(input: unknown, saved: string | null): string {
    const reason = input === undefined ? saved : input;
    if (typeof reason !== "string" || !reason.trim()) throw new Error("请填写搁置原因");
    if ([...reason].length > 2000) throw new Error("搁置原因不能超过 2000 字");
    return reason.trim();
}

function moveProof(
    hostId: HostId,
    before: Thread,
    after: Thread,
    fresh: SidebarContext,
    destination: string,
) {
    const expected = fresh.sections.find(({ id }) => id === destination)?.hostSectionIds?.[hostId];
    return {
        hostId,
        threadId: before.id,
        from: before.section?.id ?? null,
        to: expected ?? null,
        readBack: after.section?.id ?? null,
        confirmed: expected !== undefined && after.section?.id === expected,
    };
}

function unconfirmed(failure: unknown, message: string): string {
    return failure ? errorText(failure) : message;
}

function confirmedDraftId(host: HostId, result: unknown): string | undefined {
    if (result === "registration" || result === "composer") return;
    if (host === localHostId && result && typeof result === "object") {
        const { draftId } = result as { draftId?: unknown };
        if (typeof draftId === "string" && draftId) return draftId;
    }
    throw new Error("Codex 未确认输入页");
}

function validateProjectAssignment(card: Card, hostId: HostId, project: HostProject): void {
    if (
        hostId !== card.hostId ||
        card.readOnly ||
        project.roots.length !== 1 ||
        project.roots[0]?.path !== card.cwd
    ) {
        throw new Error("目标项目与会话主机或工作目录不一致");
    }
}

function failedHostScan(
    desktop: DesktopConnection,
    available: HostSnapshot,
    error: unknown,
): HostSnapshot {
    const { taskConfirmedAt, taskStore, archiveClaims } = available;
    return {
        ...emptyHost(),
        active: available.active,
        archived: available.archived,
        projects: available.projects,
        ...(taskConfirmedAt !== undefined && { taskConfirmedAt }),
        ...(taskStore && { taskStore }),
        ...(archiveClaims && { archiveClaims }),
        ...(isLive(desktop, available) && available.connection
            ? { connection: available.connection }
            : {}),
        ...(available.lastRead === undefined ? {} : { lastRead: available.lastRead }),
        scanComplete: false,
        error: errorText(error),
    };
}

function retainMissing(previous: Map<ThreadId, Thread>, result: Map<ThreadId, Thread>): void {
    for (const [id, thread] of previous) if (!result.has(id)) result.set(id, thread);
}

function mergeLateWrites(
    changed: ReadonlyMap<string, number>,
    hostId: HostId,
    old: HostSnapshot,
    next: HostSnapshot,
    version: number,
): void {
    for (const thread of old.active.values()) {
        const id = cardId({ hostId, threadId: thread.id });
        if ((changed.get(id) ?? 0) > version) {
            next.active.set(thread.id, thread);
            next.currentActive.add(thread.id);
        }
    }
}

function mergeArchives(host: HostSnapshot, archived: Map<ThreadId, Thread>): void {
    host.currentArchived = new Set(archived.keys());
    for (const id of host.currentActive) {
        archived.delete(id);
        host.currentArchived.delete(id);
    }
    for (const id of host.currentArchived) host.active.delete(id);
    host.archived = archived;
    host.archiveRead = true;
}

function isLive(desktop: DesktopConnection, host: HostSnapshot): boolean {
    if (!host.connection) return false;
    try {
        desktop.assertCurrent(host.connection);
        return true;
    } catch {
        return false;
    }
}

function sideChatRoots(host: HostSnapshot | undefined): Set<ThreadId> {
    const roots = new Set<ThreadId>();
    if (!host) return roots;
    for (const id of [...host.currentActive, ...host.currentArchived]) {
        const thread = host.active.get(id) ?? host.archived.get(id);
        if (thread && !thread.attachedToThreadId && !thread.parentThreadId) roots.add(id);
    }
    return roots;
}

function canWrite(settings: BoardSettings, threadId: ThreadId): boolean {
    return settings.writableThreadIds?.includes(threadId) ?? true;
}

function runtimeArchiveBlock(status: Thread["status"]): string | undefined {
    if (status.activeFlags?.includes("waitingOnApproval")) return "会话正在等待批准";
    if (status.activeFlags?.includes("waitingOnUserInput")) return "会话正在等待输入";
    if (status.type === "active") return "会话正在执行";
    if (["idle", "notLoaded", "systemError"].includes(status.type)) return;
    return "宿主当前无法确认会话执行状态";
}

function cardObservation(
    historyReads: ReadonlyMap<string, HistoryRead>,
    id: string,
    record: CardRecord,
    position?: Placement,
) {
    const observationError = historyReads.get(id)?.error;
    return {
        ...(position && record.previewTurnId ? { previewTurnId: record.previewTurnId } : {}),
        ...(record.reason ? { reason: record.reason } : {}),
        ...(record.title ? { titleSyncPending: true } : {}),
        ...(record.title?.error ? { titleSyncError: record.title.error } : {}),
        ...(observationError ? { observationError } : {}),
        ...(position?.sectionId === null &&
        position.managed &&
        record.manual !== true &&
        record.previewTurnId !== undefined
            ? { observationWarning: "历史轮次已有最终回复，可归入待审阅" }
            : {}),
    };
}

function draftHost(desktop: DesktopConnection, requested?: string, selected?: HostId): HostId {
    const host = selected ?? desktop.knownHosts().find((hostId) => hostId === localHostId);
    if (!host || (requested && requested !== host)) throw new Error("选定的 Codex 连接不可用");
    return host;
}

function requireRequestedHost(value: string | undefined): void {
    const host = value ? nativeHostId(value) : null;
    if (host) requireManagedHost(host);
}

function unavailableCard(id: string): string {
    try {
        return hostManagementError(cardThread(id).hostId) ?? "看板找不到该会话";
    } catch {
        return "看板找不到该会话";
    }
}

type TrackedDraftResult =
    | { ok: boolean; registration: boolean; operationId?: string }
    | { ok: boolean; pending: boolean; operationId: string; error: string };

export type BoardService = ReturnType<typeof createBoardService>;

export function createBoardService(desktop: DesktopConnection, ports: BoardPorts) {
    const runtime = {
        hosts: new Map<HostId, HostSnapshot>(),
        context: undefined as SidebarContext | undefined,
        accountScope: null as string | null,
        records: {} as Record<string, CardRecord>,
        migrationRecords: {} as Record<string, CardRecord>,
        taskCache: new Map<string, Card>(),
        listeners: new Set<() => void>(),
        legacyCachedCards: [] as LegacyCachedCard[],
        refreshing: undefined as Promise<void> | undefined,
        editing: new Set<string>(),
        settings: defaults,
        titleStartedAt: undefined as number | undefined,
        observationSince: Date.now() / 1000,
        runtimeDirty: new Map<HostId, { epoch: number; ids: Set<ThreadId> }>(),
        historyReads: new Map<string, HistoryRead>(),
        historySequence: 0,
        titleInFlight: new Set<string>(),
        nextTitleAttempt: new Map<string, { version: number; at: number }>(),
        changed: new Map<string, number>(),
        changes: 0,
        ledger: emptyLedger(),
        openingDrafts: new Map<
            string,
            { projectId: string; result: Promise<TrackedDraftResult> }
        >(),
        restoring: new Set<string>(),
        projectAliases: [] as ProjectRouteAlias[],
    };
    const projectRegistries = createProjectRegistries(
        desktop,
        freshContext,
        captureProjectRoute,
        readHostProjects,
        nativeProjectHosts,
    );
    const projectManagement = createProjectManagement({
        enabled: projectManagementEnabled,
        scope: async () => accountKey(await freshContext()),
        hosts: projectHosts,
        load: readProjectJournal,
        store: writeProjectJournal,
        ...projectRegistries,
        usage: projectUsage,
        changed: publishSnapshot,
    });
    const taskStore = createTaskStore(desktop);
    const todos = createTodoService(desktop, {
        scope: requiredScope,
        fresh: freshContext,
        target: todoTarget,
        verify: verifyTodoTarget,
        place: placeTodoThread,
        published: publishRestoredThread,
        changed() {
            publishSnapshot();
            void rememberTodos();
        },
        proof: ports.proof,
    });
    const sideChats = createSideChatObserver(
        desktop,
        (host) =>
            runtime.context && {
                identity: runtime.context,
                roots: sideChatRoots(runtime.hosts.get(host)),
                maxPages: runtime.settings.maxPages,
            },
        publishSnapshot,
        (detail) => ports.proof("board-side-chat-coverage", detail),
    );

    function hostTasks() {
        return runtime.settings.taskState !== undefined;
    }

    function taskPlacement(context: SidebarContext, hostId: HostId, thread: Thread): Placement {
        if (!hostTasks()) return placement(context, hostId, thread);
        const id = cardId({ hostId, threadId: thread.id });
        const host = runtime.hosts.get(hostId);
        return {
            sectionId: null,
            version: JSON.stringify([
                host?.taskStore?.id ?? null,
                runtime.records[id]?.version ?? 0,
            ]),
            managed: true,
        };
    }

    function taskState(context: SidebarContext, hostId: HostId, thread: Thread) {
        const oldArchive = thread.section?.name === oldArchiveSection;
        return hostTasks()
            ? (migratedState(runtime.records[cardId({ hostId, threadId: thread.id })]?.state) ??
                  (oldArchive ? "review" : null))
            : oldArchive
              ? "review"
              : presentState(context, placement(context, hostId, thread), runtime.settings.mode);
    }

    function taskDeferred(record: CardRecord, position: Placement): string | null {
        return hostTasks()
            ? record.state === "deferred"
                ? (record.deferred?.reason ?? null)
                : null
            : savedDeferReason(record, position);
    }

    function currentTaskTarget(connection: HostConnection) {
        const host = runtime.hosts.get(connection.hostId);
        if (host?.taskError || host?.taskStore?.connection.epoch !== connection.epoch)
            throw new Error(host?.taskError ?? "目标主机的任务记录尚未确认");
        return host.taskStore;
    }
    const archive = createArchive({
        scope: () => accountKey(requiredContext()),
        ledger: () => runtime.ledger,
        write: writeLedger,
        nativeVersion: nativeSectionVersion,
        verify: async ({ id }) => {
            const { card } = target(id);
            if (!card.canArchive || runtime.editing.has(id))
                throw new ArchivePreconditionError(
                    card.archiveReason ?? "卡片正在更新，请稍后重试",
                );
        },
        isArchived,
        archive: archiveThread,
    });

    function hostLabel(host: HostId): string {
        if (host === localHostId) return "本机";
        return runtime.context?.remoteHostNames?.[host] ?? host.slice(host.lastIndexOf(":") + 1);
    }

    function projectManagementEnabled() {
        return runtime.settings.projectManagement === true && ports.projectJournal !== undefined;
    }

    function readProjectJournal(account: string): Promise<ProjectJournal> {
        if (!ports.projectJournal) throw new Error("项目记录存储不可用");
        return ports.projectJournal(account) as Promise<ProjectJournal>;
    }

    async function writeProjectJournal(account: string, journal: ProjectJournal) {
        if (!ports.projectJournal) throw new Error("项目记录存储不可用");
        requireAccount(account);
        await ports.projectJournal(account, journal);
        requireAccount(account);
    }

    function canonicalProjectHost(host: HostId): HostId {
        return runtime.projectAliases.find(({ control }) => control === host)?.ssh ?? host;
    }

    function captureProjectRoute(value: string) {
        const host = nativeHostId(value);
        if (!host) throw new Error("无效的项目主机");
        return desktop.captureProjectHost(host);
    }

    function nativeProjectHosts() {
        return [
            ...new Set([
                localHostId,
                ...runtime.hosts.keys(),
                ...runtime.projectAliases.flatMap(({ control, ssh }) => [control, ssh]),
            ]),
        ];
    }

    function projectRoutes() {
        const routes = new Map<HostId, [HostId, HostSnapshot]>();
        for (const [route, host] of runtime.hosts) {
            const canonical = canonicalProjectHost(route);
            const previous = routes.get(canonical);
            if (!previous || projectRouteRank(route, host) > projectRouteRank(...previous))
                routes.set(canonical, [route, host]);
        }
        return routes;
    }

    function projectRouteRank(route: HostId, data: HostSnapshot) {
        return (
            (data.projectRead && isLive(desktop, data) ? 2 : 0) + (isRemoteControl(route) ? 0 : 1)
        );
    }

    function projectHosts(): ProjectHost[] {
        return [...projectRoutes()].map(([canonical, [id, host]]) => ({
            id,
            label: hostLabel(canonical),
            local: canonical === localHostId,
            connected: isLive(desktop, host),
            complete: host.projectRead === true,
            writable: !hostManagementError(id),
            acceptsNativeHost: (candidate) => {
                const route = nativeHostId(candidate);
                return route !== null && canonicalProjectHost(route) === canonical;
            },
            nativeHostAvailable: (candidate) => {
                const route = nativeHostId(candidate);
                const data = route && runtime.hosts.get(route);
                return Boolean(data && isLive(desktop, data));
            },
            key: (projectId) => projectKey(canonical, projectId),
            projects: [...host.projects.values()].map(toProjectValue),
        }));
    }

    async function projectUsage(hostId: string, projectId: string) {
        const connection = captureProjectRoute(hostId);
        const context = await freshContext();
        async function count(archived: boolean) {
            const threads = new Map<ThreadId, Thread>();
            try {
                await readPages(connection, archived, threads);
                return [...threads.values()].filter((thread) => thread.projectId === projectId)
                    .length;
            } catch {
                return null;
            }
        }
        const [active, archived] = await Promise.all([count(false), count(true)]);
        await freshContext(context);
        desktop.assertCurrent(connection);
        return { active, archived };
    }

    function unsupportedRemoteHosts() {
        return desktop.unsupportedHosts().map((host) => ({
            ...host,
            hostLabel: hostLabel(host.hostId),
        }));
    }

    async function refresh(): Promise<void> {
        runtime.refreshing ??= readBoard()
            .then(() => publishSnapshot())
            .catch((error: unknown) => {
                sideChats.clear();
                ports.authority(undefined);
                publishSnapshot();
                throw error;
            })
            .finally(() => {
                runtime.refreshing = undefined;
            });
        await runtime.refreshing;
    }

    function publishSnapshot() {
        if (!runtime.listeners.size || !runtime.context) return;
        for (const listener of runtime.listeners) listener();
    }

    async function readBoard(): Promise<void> {
        const context = await desktop.context();
        const account = accountKey(context);
        const switched = runtime.context === undefined || account !== accountKey(runtime.context);
        if (switched && runtime.context) {
            runtime.context = undefined;
            runtime.accountScope = null;
            sideChats.clear();
            ports.authority(undefined);
        }
        const settings = await ports.settings(account);
        const titleStartedAt = settings.syncTitles ? await ports.titleEpoch(account) : undefined;
        if (switched || settings.taskState !== runtime.settings.taskState)
            await loadAccount(account, settings.taskState !== undefined);
        runtime.settings = settings.taskState ? { ...settings, mode: "four" } : settings;
        runtime.titleStartedAt = titleStartedAt;
        runtime.context = context;
        ports.authority(account);
        const hosts = desktop.knownHosts();
        await Promise.all(hosts.map((host) => refreshHost(host, context)));
        if (projectManagementEnabled()) await refreshProjectDiscovery(context, account);
        else clearProjectDiscovery();
        await todos.refresh(context, hosts);
        requireAccount(account);
        await rememberTasks(context);
        await rememberTodos();
    }

    async function loadAccount(account: string, shared: boolean): Promise<void> {
        const [{ records, legacyCachedCards }, ledger, accountScope, taskCache, todoCache] =
            await Promise.all([
                ports.load(account),
                ports.loadLedger(account),
                scopeDigest(account),
                ports.loadTaskCache?.(account).catch((error: unknown) => {
                    ports.proof("board-task-cache-failed", { error: errorText(error) });
                    return [];
                }),
                ports.loadTodoCache?.(account).catch((error: unknown) => {
                    ports.proof("todo-cache-failed", { error: errorText(error) });
                    return [];
                }),
            ]);
        if (account !== accountKey(await desktop.context())) throw new Error("Codex 账号已变更");
        runtime.hosts.clear();
        runtime.projectAliases = [];
        sideChats.clear();
        runtime.changed.clear();
        runtime.runtimeDirty.clear();
        runtime.historyReads.clear();
        runtime.nextTitleAttempt.clear();
        runtime.migrationRecords = records;
        runtime.records = shared ? {} : records;
        runtime.taskCache = new Map(
            (taskCache ?? [])
                .filter((card) => card.accountScope === accountScope)
                .map((card) => [card.id, { ...card, sideChatActivity: emptySideChatActivity }]),
        );
        runtime.legacyCachedCards = legacyCachedCards;
        runtime.ledger = ledger;
        runtime.accountScope = accountScope;
        todos.activate(accountScope, todoCache ?? []);
    }

    async function rememberTodos() {
        if (!runtime.context) return;
        try {
            await ports.saveTodoCache?.(accountKey(runtime.context), todos.cache());
        } catch (error) {
            ports.proof("todo-cache-failed", { error: errorText(error) });
        }
    }

    function rememberHostTasks(hostId: HostId, host: HostSnapshot, context: SidebarContext) {
        if (!host.scanComplete || !isLive(desktop, host)) return;
        const activeReady = !hostTasks() || Boolean(host.taskStore && !host.taskError);
        invalidateHostCache(hostId, host, activeReady);
        for (const card of hostCards(hostId, hostId, host, context)) {
            if (card.presence === "present" && (card.archived ? host.archiveRead : activeReady))
                runtime.taskCache.set(card.id, {
                    ...card,
                    sideChatActivity: emptySideChatActivity,
                });
        }
    }

    function invalidateHostCache(hostId: HostId, host: HostSnapshot, activeReady: boolean) {
        for (const [id, card] of runtime.taskCache) {
            if (card.hostId === hostId && replaceCachedCard(card, host, activeReady))
                runtime.taskCache.delete(id);
        }
    }

    function replaceCachedCard(card: Card, host: HostSnapshot, activeReady: boolean) {
        return card.archived
            ? host.archiveRead || host.currentActive.has(card.threadId)
            : activeReady;
    }

    async function rememberTasks(context: SidebarContext) {
        const account = accountKey(context);
        for (const [hostId, host] of runtime.hosts)
            if (!isRemoteControl(hostId)) rememberHostTasks(hostId, host, context);
        try {
            await ports.saveTaskCache?.(account, [...runtime.taskCache.values()]);
        } catch (error) {
            ports.proof("board-task-cache-failed", { error: errorText(error) });
        }
    }

    async function readTaskVersions(
        store: Awaited<ReturnType<typeof taskStore.target>>,
        host: HostSnapshot,
        versions: Map<string, number>,
        account: string,
    ) {
        for (const thread of [...host.active.values(), ...host.archived.values()]) {
            const id = cardId({ hostId: store.connection.hostId, threadId: thread.id });
            const version = versions.get(thread.id);
            if (version === undefined || version <= (runtime.records[id]?.version ?? 0)) continue;
            const { record } = await taskStore.read(store, thread.id, version);
            requireAccount(account);
            if (version > (runtime.records[id]?.version ?? 0)) runtime.records[id] = record;
        }
    }

    async function refreshTasks(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        const account = accountKey(context);
        try {
            const store = await taskStore.target(connection, requiredScope(), context);
            const { versions, claims } = await taskStore.heads(store);
            requireAccount(account);
            if (host.taskStore && host.taskStore.id !== store.id) {
                Object.keys(runtime.records)
                    .filter((id) => cardThread(id).hostId === connection.hostId)
                    .forEach((id) => {
                        delete runtime.records[id];
                    });
            }
            await readTaskVersions(store, host, versions, account);
            requireAccount(account);
            desktop.assertCurrent(connection);
            host.taskConfirmedAt = Date.now() / 1000;
            host.taskStore = store;
            host.archiveClaims = claims;
        } catch (error) {
            host.taskError = errorText(error);
        }
    }

    async function readPages(
        connection: HostConnection,
        archived: boolean,
        rows: Map<ThreadId, Thread>,
    ): Promise<void> {
        const cursors = new Set<string>();
        let cursor: string | null = null;
        for (let index = 0; index < runtime.settings.maxPages; index++) {
            const page = await desktop.list(
                connection,
                archived,
                cursor,
                runtime.settings.pageSize,
            );
            addUnseenThreads(rows, page.data);
            cursor = page.nextCursor;
            if (!cursor) return;
            if (cursors.has(cursor)) throw new Error("Codex 返回了重复的分页游标");
            cursors.add(cursor);
        }
        throw new Error(`会话列表达到分页上限（${runtime.settings.maxPages} 页）`);
    }

    async function refreshHost(hostId: HostId, context: SidebarContext): Promise<void> {
        const last = runtime.hosts.get(hostId) ?? emptyHost();
        const { taskConfirmedAt, taskStore, archiveClaims, archived, projects } = last;
        const next: HostSnapshot = {
            ...emptyHost(),
            archived,
            projects,
            ...(taskConfirmedAt !== undefined && { taskConfirmedAt }),
            ...(taskStore && { taskStore }),
            ...(archiveClaims && { archiveClaims }),
        };
        const scanVersion = runtime.changes;
        try {
            const connection = desktop.capture(hostId);
            await readActive(connection, next);
            await freshContext(context);
            desktop.assertCurrent(connection);
            next.currentActive = new Set(next.active.keys());
            const archiveEpochMatches = last.connection?.epoch === connection.epoch;
            if (archiveEpochMatches) {
                next.currentArchived = new Set(last.currentArchived);
                next.projectRead = last.projectRead;
            }
            retainMissing(last.active, next.active);
            mergeLateWrites(runtime.changed, hostId, last, next, scanVersion);
            next.connection = connection;
            const lastRead = next.scanComplete ? Date.now() / 1000 : last.lastRead;
            if (lastRead !== undefined) next.lastRead = lastRead;
            runtime.hosts.set(hostId, next);
            await refreshHostDetails(connection, next, context);
        } catch (error) {
            const available = runtime.hosts.get(hostId) ?? last;
            runtime.hosts.set(hostId, failedHostScan(desktop, available, error));
        }
    }

    async function refreshHostDetails(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        if (hostTasks()) await refreshTasks(connection, host, context);
        if (runtime.ledger.archiveMigrationEnabled)
            await migrateArchiveHost(connection, host, context);
        await Promise.all([
            refreshArchives(connection, host).then(() => sideChats.refresh(connection)),
            refreshProjects(connection, host),
            observeConnectedHost(connection, host, context),
        ]);
    }

    function observeConnectedHost(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        if (!host.taskError && runtime.settings.taskState !== "migration")
            return observeHost(connection, host, context);
        return undefined;
    }

    async function readActive(connection: HostConnection, host: HostSnapshot): Promise<void> {
        try {
            await readPages(connection, false, host.active);
            host.scanComplete = true;
        } catch (error) {
            if (!host.active.size) throw error;
            host.error = errorText(error);
        }
    }

    async function refreshArchives(connection: HostConnection, host: HostSnapshot): Promise<void> {
        try {
            const archived = new Map<ThreadId, Thread>();
            await readPages(connection, true, archived);
            await freshContext();
            desktop.assertCurrent(connection);
            mergeArchives(host, archived);
            await reconcileArchiveDirectory(connection, host);
        } catch (error) {
            host.currentArchived = new Set();
            host.archiveError = errorText(error);
        }
    }

    async function refreshControlHost(hostId: HostId, context: SidebarContext) {
        const previous = runtime.hosts.get(hostId) ?? emptyHost();
        const host = { ...emptyHost(), projects: previous.projects, archived: previous.archived };
        try {
            const connection = desktop.captureProjectHost(hostId);
            const archives = new Map<ThreadId, Thread>();
            host.connection = connection;
            await Promise.all([
                refreshProjects(connection, host),
                readActive(connection, host).then(() => {
                    host.currentActive = new Set(host.active.keys());
                }),
                readPages(connection, true, archives)
                    .then(() => mergeArchives(host, archives))
                    .catch((error: unknown) => {
                        host.archiveError = errorText(error);
                    }),
            ]);
            await freshContext(context);
            desktop.assertCurrent(connection);
            runtime.hosts.set(hostId, host);
        } catch (error) {
            await freshContext(context);
            runtime.hosts.set(hostId, failedHostScan(desktop, previous, error));
        }
    }

    async function projectEvidence(context: SidebarContext): Promise<ProjectIdentityEvidence[]> {
        const routes = [...runtime.hosts].flatMap(([hostId, host]) => {
            if (
                !host.connection ||
                hostId === localHostId ||
                !host.projectRead ||
                !isLive(desktop, host)
            )
                return [];
            return [{ hostId, host, connection: host.connection }];
        });
        if (!routes.some(({ hostId }) => isRemoteControl(hostId))) return [];
        return Promise.all(
            routes.map(async ({ hostId, host, connection }) => {
                const codexHome = await desktop
                    .dataHome(connection, context)
                    .catch(() => undefined);
                return {
                    hostId,
                    projects: host.projects,
                    ...(codexHome && { codexHome }),
                    members: new Map(
                        [...host.currentArchived, ...host.currentActive].map((id) => [
                            id,
                            (host.active.get(id) ?? host.archived.get(id))?.projectId ?? null,
                        ]),
                    ),
                };
            }),
        );
    }

    async function refreshProjectDiscovery(context: SidebarContext, account: string) {
        await Promise.all(
            desktop.projectDiscoveryHosts().map((id) => refreshControlHost(id, context)),
        );
        await freshContext(context);
        const journal = await readProjectJournal(account);
        const aliases = projectRouteAliases(await projectEvidence(context), journal.aliases ?? []);
        await freshContext(context);
        runtime.projectAliases = aliases;
        if (JSON.stringify(journal.aliases ?? []) !== JSON.stringify(aliases)) {
            await writeProjectJournal(account, aliasedProjectJournal(journal, aliases)).catch(
                (error: unknown) => ports.proof("board-project-alias", { error: errorText(error) }),
            );
        }
        void projectManagement
            .observe()
            .catch((error: unknown) =>
                ports.proof("board-project-sync", { error: errorText(error) }),
            );
    }

    function aliasedProjectJournal(
        journal: ProjectJournal,
        aliases: ProjectRouteAlias[],
    ): ProjectJournal {
        function key(value: string, id: string | undefined) {
            const owner = projectKeyHost(value);
            return owner && id ? projectKey(canonicalProjectHost(owner), id) : value;
        }
        const bindings = journal.bindings.map((entry) => ({
            ...entry,
            key: key(entry.key, entry.target.id),
        }));
        const intents = journal.intents.map((entry) => ({
            ...entry,
            key: key(entry.key, entry.targetBefore?.id ?? entry.targetId),
        }));
        return { ...journal, revision: journal.revision + 1, aliases, bindings, intents };
    }

    function clearProjectDiscovery() {
        runtime.projectAliases = [];
        for (const host of runtime.hosts.keys())
            if (isRemoteControl(host)) runtime.hosts.delete(host);
    }

    async function readHostProjects(connection: HostConnection) {
        const projects = new Map<string, HostProject>();
        const cursors = new Set<string>();
        let cursor: string | null = null;
        do {
            const page = await desktop.projects(connection, cursor);
            for (const project of page.data) projects.set(project.id, project);
            cursor = page.nextCursor;
            if (cursor && cursors.has(cursor)) throw new Error("项目分页游标重复");
            if (cursor) cursors.add(cursor);
        } while (cursor);
        await freshContext();
        desktop.assertCurrent(connection);
        return projects;
    }

    async function refreshProjects(connection: HostConnection, host: HostSnapshot): Promise<void> {
        try {
            host.projects = await readHostProjects(connection);
            host.projectRead = true;
        } catch (error) {
            host.projectRead = false;
            host.projectError = errorText(error);
        }
    }

    function notice(hostId: HostId, threadId: ThreadId, sideChat = false): void {
        if (hostManagementError(hostId)) return;
        let connection: HostConnection;
        try {
            connection = desktop.capture(hostId);
        } catch {
            return;
        }
        const previous = runtime.runtimeDirty.get(hostId);
        const ids = previous?.epoch === connection.epoch ? previous.ids : new Set<ThreadId>();
        ids.add(threadId);
        runtime.runtimeDirty.set(hostId, { epoch: connection.epoch, ids });
        if (sideChat) sideChats.notice(connection, threadId);
    }

    function taskChanged(hostId: HostId, watchId: string, paths: string[]) {
        return (
            hostTasks() &&
            runtime.hosts.get(hostId)?.taskStore?.watchId === watchId &&
            paths.some(
                (path) =>
                    !path.split("/").at(-1)?.startsWith(".") &&
                    /\.(json|archive|settled)$/.test(path),
            )
        );
    }

    async function observeHost(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ): Promise<void> {
        const pending = runtime.runtimeDirty.get(connection.hostId);
        const dirty = pending?.epoch === connection.epoch ? pending.ids : new Set<ThreadId>();
        runtime.runtimeDirty.delete(connection.hostId);
        const threads = [...host.active.values()].filter(
            (thread) => host.currentActive.has(thread.id) && canWrite(runtime.settings, thread.id),
        );
        const realtime = threads.filter((thread, index) => {
            const record =
                runtime.records[cardId({ hostId: connection.hostId, threadId: thread.id })];
            return (
                dirty.has(thread.id) ||
                thread.status?.type === "active" ||
                record?.pendingPhaseKey !== undefined ||
                (!hostTasks() && leftDeferred(record, context, connection.hostId, thread)) ||
                (index < 12 && thread.updatedAt >= runtime.observationSince - 3)
            );
        });
        for (const thread of realtime) {
            try {
                await observeThread(connection, thread, context);
            } catch (error) {
                host.runtimeError = errorText(error);
                if (dirty.has(thread.id)) notice(connection.hostId, thread.id);
            }
        }
        host.runtimeVerified = host.scanComplete === true && host.runtimeError === undefined;
        await retryHostTitle(connection, host);
        const checked = new Set(realtime.map(({ id }) => id));
        await readHistory(
            connection,
            host,
            context,
            threads.filter(({ id }) => !checked.has(id)),
        );
    }

    async function readHistory(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
        candidates: Thread[],
    ): Promise<void> {
        const sequence = (thread: Thread) =>
            runtime.historyReads.get(cardId({ hostId: connection.hostId, threadId: thread.id }))
                ?.sequence ?? 0;
        candidates.sort((left, right) => sequence(left) - sequence(right));
        const deadline = performance.now() + historyPollBudgetMs;
        for (const thread of candidates.slice(0, runtime.settings.historyPerPoll)) {
            const timeout = Math.floor(deadline - performance.now());
            if (timeout < 1) break;
            try {
                desktop.assertCurrent(connection);
                await observeThread(connection, thread, context, { historyTimeout: timeout });
            } catch (error) {
                host.historyError = errorText(error);
            }
        }
        const errors = [...host.currentActive].filter(
            (threadId) =>
                runtime.historyReads.get(cardId({ hostId: connection.hostId, threadId }))?.error,
        ).length;
        if (errors) host.historyError = `${errors} 个会话的历史暂不可读`;
    }

    async function observeThread(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
        options: { historyTimeout?: number } = {},
    ): Promise<void> {
        const id = cardId({ hostId: connection.hostId, threadId: thread.id });
        const historyTimeout = options.historyTimeout;
        if (!claimObservation(id, connection.hostId, thread.id, historyTimeout)) return;
        let queuedTitle = false;
        try {
            const latest = await readObservedTurn(connection, thread.id, id, historyTimeout);
            const current = runtime.records[id] ?? emptyRecord;
            const phase = phaseForObservation(thread, latest, historyTimeout);
            const observation = observedRecord(
                current,
                latest,
                phase,
                !hostTasks() && leftDeferred(current, context, connection.hostId, thread),
            );
            if (!observation) return;
            const { next, phaseChanged } = observation;
            const change =
                phase && taskPhaseIsNew(phase, current)
                    ? await applyPhase(connection, thread, context, phase, next)
                    : undefined;
            if (phaseChanged) delete next.pendingPhaseKey;
            await commitRecord(context, id, current.version, next, change);
            queuedTitle = next.title !== undefined && next.title !== current.title;
        } finally {
            runtime.editing.delete(id);
        }
        if (queuedTitle) void retryTitle(connection, thread.id);
    }

    function taskPhaseIsNew(phase: Phase, current: CardRecord) {
        return hostTasks()
            ? phase.turnId !== current.manualTurnId &&
                  phase.key !== current.phaseKey &&
                  (!phase.terminal ||
                      phaseIsFromTurn(current.phaseKey, phase.turnId) ||
                      (phase.at !== null && phase.at >= Math.floor(runtime.observationSince)))
            : isNewPhase(phase, current, runtime.observationSince);
    }

    function claimObservation(
        id: string,
        hostId: HostId,
        threadId: ThreadId,
        historyTimeout?: number,
    ): boolean {
        if (runtime.editing.has(id)) {
            if (historyTimeout === undefined) notice(hostId, threadId);
            return false;
        }
        runtime.editing.add(id);
        return true;
    }

    async function readObservedTurn(
        connection: HostConnection,
        threadId: ThreadId,
        id: string,
        timeout?: number,
    ) {
        const sequence = ++runtime.historySequence;
        try {
            const latest = (await desktop.turns(connection, threadId, "summary", null, timeout))
                .data[0];
            runtime.historyReads.set(id, {
                sequence,
                turnId: latest?.id ?? null,
                inputKey: turnInput(latest),
            });
            return latest;
        } catch (error) {
            runtime.historyReads.set(id, { sequence, error: errorText(error) });
            throw error;
        }
    }

    async function applyPhase(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
        phase: Phase,
        next: CardRecord,
    ): Promise<RecordChange | undefined> {
        if (hostTasks()) return applyHostPhase(connection, thread.id, phase, next);
        const position = placement(context, connection.hostId, thread);
        if (!position.managed) return;
        const current = await desktop.read(connection, thread.id, false);
        if (placement(context, connection.hostId, current).version !== position.version) return;
        const id = cardId({ hostId: connection.hostId, threadId: thread.id });
        await freshContext(context);
        desktop.assertCurrent(connection);
        const account = accountKey(context);
        const pending = {
            account,
            id,
            expected: next.version - 1,
            phaseKey: phase.key,
        };
        if (!(await ports.preparePhase(pending))) throw new Error("自动阶段已过期，请刷新后重试");
        desktop.assertCurrent(connection);
        requireAccount(account);
        runtime.records[id] = {
            ...(runtime.records[id] ?? emptyRecord),
            pendingPhaseKey: phase.key,
        };
        const after = await moveCard(phase.state, connection, context, current);
        next.manual = false;
        next.reason = phase.reason;
        delete next.deferred;
        const afterActivation =
            !phase.terminal ||
            (phase.at !== null &&
                runtime.titleStartedAt !== undefined &&
                phase.at >= Math.floor(runtime.titleStartedAt));
        if (runtime.settings.syncTitles && (afterActivation || next.title))
            next.title = { state: phase.state };
        publishThread(connection.hostId, after);
        return { kind: "automatic", state: phase.state };
    }

    async function applyHostPhase(
        connection: HostConnection,
        threadId: ThreadId,
        phase: Phase,
        next: CardRecord,
    ): Promise<RecordChange> {
        const current = await desktop.read(connection, threadId, false);
        const latest = (await desktop.turns(connection, threadId, "summary")).data[0];
        if (runtimePhase(current.status, latest)?.key !== phase.key)
            throw new Error("会话执行状态已变更，等待重新观察");
        next.state = phase.state;
        next.manual = false;
        next.reason = phase.reason;
        delete next.manualTurnId;
        delete next.deferred;
        if (runtime.settings.syncTitles) next.title = { state: phase.state };
        return { kind: "automatic", state: phase.state };
    }

    async function retryHostTitle(connection: HostConnection, host: HostSnapshot): Promise<void> {
        if (!runtime.settings.syncTitles) return;
        const now = Date.now();
        const oldest = oldestTitleRetry(connection.hostId, host, now);
        if (oldest) await retryTitle(connection, oldest.threadId);
    }

    function oldestTitleRetry(hostId: HostId, host: HostSnapshot, now: number) {
        let oldest: { threadId: ThreadId; at: number } | undefined;
        for (const thread of host.active.values()) {
            const id = cardId({ hostId, threadId: thread.id });
            const record = runtime.records[id];
            if (!record?.title || !canRetryHostTitle(host, id, thread.id)) continue;
            const retry = runtime.nextTitleAttempt.get(id);
            const at = retry?.version === record.version ? retry.at : 0;
            if (at <= now && (!oldest || at < oldest.at)) oldest = { threadId: thread.id, at };
        }
        return oldest;
    }

    function canRetryHostTitle(host: HostSnapshot, id: string, threadId: ThreadId): boolean {
        return (
            host.currentActive.has(threadId) &&
            canWrite(runtime.settings, threadId) &&
            !runtime.editing.has(id) &&
            !runtime.titleInFlight.has(titleKey(id))
        );
    }

    function buildCard(
        hostId: HostId,
        thread: Thread,
        context: SidebarContext,
        live: boolean,
        archived = false,
        route = hostId,
    ): Card {
        const id = cardId({ hostId, threadId: thread.id });
        const record = runtime.records[id] ?? emptyRecord;
        const position = taskPlacement(context, hostId, thread);
        const state = taskState(context, hostId, thread);
        const scope = requiredScope();
        const host = runtime.hosts.get(hostId);
        const taskReady = cardTaskReady(host, route);
        const canDefer = hostTasks() ? taskReady : sectionFor(context, "deferred", hostId) !== null;
        const editable = canEditCard(thread.id, live && taskReady && position.managed, archived);
        const confirmed = host?.taskConfirmedAt;
        const sideChatActivity = cardSideChatActivity(hostId, route, thread.id, live);
        return {
            id,
            accountScope: scope,
            hostId,
            threadId: thread.id,
            title: thread.name || thread.preview || "未命名会话",
            cwd: thread.cwd,
            projectId: thread.projectId ? projectKey(hostId, thread.projectId) : null,
            updatedAt: thread.updatedAt,
            state,
            sideChatActivity,
            sectionVersion: scopedSectionVersion(position, scope),
            version: record.version,
            inputVersion: record.inputVersion,
            note: record.note,
            canDefer,
            ...(state === "deferred" ? { deferReason: taskDeferred(record, position) } : {}),
            manual: record.manual === true,
            remote: hostId !== "local",
            ordinary: true,
            canOpen: live,
            readOnly: !editable,
            archived,
            presence: live ? "present" : "cachedUnknown",
            catalogCurrent: live,
            ...confirmedTaskTime(confirmed),
            source: "codex",
            hostLabel: hostLabel(hostId),
            followUp: needsInputConfirmation(record),
            ...archiveCardFields(id, host, thread, { live, archived, taskReady }),
            ...cardObservation(runtime.historyReads, id, record, position),
        };
    }

    function cardTaskReady(host: HostSnapshot | undefined, route: HostId) {
        return !isRemoteControl(route) && (!hostTasks() || canEditHostTasks(host));
    }

    function cardSideChatActivity(
        hostId: HostId,
        route: HostId,
        threadId: ThreadId,
        live: boolean,
    ) {
        return live && !isRemoteControl(route)
            ? sideChats.activity(hostId, threadId)
            : emptySideChatActivity;
    }

    function archiveCardFields(
        id: string,
        host: HostSnapshot | undefined,
        thread: Thread,
        { live, archived, taskReady }: { live: boolean; archived: boolean; taskReady: boolean },
    ) {
        const writable = taskReady && canWrite(runtime.settings, thread.id);
        const archiveReason = archiveBlocked(thread, live, writable && !archived);
        const baseline = runtime.historyReads.get(id);
        return {
            canArchive: archiveReason === undefined,
            ...(archiveReason && { archiveReason }),
            ...(baseline?.turnId !== undefined && { archiveTurnId: baseline.turnId }),
            ...(baseline?.inputKey !== undefined && { archiveInputKey: baseline.inputKey }),
            legacyArchivePlacement: thread.section?.name === oldArchiveSection,
            canRestore: archived && live && writable,
            archiveRestorePending: !archived && runtime.ledger.archiveRestores?.[id]?.sent === true,
            ...archiveProgress(id, host, thread.id, archived),
        };
    }

    function archiveBlocked(thread: Thread, live: boolean, editable: boolean) {
        if (!live) return "主机离线或会话目录暂不可核对";
        if (!editable) return "此会话当前只读";
        return runtimeArchiveBlock(thread.status);
    }

    function archiveProgress(
        id: string,
        host: HostSnapshot | undefined,
        thread: ThreadId,
        archived: boolean,
    ) {
        const pending = archive.pendingItem(id);
        const claim = archived ? undefined : host?.archiveClaims?.get(thread);
        const submitting = archive.submitting(id);
        const archivePending = submitting || Boolean(pending) || Boolean(claim && !claim.settled);
        if (!archivePending) return { archivePending };
        const checked = pending?.checkedAt ?? 0;
        const archiveChecking = submitting || Date.now() - checked * 1000 < nativeRequestTimeoutMs;
        const reason = host?.archiveError ?? host?.error ?? pending?.message;
        return {
            archivePending,
            archiveChecking,
            ...(!archiveChecking && {
                archiveMessage: reason
                    ? `归档结果仍无法核对：${reason}`
                    : "宿主尚未确认归档，重开或重连后会继续核对",
            }),
        };
    }

    function canEditCard(threadId: ThreadId, available: boolean, archived: boolean) {
        return available && !archived && canWrite(runtime.settings, threadId);
    }

    function needsInputConfirmation(record: CardRecord) {
        return (
            record.manual === true &&
            record.confirmedInputKey !== undefined &&
            record.confirmedInputKey !== record.inputKey
        );
    }

    function confirmedTaskTime(confirmed: number | undefined) {
        return confirmed === undefined ? {} : { taskStateConfirmedAt: confirmed };
    }

    function canEditHostTasks(host: HostSnapshot | undefined) {
        return Boolean(
            host?.taskStore && !host.taskError && runtime.settings.taskState !== "migration",
        );
    }

    function cachedLegacyCard(cached: LegacyCachedCard, states: Record<string, string>): Card {
        const { hostId, threadId, title, cwd, updatedAt, archived, followUp } = cached;
        const id = cardId({ hostId, threadId });
        const record =
            (hostTasks() ? runtime.migrationRecords[id] : runtime.records[id]) ?? emptyRecord;
        const fallback = runtime.settings.mode === "four" ? null : "unknown";
        const state =
            !hostTasks() && cached.state && Object.hasOwn(states, cached.state)
                ? cached.state
                : fallback;
        return {
            id,
            accountScope: requiredScope(),
            hostId,
            threadId,
            title: title || "未命名会话",
            cwd,
            projectId: null,
            updatedAt,
            state,
            sideChatActivity: emptySideChatActivity,
            sectionVersion: null,
            version: record.version,
            inputVersion: record.inputVersion,
            note: record.note,
            manual: record.manual === true,
            remote: true,
            ordinary: true,
            canOpen: false,
            readOnly: true,
            archived,
            presence: "cachedUnknown",
            catalogCurrent: false,
            source: "codex",
            hostLabel: hostLabel(hostId),
            followUp,
            canArchive: false,
            archiveReason: "主机离线或会话目录暂不可核对",
            ...archiveProgress(id, runtime.hosts.get(hostId), threadId, archived),
            ...cardObservation(runtime.historyReads, id, record),
        };
    }

    function requiredContext(): SidebarContext {
        if (!runtime.context) throw new Error("看板尚未读取当前账号");
        return runtime.context;
    }

    function requiredSections(bindings: ReturnType<typeof sectionBindings>) {
        if (hostTasks()) return [];
        return Object.entries(visibleStates(runtime.settings.mode))
            .filter(
                ([state]) =>
                    state !== "deferred" && !bindings.some((binding) => binding.state === state),
            )
            .map(([, label]) => label);
    }

    function health(hostId: HostId, host: HostSnapshot | undefined) {
        const connected = host !== undefined && isLive(desktop, host);
        const bindings =
            connected && runtime.context
                ? sectionBindings(runtime.context, hostId, runtime.settings.mode)
                : [];
        const missingSections = requiredSections(bindings);
        const needsDeferredSection =
            !hostTasks() &&
            connected &&
            runtime.context &&
            !sectionFor(runtime.context, "deferred", hostId);
        return {
            lastScanAt: Date.now() / 1000,
            lastSuccessAt: host?.lastRead,
            error: host?.error,
            connected,
            scanComplete: connected && host?.scanComplete === true,
            nativeSections: !hostTasks(),
            nativeVerified: connected && missingSections.length === 0,
            sectionBindings: bindings,
            deferredSectionError: needsDeferredSection
                ? "请在 Codex 侧栏为此主机准备唯一的「待处理」分区"
                : undefined,
            nativeError:
                connected && missingSections.length
                    ? `Codex 侧栏缺少可确认的状态分区：${missingSections.join("、")}`
                    : undefined,
            runtimeVerified: connected && host?.runtimeVerified === true,
            runtimeError: host?.runtimeError,
            archiveReadError: host?.archiveError,
            archiveMigrationError: host?.archiveMigrationError,
            taskStateError: host?.taskError,
            taskStateConfirmedAt: host?.taskConfirmedAt,
            historyError: host?.historyError,
            catalog: {
                complete: connected && host?.projectRead === true,
                cached: !connected || host?.projectRead !== true,
                capturedAt: host?.lastRead,
                error: host?.projectError,
            },
        };
    }

    function snapshot() {
        const context = requiredContext();
        const local = runtime.hosts.get(localHostId);
        const states = visibleStates(runtime.settings.mode);
        const boardSessions = sessions(context, states).filter(({ id }) => !todos.hidesThread(id));
        const history = archiveHistory(runtime.ledger.batches);
        const remoteIds = new Set([
            ...runtime.hosts.keys(),
            ...runtime.legacyCachedCards.map(({ hostId }) => hostId),
            ...boardSessions.map(({ hostId }) => hostId),
        ]);
        const remoteHosts = [...remoteIds]
            .filter(
                (key) =>
                    key !== localHostId &&
                    canonicalProjectHost(key) === key &&
                    (!hostManagementError(key) ||
                        (projectManagementEnabled() && isRemoteControl(key))),
            )
            .map((key) => ({ hostId: key, hostLabel: hostLabel(key) }));
        return {
            accountScope: requiredScope(),
            hostTaskState: hostTasks(),
            states,
            sessions: boardSessions,
            todoSupported: todos.available(),
            todos: todos.cards(),
            todoHandoffs: todos.handoffs(),
            archivedSessions: boardSessions.flatMap((card) => {
                if (!card.archived) return [];
                const receipt = history.get(card.id);
                return receipt
                    ? [
                          {
                              ...card,
                              archivedAt: receipt.archivedAt,
                              checkedAt: receipt.checkedAt,
                          },
                      ]
                    : [];
            }),
            health: {
                ...health(localHostId, local),
                nativeConnections: true,
                remoteRegistry: remoteHosts,
                remoteHosts,
                unsupportedRemoteHosts: unsupportedRemoteHosts(),
                remoteConnections: remoteHosts.map((host) => ({
                    ...host,
                    ...health(host.hostId, runtime.hosts.get(host.hostId)),
                })),
            },
            projectCatalog: {
                loaded: [...runtime.hosts.values()].some(
                    (host) => host.projectRead || host.projects.size,
                ),
                items: projectCatalog(),
                remoteHosts,
                error: local?.projectError,
                cached: local?.projectRead !== true || !isLive(desktop, local),
            },
            fourColumns: runtime.settings.mode === "four",
            legacyMode: runtime.settings.mode === "legacy",
            columnSorts: runtime.ledger.columnSorts,
            pendingDrafts: unresolvedDrafts(runtime.ledger).filter(
                ({ source }) => source === "legacy",
            ),
        };
    }

    function sessions(context: SidebarContext, states: Record<string, string>): Card[] {
        const native = discoveredCards(context);
        const discovered = new Set(native.map(({ id }) => id));
        const confirmed = [...runtime.taskCache.values()]
            .filter((card) => !discovered.has(card.id) && !hostManagementError(card.hostId))
            .map(
                (card): Card => ({
                    ...card,
                    state: migratedState(card.state),
                    readOnly: true,
                    canOpen: false,
                    canArchive: false,
                    canRestore: false,
                    archiveReason: "主机离线或会话目录暂不可核对",
                    catalogCurrent: false,
                    presence: "cachedUnknown",
                    ...archiveProgress(
                        card.id,
                        runtime.hosts.get(card.hostId),
                        card.threadId,
                        card.archived,
                    ),
                }),
            );
        for (const card of confirmed) discovered.add(card.id);
        native.push(...confirmed);
        const cached = runtime.legacyCachedCards
            .filter((card) => !discovered.has(cardId(card)) && !hostManagementError(card.hostId))
            .map((card) => cachedLegacyCard(card, states));
        return [...native, ...cached];
    }

    function discoveredCards(context: SidebarContext): Card[] {
        const cards = new Map<string, Card>();
        const sorted = [...runtime.hosts].sort(
            ([left], [right]) => Number(isRemoteControl(left)) - Number(isRemoteControl(right)),
        );
        for (const [route, host] of sorted) {
            const id = canonicalProjectHost(route);
            for (const card of hostCards(id, route, host, context)) {
                if (!cards.has(card.id) || (!cards.get(card.id)?.canOpen && card.canOpen))
                    cards.set(card.id, card);
            }
        }
        return [...cards.values()];
    }

    function hostCards(
        hostId: HostId,
        route: HostId,
        host: HostSnapshot,
        context: SidebarContext,
    ): Card[] {
        const connected = isLive(desktop, host);
        return [
            ...[...host.active.values()].map((thread) =>
                buildCard(
                    hostId,
                    thread,
                    context,
                    connected && host.currentActive.has(thread.id),
                    false,
                    route,
                ),
            ),
            ...[...host.archived.values()]
                .filter((thread) => !host.active.has(thread.id))
                .map((thread) =>
                    buildCard(
                        hostId,
                        thread,
                        context,
                        connected && host.currentArchived.has(thread.id),
                        true,
                        route,
                    ),
                ),
        ];
    }

    function projectCatalog() {
        return [...projectRoutes()].flatMap(([hostId, [route, host]]) =>
            [...host.projects.values()].map((project) => ({
                id: projectKey(hostId, project.id),
                hostId,
                hostLabel: hostLabel(hostId),
                remote: hostId !== "local",
                label: project.name,
                paths: project.roots.map(({ path }) => path),
                cached: host.projectRead !== true || !isLive(desktop, host),
                canCreate:
                    !hostManagementError(route) &&
                    host.projectRead === true &&
                    isLive(desktop, host),
                ...(hostId === "local" ? {} : { origin: "targetServer" }),
            })),
        );
    }

    function target(id: string) {
        const card = snapshot().sessions.find((row) => row.id === id);
        if (!card) throw new Error(unavailableCard(id));
        if (!card.canOpen) throw new Error("会话目前只显示缓存，请重新发现");
        return { card, connection: captureCardRoute(card) };
    }

    function captureCardRoute(card: Card): HostConnection {
        if (!projectManagementEnabled()) return desktop.capture(card.hostId);
        const routes = [
            card.hostId,
            ...runtime.projectAliases
                .filter(({ ssh }) => ssh === card.hostId)
                .map(({ control }) => control),
        ];
        for (const route of routes) {
            const host = runtime.hosts.get(route);
            if (!host || !isLive(desktop, host)) continue;
            const current = card.archived ? host.currentArchived : host.currentActive;
            if (current.has(card.threadId)) return desktop.captureProjectHost(route);
        }
        throw new Error("会话目前只显示缓存，请重新发现");
    }

    function requireAccount(account: string): void {
        if (!runtime.context || account !== accountKey(runtime.context))
            throw new Error("Codex 账号已变更");
    }

    function requiredScope(): string {
        if (runtime.accountScope === null) throw new Error("看板尚未读取当前账号");
        return runtime.accountScope;
    }

    function nativeSectionVersion(version: string | null): string {
        const suffix = sectionScopeSuffix(requiredScope());
        if (version?.endsWith(suffix)) return `${version.slice(0, -suffix.length)}]`;
        throw new Error("卡片位置或输入已更新，请刷新后重试");
    }

    async function freshContext(expected = requiredContext()): Promise<SidebarContext> {
        const account = accountKey(expected);
        const context = await desktop.context();
        requireAccount(account);
        if (account !== accountKey(context)) throw new Error("Codex 账号已变更");
        return context;
    }

    async function updateSession(edit: Edit) {
        if (runtime.editing.has(edit.id)) throw new Error("该卡片正在保存");
        runtime.editing.add(edit.id);
        let saved: Awaited<ReturnType<typeof updateCard>>;
        try {
            saved = await updateCard(edit);
        } finally {
            runtime.editing.delete(edit.id);
        }
        const { connection, account, settled, titleEnabled } = saved;
        if (
            settled.titleSyncPending &&
            accountKey(requiredContext()) === account &&
            runtime.records[edit.id]?.version === settled.version
        )
            await retryTitle(connection, settled.threadId);
        requireAccount(account);
        const context = requiredContext();
        const current =
            runtime.records[edit.id]?.version === settled.version
                ? runtime.hosts.get(settled.hostId)?.active.get(settled.threadId)
                : undefined;
        const session = current ? buildCard(settled.hostId, current, context, true) : settled;
        return {
            ok: true as const,
            session,
            titleEnabled,
            titlePending: session.titleSyncPending,
            titleError: session.titleSyncError,
        };
    }

    async function resolveEdit(edit: Edit) {
        const { card, connection } = target(edit.id);
        if (card.readOnly) throw new Error("此会话目前只读");
        const submittedSection = nativeSectionVersion(edit.sectionVersion);
        const context = await freshContext();
        const before = await desktop.read(connection, card.threadId, false);
        const latest = (await desktop.turns(connection, card.threadId, "summary")).data[0];
        await freshContext(context);
        desktop.assertCurrent(connection);
        const from = taskPlacement(context, card.hostId, before);
        const current = runtime.records[edit.id] ?? emptyRecord;
        const inputKey = turnInput(latest) ?? current.inputKey ?? null;
        if (changedInput(current, inputKey)) {
            await commitRecord(context, card.id, current.version, {
                ...current,
                inputKey,
                version: current.version + 1,
                inputVersion: current.inputVersion + 1,
            });
            publishThread(card.hostId, before);
            throw new Error("卡片位置或输入已更新，请刷新后重试");
        }
        if (
            !from.managed ||
            edit.version !== current.version ||
            edit.inputVersion !== current.inputVersion ||
            submittedSection !== from.version
        ) {
            throw new Error("卡片位置或输入已更新，请刷新后重试");
        }
        return { card, connection, context, before, from, latest, current, inputKey };
    }

    function reasonForEdit(
        edit: Edit,
        { card, context, from, current }: Awaited<ReturnType<typeof resolveEdit>>,
    ) {
        if (edit.state !== "deferred") return;
        if (!hostTasks()) moveDestination(context, card.hostId, edit.state, runtime.settings.mode);
        const saved =
            (hostTasks() ? current.state : presentState(context, from, runtime.settings.mode)) ===
            edit.state
                ? taskDeferred(current, from)
                : null;
        return requiredDeferReason(edit.deferReason, saved);
    }

    async function updateCard(edit: Edit) {
        const resolved = await resolveEdit(edit);
        const { card, connection, context, before, current } = resolved;
        const deferReason = reasonForEdit(edit, resolved);
        if (hostTasks() && edit.state !== null && !Object.hasOwn(visibleStates("four"), edit.state))
            throw new Error("未知的任务状态");
        const after = hostTasks()
            ? before
            : await moveCard(edit.state, connection, context, before);
        desktop.assertCurrent(connection);
        const nextContext = await freshContext(context);
        const record = manualRecord(
            edit,
            resolved,
            taskPlacement(nextContext, card.hostId, after),
            deferReason,
        );
        await commitRecord(context, card.id, current.version, record, {
            kind: "manual",
            state: edit.state,
        });
        runtime.context = nextContext;
        publishThread(card.hostId, after);
        return {
            connection,
            account: accountKey(context),
            settled: buildCard(card.hostId, after, nextContext, true),
            titleEnabled: runtime.settings.syncTitles,
        };
    }

    function manualRecord(
        edit: Edit,
        { current, inputKey, latest }: Awaited<ReturnType<typeof resolveEdit>>,
        position: Placement,
        deferReason: string | undefined,
    ): CardRecord {
        const shared = hostTasks();
        const manualTurnId = shared ? latest?.id : undefined;
        const title = runtime.settings.syncTitles && { state: edit.state };
        return {
            note: edit.note?.trim() ?? current.note,
            ...(shared && { state: edit.state }),
            version: current.version + 1,
            inputVersion: current.inputVersion,
            ...(inputKey === null ? {} : { inputKey, confirmedInputKey: inputKey }),
            ...(current.phaseKey ? { phaseKey: current.phaseKey } : {}),
            ...(latest && finalAnswer(latest) ? { previewTurnId: latest.id } : {}),
            manual: true,
            ...(manualTurnId && { manualTurnId }),
            selectedAt: Date.now() / 1000,
            ...deferredRecord(position, deferReason),
            ...(title && { title }),
        };
    }

    function deferredRecord(position: Placement, reason: string | undefined) {
        return reason === undefined
            ? {}
            : { deferred: { sectionVersion: position.version, reason } };
    }

    async function commitHostRecord(
        id: string,
        expected: number,
        record: CardRecord,
        account: string,
    ) {
        const { hostId, threadId } = cardThread(id);
        const target = currentTaskTarget(desktop.capture(hostId));
        const saved = { ...record, state: record.state ?? null };
        if (saved.version !== expected + 1) throw new Error("任务提交版本无效");
        try {
            await taskStore.write(target, threadId, saved);
        } catch (error) {
            if (isTaskConflict(error)) void refresh().catch(() => undefined);
            throw error;
        }
        requireAccount(account);
        if ((runtime.records[id]?.version ?? 0) < saved.version) runtime.records[id] = saved;
        publishSnapshot();
    }

    async function commitRecord(
        context: SidebarContext,
        id: string,
        expected: number,
        record: CardRecord,
        change?: RecordChange,
    ): Promise<void> {
        await freshContext(context);
        const account = accountKey(context);
        if (hostTasks()) return commitHostRecord(id, expected, record, account);
        await ports.save({
            account,
            id,
            expected,
            record,
            ...(change ? { change } : {}),
        });
        requireAccount(account);
        runtime.records[id] = record;
    }

    function publishThread(hostId: HostId, thread: Thread): void {
        runtime.changed.set(cardId({ hostId, threadId: thread.id }), ++runtime.changes);
        runtime.hosts.get(hostId)?.active.set(thread.id, thread);
    }

    function publishRestoredThread(hostId: HostId, thread: Thread): void {
        const host = runtime.hosts.get(hostId);
        host?.archived.delete(thread.id);
        host?.currentArchived.delete(thread.id);
        host?.currentActive.add(thread.id);
        publishThread(hostId, thread);
    }

    async function syncTitle(
        connection: HostConnection,
        threadId: ThreadId,
        id: string,
        record: CardRecord,
        state: BoardState | null,
        deadline: number,
    ): Promise<Thread | undefined> {
        const owner = await freshContext();
        const before = await desktop.read(
            connection,
            threadId,
            false,
            remainingTitleTime(deadline),
        );
        if (runtime.records[id] !== record || runtime.editing.has(id)) return;
        const current = before.name || before.preview.split("\n")[0] || threadId;
        const title = projectedTitle(current, state);
        if (title === current) return before;
        const context = await freshContext(owner);
        if (
            runtime.records[id] !== record ||
            runtime.editing.has(id) ||
            !runtime.settings.syncTitles
        )
            return;
        const position = placement(context, connection.hostId, before);
        if (!position.managed || presentState(context, position, runtime.settings.mode) !== state)
            return before;
        await desktop.rename(connection, threadId, title, remainingTitleTime(deadline));
        const after = await desktop.read(connection, threadId, false, remainingTitleTime(deadline));
        await freshContext(owner);
        if (after.name !== title) throw new Error("Codex 尚未读回更新后的标题");
        return after;
    }

    function titleKey(id: string): string {
        return JSON.stringify([accountKey(requiredContext()), id]);
    }

    async function retryTitle(connection: HostConnection, threadId: ThreadId): Promise<void> {
        if (!runtime.settings.syncTitles || !canWrite(runtime.settings, threadId)) return;
        const id = cardId({ hostId: connection.hostId, threadId });
        const record = runtime.records[id];
        const key = titleKey(id);
        if (!record?.title || runtime.titleInFlight.has(key) || runtime.editing.has(id)) return;
        runtime.titleInFlight.add(key);
        try {
            await resolveTitle(connection, threadId, id, record, record.title);
        } catch (error) {
            ports.proof("board-title-settlement-failed", {
                hostId: connection.hostId,
                threadId,
                error: errorText(error),
            });
        } finally {
            runtime.titleInFlight.delete(key);
        }
    }

    async function syncTitleWithinBudget(
        connection: HostConnection,
        threadId: ThreadId,
        id: string,
        record: CardRecord,
        state: BoardState | null,
    ) {
        const deadline = performance.now() + titleRpcBudgetMs;
        let timer: number | undefined;
        let updated: Thread | undefined;
        let failure: string | undefined;
        try {
            const timeout = new Promise<never>((_, reject) => {
                timer = window.setTimeout(
                    () => reject(new Error("Codex 标题同步超时")),
                    titleRpcBudgetMs,
                );
            });
            updated = await Promise.race([
                syncTitle(connection, threadId, id, record, state, deadline),
                timeout,
            ]);
            if (!updated) return;
            desktop.assertCurrent(connection);
        } catch (error) {
            failure = errorText(error);
        } finally {
            window.clearTimeout(timer);
        }
        return { updated, failure };
    }

    function scheduleTitleRetry(id: string, version: number, failure: string | undefined) {
        if (failure)
            runtime.nextTitleAttempt.set(id, { version, at: Date.now() + titleRetryDelayMs });
        else runtime.nextTitleAttempt.delete(id);
    }

    async function resolveTitle(
        connection: HostConnection,
        threadId: ThreadId,
        id: string,
        record: CardRecord,
        title: NonNullable<CardRecord["title"]>,
    ): Promise<void> {
        const account = accountKey(requiredContext());
        const sync = await syncTitleWithinBudget(connection, threadId, id, record, title.state);
        if (!sync) return;
        const { updated, failure } = sync;
        if (!isCurrentTitleRecord(account, id, record)) return;
        scheduleTitleRetry(id, record.version, failure);
        if (hostTasks() && shouldRecordTitleResult(title, failure))
            return resolveHostTitle(connection, id, record, title, sync);
        if (!(await resolveLegacyTitle(account, id, record, title, failure))) return;
        if (updated && !failure && !runtime.editing.has(id))
            publishThread(connection.hostId, updated);
    }

    function shouldRecordTitleResult(
        title: NonNullable<CardRecord["title"]>,
        failure: string | undefined,
    ) {
        return failure === undefined || failure !== title.error;
    }

    async function resolveLegacyTitle(
        account: string,
        id: string,
        record: CardRecord,
        title: NonNullable<CardRecord["title"]>,
        failure: string | undefined,
    ) {
        if (!shouldRecordTitleResult(title, failure)) return true;
        const changed = await ports.settleTitle(
            titleSettlement(account, id, record.version, failure),
        );
        if (!changed || runtime.records[id] !== record) return false;
        runtime.records[id] = settledTitleRecord(record, title, failure);
        return true;
    }

    async function resolveHostTitle(
        connection: HostConnection,
        id: string,
        record: CardRecord,
        title: NonNullable<CardRecord["title"]>,
        { updated, failure }: NonNullable<Awaited<ReturnType<typeof syncTitleWithinBudget>>>,
    ) {
        await commitRecord(requiredContext(), id, record.version, {
            ...settledTitleRecord(record, title, failure),
            version: record.version + 1,
        });
        if (updated && !failure) publishThread(connection.hostId, updated);
    }

    function isCurrentTitleRecord(account: string, id: string, record: CardRecord): boolean {
        return (
            runtime.context !== undefined &&
            accountKey(runtime.context) === account &&
            runtime.records[id] === record
        );
    }

    async function moveCard(
        state: BoardState | null,
        connection: HostConnection,
        context: SidebarContext,
        before: Thread,
    ): Promise<Thread> {
        const source = placement(context, connection.hostId, before);
        if (
            before.section?.name !== oldArchiveSection &&
            presentState(context, source, runtime.settings.mode) === state
        )
            return before;
        const destination = moveDestination(
            context,
            connection.hostId,
            state,
            runtime.settings.mode,
        );
        let failure: unknown;
        try {
            await desktop.move(
                connection,
                { accountId: context.accountId, userId: context.userId },
                before.id,
                source.sectionId,
                destination,
            );
        } catch (error) {
            failure = error;
        }
        const after = await desktop.read(connection, before.id, false);
        const fresh = await freshContext(context);
        const proof = moveProof(connection.hostId, before, after, fresh, destination);
        ports.proof("board-native-move", proof);
        if (!proof.confirmed) throw new Error(unconfirmed(failure, "Codex 尚未确认原生位置"));
        runtime.context = fresh;
        return after;
    }

    async function open(id: string, besideBoard = false): Promise<{ ok: true }> {
        const { card, connection } = target(id);
        const context = await freshContext();
        await desktop.read(connection, card.threadId, false);
        await freshContext(context);
        desktop.assertCurrent(connection);
        await desktop.navigate({
            kind: "open",
            accountId: context.accountId,
            userId: context.userId,
            hostId: connection.hostId,
            threadId: card.threadId,
            ...(besideBoard ? { besideBoard: true } : {}),
        });
        requireAccount(accountKey(context));
        if (!besideBoard) ports.closePage();
        return { ok: true };
    }

    async function preview(id: string) {
        const { card, connection } = target(id);
        const context = await freshContext();
        const result = await previewReply(desktop, connection, card.threadId);
        await freshContext(context);
        desktop.assertCurrent(connection);
        return result;
    }

    function findProject(id: string) {
        const owner = projectKeyHost(id);
        if (owner) requireManagedHost(owner);
        for (const [hostId, host] of runtime.hosts) {
            const project = [...host.projects.values()].find(
                (row) => projectKey(hostId, row.id) === id,
            );
            if (!project) continue;
            if (!host.projectRead || !isLive(desktop, host))
                throw new Error("项目当前仅有缓存，请重新发现");
            return { hostId, project };
        }
        throw new Error("项目已变更，请刷新后选择");
    }

    function todoTarget(request: TodoOpenRequest) {
        const selected = request.projectId ? findProject(request.projectId) : null;
        const hostId = draftHost(desktop, request.hostId, selected?.hostId);
        return {
            hostId,
            projectId: selected?.project.id ?? null,
            roots: selected?.project.roots.map(({ path }) => path) ?? [],
        };
    }

    async function verifyTodoTarget(
        target: Pick<TodoTarget, "hostId" | "projectId">,
        connection: HostConnection,
    ) {
        if (target.hostId !== connection.hostId) throw new Error("TODO 的执行主机已变更");
        if (!target.projectId) return { ...target, roots: [] };
        const project = (await readHostProjects(connection)).get(target.projectId);
        if (!project) throw new Error("项目已变更，请刷新后选择");
        return { ...target, roots: project.roots.map(({ path }) => path) };
    }

    async function placeTodoThread(
        owner: SidebarContext,
        current: TodoStoreTarget,
        record: TodoRecord,
    ) {
        const { connection } = current;
        const phase = record.phase;
        if (phase.kind !== "placing") throw new Error("TODO 尚未确认启动");
        const context = await freshContext(owner);
        const to = sectionFor(context, "in_progress", connection.hostId);
        if (!to) throw new Error("Codex 侧栏缺少唯一的「进行中」分区");
        const before = await desktop.read(connection, phase.threadId, false);
        if (before.cwd !== phase.cwd || before.projectId !== record.target.projectId)
            throw new Error("TODO 会话的项目或工作目录不一致");
        const previous = placement(context, connection.hostId, before);
        if (previous.sectionId !== to) {
            if (before.section && !previous.sectionId) throw new Error("TODO 会话已有其他归列");
            await desktop.move(connection, context, before.id, previous.sectionId, to);
        }
        const verified = await freshContext(owner);
        const after = await desktop.read(connection, phase.threadId, false);
        if (placement(verified, connection.hostId, after).sectionId !== to)
            throw new Error("Codex 尚未确认 TODO 会话归列");
        await placeTodoTask(verified, connection, after.id);
        return after;
    }

    async function placeTodoTask(
        owner: SidebarContext,
        connection: HostConnection,
        threadId: ThreadId,
    ) {
        if (!hostTasks()) return;
        const id = cardId({ hostId: connection.hostId, threadId });
        const target = currentTaskTarget(connection);
        if (!(await taskStore.heads(target)).versions.has(threadId))
            await commitRecord(owner, id, 0, { ...emptyRecord, version: 1, state: "in_progress" });
    }

    function persistDraft(record: DraftRecord): Promise<DraftRecord> {
        return archive.change((old) => ({ next: stageDraft(old, record), result: record }));
    }

    function resetDraft(input: DraftInput) {
        const draft = unresolvedDrafts(runtime.ledger).find(
            ({ project, requestId }) =>
                project === input.projectId && requestId === input.requestId,
        );
        if (!input.confirmed || !draft) throw new Error("请确认并核对待恢复的新建请求");
        return persistDraft({ ...draft, stage: "abandoned" }).then(() => ({ ok: true }));
    }

    type ShowDraft = () => void | Promise<void>;

    async function resumeDraft(input: DraftInput, draft: DraftRecord, showDraft?: ShowDraft) {
        const owner = requiredContext();
        const requestId = draft.requestId;
        const pending = { ok: false, pending: true, requestId };
        if (input.requestId !== requestId || !draft.threadId) {
            return { ...pending, error: "请先在 Codex 核对这个旧新建请求的结果" };
        }
        const { hostId } = findProject(draft.project);
        if (input.hostId && input.hostId !== hostId) throw new Error("选定的 Codex 连接不可用");
        const card = snapshot().sessions.find(
            (row) => row.hostId === hostId && row.threadId === draft.threadId,
        );
        if (!card) return { ...pending, error: "原会话尚未读回，请核对连接后刷新" };
        await open(card.id, showDraft !== undefined);
        await freshContext(owner);
        await persistDraft({ ...draft, stage: "opened" });
        await showDraft?.();
        return { ok: true, requestId };
    }

    async function launchDraft(
        input: DraftInput,
        owner: SidebarContext,
        showDraft?: ShowDraft,
        record?: DraftRecord,
    ) {
        const { projectId } = input;
        const { accountId, userId } = await freshContext(owner);
        const selected = projectId ? findProject(projectId) : null;
        const host = draftHost(desktop, input.hostId, selected?.hostId);
        const connection = desktop.capture(host);
        const result = await desktop.navigate({
            kind: "new",
            accountId,
            userId,
            hostId: host,
            projectId: selected?.project.id ?? null,
            roots: selected?.project.roots.map(({ path }) => path) ?? [],
        });
        await freshContext(owner);
        desktop.assertCurrent(connection);
        const draftId = confirmedDraftId(host, result);
        if (record && result !== "registration") await persistDraft({ ...record, stage: "opened" });
        if (selected && draftId) {
            void assignNewLocalThread(owner, connection, draftId, selected.project.id).catch(
                (error: unknown) => {
                    ports.proof("board-new-project-assignment-failed", { error: errorText(error) });
                },
            );
        }
        if (showDraft && result !== "registration") await showDraft();
        else ports.closePage();
        return {
            ok: true,
            registration: result === "registration",
            ...(input.operationId ? { operationId: input.operationId } : {}),
        };
    }

    async function assignNewLocalThread(
        owner: SidebarContext,
        connection: HostConnection,
        draftId: string,
        projectId: string,
    ) {
        const result = await desktop.navigate({
            kind: "draft",
            accountId: owner.accountId,
            userId: owner.userId,
            draftId,
        });
        if (result === null) return;
        if (typeof result !== "string") throw new Error("Codex 草稿回执无效");
        const { hostId, threadId } = cardThread(result);
        if (hostId !== connection.hostId) throw new Error("Codex 草稿回执主机不一致");
        const before = await waitForUnassignedThread(owner, connection, threadId);
        if (!before) return;
        const { project } = findProject(projectId);
        const roots = project.roots.map(({ path }) => path);
        if (!(await desktop.matchesLocalProjectRoot(before.cwd, roots))) return;
        await freshContext(owner);
        const latest = await desktop.read(connection, threadId, false);
        if (latest.projectId !== null || latest.cwd !== before.cwd) return;
        const after = await confirmProject(connection, latest, project.id);
        await freshContext(owner);
        desktop.assertCurrent(connection);
        publishThread(hostId, after);
    }

    async function waitForUnassignedThread(
        owner: SidebarContext,
        connection: HostConnection,
        threadId: ThreadId,
    ) {
        for (let attempt = 0; attempt < 20; attempt++) {
            await freshContext(owner);
            const before = await desktop.read(connection, threadId, false);
            if (
                !interactiveThread(before) ||
                !canWrite(runtime.settings, threadId) ||
                before.projectId !== null
            )
                return;
            if ((await desktop.turns(connection, threadId, "summary")).data.length) return before;
            await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
        }
        throw new Error("尚未读到新会话的首条消息");
    }

    async function createTrackedDraft(
        input: DraftInput,
        owner: SidebarContext,
        draft: DraftRecord,
        showDraft?: ShowDraft,
    ) {
        const record = await persistDraft(draft);
        try {
            return await launchDraft(input, owner, showDraft, record);
        } catch (error) {
            return {
                ok: false,
                pending: true,
                operationId: record.requestId,
                error: errorText(error),
            };
        }
    }

    async function create(input: DraftInput, showDraft?: ShowDraft) {
        const owner = requiredContext();
        requireRequestedHost(input.hostId);
        const { projectId, operationId } = input;
        const draft = unresolvedDrafts(runtime.ledger).find(
            ({ project, source }) => project === projectId && source === "legacy",
        );
        if (draft) return resumeDraft(input, draft, showDraft);
        if (input.requestId) throw new Error("旧新建请求已结束，请重新选择目标");
        if (!operationId) return launchDraft(input, owner, showDraft);
        return openTrackedDraft(input, owner, projectId, operationId, showDraft);
    }

    async function openTrackedDraft(
        input: DraftInput,
        owner: SidebarContext,
        projectId: string | undefined,
        operationId: string,
        showDraft?: ShowDraft,
    ) {
        if (!projectId || !/^[0-9a-f-]{36}$/i.test(operationId))
            throw new Error("新建操作 ID 无效");
        if (input.hostId && projectKeyHost(projectId) !== input.hostId)
            throw new Error("选定的 Codex 连接不可用");
        return trackDraft(input, owner, projectId, operationId, showDraft);
    }

    async function trackDraft(
        input: DraftInput,
        owner: SidebarContext,
        projectId: string,
        operationId: string,
        showDraft?: ShowDraft,
    ) {
        const key = JSON.stringify([accountKey(owner), operationId]);
        const opening = runtime.openingDrafts.get(key);
        if (opening) {
            if (opening.projectId !== projectId) throw new Error("新建操作已用于其他项目");
            return opening.result;
        }
        const existing = runtime.ledger.pendingDrafts?.find(
            ({ requestId }) => requestId === operationId,
        );
        if (existing?.project !== undefined && existing.project !== projectId)
            throw new Error("新建操作已用于其他项目");
        if (existing?.stage === "opened") return { ok: true, operationId };
        const result = createTrackedDraft(
            input,
            owner,
            {
                project: projectId,
                requestId: operationId,
                stage: "starting",
                threadId: null,
                source: "native",
            },
            showDraft,
        );
        runtime.openingDrafts.set(key, { projectId, result });
        try {
            return await result;
        } finally {
            runtime.openingDrafts.delete(key);
        }
    }

    async function assign(id: string, projectId: string): Promise<{ ok: true }> {
        const { card, connection } = target(id);
        const { hostId, project } = findProject(projectId);
        validateProjectAssignment(card, hostId, project);
        const context = await freshContext();
        const before = await desktop.read(connection, card.threadId, false);
        if (
            before.cwd !== card.cwd ||
            (before.projectId !== null && before.projectId !== project.id)
        )
            throw new Error("项目归属已变更，请刷新后重试");
        await freshContext(context);
        const actual = await confirmProject(connection, before, project.id);
        await freshContext(context);
        desktop.assertCurrent(connection);
        publishThread(hostId, actual);
        return { ok: true };
    }

    async function confirmProject(connection: HostConnection, before: Thread, projectId: string) {
        let failure: unknown;
        if (before.projectId !== projectId) {
            try {
                await desktop.assignProject(connection, before.id, projectId);
            } catch (error) {
                failure = error;
            }
        }
        const actual =
            before.projectId === projectId
                ? before
                : await desktop.read(connection, before.id, false);
        if (actual.projectId !== projectId || actual.cwd !== before.cwd)
            throw new Error(unconfirmed(failure, "Codex 尚未确认项目归属"));
        return actual;
    }

    async function writeLedger(next: BoardLedger): Promise<void> {
        const context = await freshContext();
        const account = accountKey(context);
        await ports.writeLedger(account, next);
        requireAccount(account);
        runtime.ledger = next;
    }

    function sortColumn(state: string, requested: SortPreference) {
        if (
            !Object.hasOwn(visibleStates(runtime.settings.mode), state) ||
            requested.field !== "updated_at" ||
            !["asc", "desc"].includes(requested.direction)
        )
            throw new Error("排序不合法");
        return archive.change((old) => {
            const current = old.columnSorts[state];
            if (requested.version !== (current?.version ?? 0))
                throw new Error("排序已变更，请刷新");
            const preference = {
                field: requested.field,
                direction: requested.direction,
                version: requested.version + 1,
            };
            return {
                next: { ...old, columnSorts: { ...old.columnSorts, [state]: preference } },
                result: { ok: true, state, preference },
            };
        });
    }

    async function verifyArchive(item: ArchiveItem) {
        const { card, connection } = target(item.id);
        if (!card.canArchive || runtime.editing.has(item.id))
            throw new ArchivePreconditionError(card.archiveReason ?? "卡片正在更新，请稍后重试");
        const context = await freshContext();
        const before = await desktop.read(connection, card.threadId, false);
        const latest = (await desktop.turns(connection, card.threadId, "summary")).data[0];
        requireAccount(accountKey(context));
        const position = taskPlacement(context, card.hostId, before);
        const record = runtime.records[item.id] ?? emptyRecord;
        if (hostTasks()) await verifySharedVersion(connection, card.threadId, record.version);
        verifyArchiveVersion(item, record, position);
        verifyArchiveInput(item, before, latest);
        const confirmed = (await desktop.turns(connection, card.threadId, "notLoaded")).data[0];
        if (confirmed?.id !== latest?.id || confirmed?.status !== latest?.status)
            throw new NewInputError("归档核对期间最新轮次已变更");
        const after = await desktop.read(connection, card.threadId, false);
        verifyArchiveInput(item, after, latest);
        if (after.updatedAt !== before.updatedAt)
            throw new NewInputError("归档核对期间会话发生了变化，请核对后重试");
        if (taskPlacement(context, card.hostId, after).version !== position.version)
            throw new ArchivePreconditionError("归档核对期间会话位置已变更");
        await freshContext(context);
        desktop.assertCurrent(connection);
        return { connection, context, threadId: after.id };
    }

    function verifyArchiveVersion(item: ArchiveItem, record: CardRecord, position: Placement) {
        if (
            item.version !== record.version ||
            item.sectionVersion !== position.version ||
            item.inputVersion !== record.inputVersion
        )
            throw new NewInputError("卡片状态、位置或输入已更新，请刷新后重试");
    }

    function verifyArchiveInput(item: ArchiveItem, before: Thread, latest: Turn | undefined) {
        const blocked = runtimeArchiveBlock(before.status);
        if (blocked) throw new ArchivePreconditionError(blocked);
        if (latest?.status === "inProgress") throw new ArchivePreconditionError("最新轮次正在执行");
        if (item.turnId !== undefined && item.turnId !== (latest?.id ?? null))
            throw new NewInputError("出现了更新的轮次，请核对后再归档");
        if (item.inputKey !== undefined && item.inputKey !== turnInput(latest))
            throw new NewInputError("最新轮次增加或修改了输入，请核对后再归档");
        if (
            item.turnId === undefined &&
            item.updatedAt !== undefined &&
            (latest?.startedAt ?? 0) > item.updatedAt
        )
            throw new NewInputError("出现了更新的轮次，请核对后再归档");
    }

    async function verifySharedVersion(
        connection: HostConnection,
        threadId: ThreadId,
        version: number,
    ) {
        const target = currentTaskTarget(connection);
        if (((await taskStore.heads(target)).versions.get(threadId) ?? 0) !== version)
            throw new Error("目标主机的任务状态已更新");
    }

    async function archiveThread(item: ArchiveItem): Promise<void> {
        const { connection, card } = archiveTarget(item.id);
        const claim = await claimThreadArchive(connection, card.threadId).catch(
            archivePrecondition,
        );
        try {
            const verified = await verifyArchive(item).catch(archivePrecondition);
            if (verified.connection.epoch !== connection.epoch)
                throw new ArchivePreconditionError("归档核对期间连接已变更");
            requireArchiveCurrent(connection, verified.context);
            await desktop.setArchived(connection, card.threadId, true);
            await freshContext(verified.context);
        } catch (error) {
            if (!definiteArchiveFailure(error)) throw error;
            await claim?.settle();
            archivePrecondition(error);
        }
    }

    function requireArchiveCurrent(connection: HostConnection, context: SidebarContext) {
        try {
            requireAccount(accountKey(context));
            desktop.assertCurrent(connection);
        } catch (error) {
            archivePrecondition(error);
        }
    }

    function archiveTarget(id: string) {
        try {
            return target(id);
        } catch (error) {
            return archivePrecondition(error);
        }
    }

    async function claimThreadArchive(connection: HostConnection, threadId: ThreadId) {
        if (!hostTasks()) return;
        const store = currentTaskTarget(connection);
        const claim = await taskStore.archiveClaim(store, threadId);
        runtime.hosts.get(connection.hostId)?.archiveClaims?.set(threadId, claim);
        return {
            async settle() {
                await taskStore.settleArchiveClaim(store, claim);
                claim.settled = true;
            },
        };
    }

    function archivePrecondition(error: unknown): never {
        if (error instanceof ArchivePreconditionError) throw error;
        throw new ArchivePreconditionError(errorText(error));
    }

    function definiteArchiveFailure(error: unknown) {
        return error instanceof ArchivePreconditionError || isDefiniteNativeWriteFailure(error);
    }

    async function reconcileArchiveDirectory(connection: HostConnection, host: HostSnapshot) {
        const confirmed = new Set(
            [...host.currentArchived].map((threadId) =>
                cardId({ hostId: connection.hostId, threadId }),
            ),
        );
        await archive.reconcile(confirmed);
        if (!host.taskStore) return;
        for (const threadId of host.currentArchived) {
            const claim = host.archiveClaims?.get(threadId);
            if (claim && !claim.settled) {
                try {
                    await taskStore.settleArchiveClaim(host.taskStore, claim);
                    claim.settled = true;
                } catch (error) {
                    host.taskError = errorText(error);
                }
            }
        }
    }

    async function isArchived(id: string): Promise<boolean> {
        const owner = requiredContext();
        const { hostId, threadId } = cardThread(id);
        const archived = new Map<ThreadId, Thread>();
        let connection: HostConnection;
        try {
            connection = desktop.capture(hostId);
            await readPages(connection, true, archived);
        } catch (error) {
            throw new ArchiveReadUnavailable(errorText(error));
        }
        await freshContext(owner);
        try {
            desktop.assertCurrent(connection);
        } catch (error) {
            throw new ArchiveReadUnavailable(errorText(error));
        }
        const verified = archived.has(threadId);
        const host = runtime.hosts.get(hostId);
        if (host) {
            if (verified) host.currentActive.delete(threadId);
            mergeArchives(host, archived);
            if (verified) await reconcileArchiveDirectory(connection, host);
        }
        return verified;
    }

    function archivedTarget(id: string) {
        const result = target(id);
        const receipt = archiveHistory(archive.batches()).get(id);
        if (!result.card.archived || !receipt) throw new Error("当前目录未确认该插件归档");
        return { ...result, receipt };
    }

    async function readArchived(id: string) {
        const { card, connection } = archivedTarget(id);
        const context = await freshContext();
        const thread = await desktop.read(connection, card.threadId, true);
        await freshContext(context);
        desktop.assertCurrent(connection);
        return {
            turns: thread.turns.map(({ id: turnId, status, items }) => ({
                id: turnId,
                status,
                messages: items.flatMap((item) => {
                    const text =
                        item.type === "userMessage"
                            ? item.content
                                  ?.filter(({ type }) => type === "text")
                                  .map((content) => content.text ?? "")
                                  .join("\n")
                            : item.type === "agentMessage"
                              ? item.text
                              : undefined;
                    return text?.trim() ? [{ id: item.id, role: item.type, text }] : [];
                }),
            })),
        };
    }

    function archiveRestoreIntent(id: string, intent: ArchiveRestore | undefined) {
        return archive.change((old) => {
            const next = { ...old.archiveRestores };
            if (intent) next[id] = intent;
            else delete next[id];
            return { next: { ...old, archiveRestores: next }, result: undefined };
        });
    }

    function restoreState(card: Card, receipt: ArchiveItem, context: SidebarContext): BoardState {
        const state = receipt.state ?? card.state;
        if (!state || !Object.hasOwn(visibleStates(runtime.settings.mode), state)) return "review";
        if (hostTasks()) return state;
        const destination = sectionFor(context, state, card.hostId);
        return destination && (!receipt.sectionVersion || card.state === state) ? state : "review";
    }

    async function activeThread(connection: HostConnection, threadId: ThreadId) {
        const active = new Map<ThreadId, Thread>();
        await readPages(connection, false, active);
        desktop.assertCurrent(connection);
        return active.get(threadId);
    }

    async function unarchiveOnce(
        connection: HostConnection,
        threadId: ThreadId,
        id: string,
        intent: ArchiveRestore,
    ) {
        const existing = await activeThread(connection, threadId);
        if (existing) return { thread: existing, place: intent.sent === true };
        if (intent.sent) throw new Error("宿主尚未确认恢复，重新连接后可以再次核对");
        if (!(await isArchived(id))) throw new Error("宿主未确认此会话仍在归档中");
        await archiveRestoreIntent(id, { ...intent, sent: true });
        try {
            await desktop.setArchived(connection, threadId, false);
        } catch (error) {
            return recoverRestoreFailure(connection, threadId, id, intent, error);
        }
        const restored = await activeThread(connection, threadId);
        if (!restored) throw new Error("宿主尚未确认会话回到活动目录");
        return { thread: restored, place: true };
    }

    async function recoverRestoreFailure(
        connection: HostConnection,
        threadId: ThreadId,
        id: string,
        intent: ArchiveRestore,
        error: unknown,
    ) {
        if (definiteArchiveFailure(error)) await archiveRestoreIntent(id, intent);
        else {
            const restored = await activeThread(connection, threadId);
            if (restored) return { thread: restored, place: true };
        }
        throw error;
    }

    async function placeRestoredThread(
        connection: HostConnection,
        context: SidebarContext,
        thread: Thread,
        state: BoardState,
    ) {
        const { hostId } = connection;
        if (!hostTasks())
            return thread.section?.name === labels[state]
                ? thread
                : moveCard(state, connection, context, thread);
        const id = cardId({ hostId, threadId: thread.id });
        const record = runtime.records[id] ?? emptyRecord;
        if (record.state === state) return thread;
        if (record.state && record.state !== "review") return thread;
        if (state === "review" && (!thread.section || thread.section.name === oldArchiveSection))
            thread = await moveCard(state, connection, context, thread);
        await commitRecord(context, id, record.version, {
            ...record,
            state,
            version: record.version + 1,
        });
        return thread;
    }

    async function restoreArchived(id: string) {
        if (runtime.restoring.has(id)) throw new Error("会话正在恢复");
        runtime.restoring.add(id);
        try {
            return await restoreArchivedOnce(id);
        } finally {
            runtime.restoring.delete(id);
            publishSnapshot();
        }
    }

    async function restoreArchivedOnce(id: string) {
        const context = await freshContext();
        const { card, connection } = target(id);
        if (
            !canWrite(runtime.settings, card.threadId) ||
            (hostTasks() && !canEditHostTasks(runtime.hosts.get(card.hostId)))
        )
            throw new Error("此会话当前只读，无法恢复");
        let intent = runtime.ledger.archiveRestores?.[id];
        if (!intent) {
            const { receipt } = archivedTarget(id);
            intent = { state: restoreState(card, receipt, context) };
        }
        const { thread: restored, place } = await unarchiveOnce(
            connection,
            card.threadId,
            id,
            intent,
        );
        await freshContext(context);
        publishRestoredThread(card.hostId, restored);
        if (!place) return { restored: true };
        try {
            const placed = await placeRestoredThread(connection, context, restored, intent.state);
            publishThread(card.hostId, placed);
            await archiveRestoreIntent(id, undefined);
            return { restored: true };
        } catch (error) {
            return {
                restored: true,
                message: `会话已恢复，当前位置 ${restored.section?.name ?? "未归列"}。${errorText(error)}`,
            };
        }
    }

    async function requestArchive(path: string, body: object | undefined) {
        await freshContext();
        const args = body as
            | (Partial<ArchiveTarget> & { attemptId?: string; batchId?: unknown })
            | undefined;
        if (path === "/api/archive-batches" && (!body || !Object.keys(body).length))
            return { batches: archive.batches() };
        if (!args?.id) throw new Error("缺少归档批次或会话 ID");
        switch (path) {
            case "/api/archive-batches/check":
                return { batch: await archive.check(args.id) };
            case "/api/archive":
                if (args.batchId === undefined && args.attemptId && args.updatedAt !== undefined)
                    return { item: await submitArchive(args as ArchiveTarget, args.attemptId) };
                break;
            case "/api/archive-read":
                return readArchived(args.id);
            case "/api/archive-restore":
                return restoreArchived(args.id);
        }
        throw new Error("归档请求不完整");
    }

    async function submitArchive(args: ArchiveTarget, attemptId: string) {
        const previous = archive.batches().find(({ id }) => id === attemptId);
        if (previous?.single && previous.items[0]?.id === args.id) return previous.items[0];
        const candidate = { ...args, sectionVersion: args.sectionVersion ?? null };
        const { card } = target(candidate.id);
        if (card.archivePending || card.archiveRestorePending)
            throw new Error("会话已有操作待核对，请稍后再试");
        try {
            return await archive.single(
                { ...candidate, state: card.state, title: card.title },
                attemptId,
            );
        } finally {
            publishSnapshot();
        }
    }

    function archiveMoveIntent(id: string, move: ArchiveMove) {
        return archive.change((old) => ({
            next: { ...old, archiveMoves: { ...old.archiveMoves, [id]: move } },
            result: undefined,
        }));
    }

    function archiveMoveDecision(context: SidebarContext, hostId: HostId, thread: Thread) {
        const id = cardId({ hostId, threadId: thread.id });
        const state = migratedState(runtime.records[id]?.state);
        return archiveMigrationDecision(
            context,
            hostId,
            thread,
            runtime.ledger.archiveMoves?.[id],
            canWrite(runtime.settings, thread.id) &&
                (!hostTasks() ||
                    (Boolean(runtime.hosts.get(hostId)?.taskStore) &&
                        (!state || state === "review"))),
        );
    }

    async function confirmArchiveMove(
        context: SidebarContext,
        connection: HostConnection,
        thread: Thread,
        from: LogicalSectionId,
        to: LogicalSectionId,
    ) {
        await desktop.move(connection, context, thread.id, from, to);
        const after = await desktop.read(connection, thread.id, false);
        const fresh = await freshContext(context);
        const proof = moveProof(connection.hostId, thread, after, fresh, to);
        ports.proof("board-archive-section-move", proof);
        if (!proof.confirmed) throw new Error("宿主尚未确认原生分区");
        return { after, version: placement(fresh, connection.hostId, after).version };
    }

    async function migrateArchiveCard(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
    ) {
        const { hostId } = connection;
        const id = cardId({ hostId, threadId: thread.id });
        const before = await desktop.read(connection, thread.id, false);
        const fresh = await freshContext(context);
        const decision = archiveMoveDecision(fresh, hostId, before);
        if (decision.action === "unchanged") return;
        if (decision.action === "conflict") throw new Error(decision.reason);
        if (decision.action === "observed") {
            await saveMigratedArchiveState(fresh, id);
            await archiveMoveIntent(id, {
                ...decision.attempt,
                observed: placement(fresh, hostId, before).version,
            });
            return;
        }
        if (placement(fresh, hostId, thread).version !== decision.attempt.before)
            throw new Error("卡片在重新核对时已移动");
        await archiveMoveIntent(id, decision.attempt);
        const { attempt } = decision;
        const { after, version } = await confirmArchiveMove(
            fresh,
            connection,
            before,
            attempt.from,
            attempt.to,
        );
        publishThread(hostId, after);
        await saveMigratedArchiveState(fresh, id);
        await archiveMoveIntent(id, { ...attempt, after: version });
    }

    async function saveMigratedArchiveState(context: SidebarContext, id: string) {
        if (!hostTasks()) return;
        const current = runtime.records[id];
        if (current?.state === "review") return;
        if (current?.state) throw new Error("会话已在看板移入其他位置");
        const previous = current ?? runtime.migrationRecords[id] ?? emptyRecord;
        await commitRecord(context, id, current?.version ?? 0, {
            ...previous,
            state: "review",
            version: (current?.version ?? 0) + 1,
        });
    }

    async function migrateArchiveHost(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        if (!host.scanComplete) return;
        const failures: string[] = [];
        for (const threadId of host.currentActive) {
            if (!runtime.ledger.archiveMigrationEnabled) break;
            const thread = host.active.get(threadId);
            if (!thread) continue;
            const failure = await migrateEditableArchiveCard(connection, thread, context);
            if (failure) failures.push(failure);
        }
        if (failures.length) host.archiveMigrationError = failures.join("\n");
    }

    async function migrateEditableArchiveCard(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
    ): Promise<string | undefined> {
        const { hostId } = connection;
        const id = cardId({ hostId, threadId: thread.id });
        if (
            runtime.editing.has(id) ||
            archiveMoveDecision(context, hostId, thread).action === "unchanged"
        )
            return undefined;
        runtime.editing.add(id);
        try {
            await migrateArchiveCard(connection, thread, context);
        } catch (error) {
            return `${thread.name ?? thread.id}：${errorText(error)}`;
        } finally {
            runtime.editing.delete(id);
        }
        return undefined;
    }

    async function archiveMigrationHostPreview(hostId: HostId, context: SidebarContext) {
        const old = archive
            .batches()
            .flatMap(({ items }) => items)
            .filter(({ id }) => cardThread(id).hostId === hostId);
        const pending = [
            ...new Set(old.filter(({ status }) => status === "pending").map(({ id }) => id)),
        ];
        const unsubmitted = [
            ...new Set(old.filter(({ status }) => status === "awaiting").map(({ id }) => id)),
        ];
        try {
            const connection = desktop.capture(hostId);
            const active = new Map<ThreadId, Thread>();
            await readPages(connection, false, active);
            desktop.assertCurrent(connection);
            const candidates = [...active.values()]
                .flatMap((thread) => {
                    const id = cardId({ hostId, threadId: thread.id });
                    const decision = archiveMoveDecision(context, hostId, thread);
                    if (decision.action === "unchanged") return [];
                    return [{ id, title: thread.name ?? thread.preview, ...decision }];
                })
                .sort((left, right) => left.id.localeCompare(right.id));
            return { hostId, available: true, candidates, pending, unsubmitted };
        } catch (error) {
            return {
                hostId,
                available: false,
                cachedLegacyCards: cachedArchiveMigrationCards(hostId),
                error: errorText(error),
                pending,
                unsubmitted,
            };
        }
    }

    function cachedArchiveMigrationCards(hostId: HostId) {
        const all = [...runtime.legacyCachedCards, ...runtime.taskCache.values()];
        const cards = all.filter(
            (card) => card.hostId === hostId && !card.archived && card.legacyArchivePlacement,
        );
        return [
            ...new Map(
                cards.map((card) => {
                    const id = cardId(card);
                    return [id, { id, title: card.title }];
                }),
            ).values(),
        ].sort((left, right) => left.id.localeCompare(right.id));
    }

    async function archiveMigrationPreview() {
        const context = await freshContext();
        const hosts = [
            ...new Set([
                ...desktop.knownHosts(),
                ...runtime.hosts.keys(),
                ...runtime.legacyCachedCards.map(({ hostId }) => hostId),
                ...[...runtime.taskCache.values()].map(({ hostId }) => hostId),
            ]),
        ]
            .filter((host) => !hostManagementError(host))
            .sort();
        const report = {
            accountScope: requiredScope(),
            enabled: runtime.ledger.archiveMigrationEnabled === true,
            hosts: await Promise.all(
                hosts.map((host) => archiveMigrationHostPreview(host, context)),
            ),
            completed: Object.entries(runtime.ledger.archiveMoves ?? {}).sort(([left], [right]) =>
                left.localeCompare(right),
            ),
        };
        await freshContext(context);
        const consent = {
            ...report,
            hosts: report.hosts.map(({ error: _diagnostic, ...host }) => host),
        };
        return { ...report, token: await scopeDigest(JSON.stringify(consent)) };
    }

    function archiveMigrationEnabled(enabled: boolean) {
        return archive.change((old) => ({
            next: { ...old, archiveMigrationEnabled: enabled },
            result: undefined,
        }));
    }

    async function rollbackArchiveMoves(context: SidebarContext) {
        const results = [];
        for (const [id, move] of Object.entries(runtime.ledger.archiveMoves ?? {})) {
            if (move.rolledBack || !move.after) continue;
            const { hostId, threadId } = cardThread(id);
            try {
                const connection = desktop.capture(hostId);
                const before = await activeThread(connection, threadId);
                const fresh = await freshContext(context);
                if (!before || !canRollbackArchiveMove(fresh, hostId, before, move))
                    throw new Error("原生分区或会话位置已变更");
                const { after } = await confirmArchiveMove(
                    fresh,
                    connection,
                    before,
                    move.to as LogicalSectionId,
                    move.from as LogicalSectionId,
                );
                await archiveMoveIntent(id, { ...move, rolledBack: true });
                publishThread(hostId, after);
                results.push({ id, rolledBack: true });
            } catch (error) {
                results.push({ id, rolledBack: false, error: errorText(error) });
            }
        }
        await freshContext(context);
        publishSnapshot();
        return { results };
    }

    async function requestArchiveMigration(path: string, body?: object) {
        if (path === "/api/archive-migration/preview") return archiveMigrationPreview();
        const preview = await archiveMigrationPreview();
        if (preview.token !== (body as { confirm?: unknown } | undefined)?.confirm)
            throw new Error("迁移清单已变更，请重新预览");
        const enabled = path === "/api/archive-migration/apply";
        await archiveMigrationEnabled(enabled);
        if (!enabled) {
            await runtime.refreshing;
            return rollbackArchiveMoves(requiredContext());
        }
        queueArchiveRead();
        return { enabled: true };
    }

    async function openConnectionSettings() {
        const owner = await freshContext();
        await desktop.navigate({
            kind: "settings",
            accountId: owner.accountId,
            userId: owner.userId,
        });
        requireAccount(accountKey(owner));
        ports.closePage();
    }

    function requestExistingSession(
        path: "/api/open" | "/api/preview-reply" | "/api/project/assign",
        input: (DraftInput & { id?: string }) | undefined,
    ) {
        if (path === "/api/project/assign") {
            if (input?.confirmed && input.id && input.projectId)
                return assign(input.id, input.projectId);
        } else if (input?.id) {
            return path === "/api/open" ? open(input.id) : preview(input.id);
        }
        throw new Error(unsupportedOperation);
    }

    function migrationFields(record: CardRecord) {
        return {
            state: record.state ?? null,
            note: record.note,
            deferReason: record.deferred?.reason ?? null,
        };
    }

    function migrationAction(
        id: string,
        native: ReturnType<typeof migrationFields>,
        review: boolean,
    ) {
        const current = runtime.records[id];
        if (current)
            return JSON.stringify(migrationFields(current)) === JSON.stringify(native)
                ? "unchanged"
                : "conflict";
        const submitted = runtime.ledger.batches.some(({ items }) =>
            items.some((item) => item.id === id && item.status === "pending"),
        );
        return review || submitted ? "review" : "import";
    }

    function migrationCandidate(context: SidebarContext, hostId: HostId, thread: Thread) {
        const id = cardId({ hostId, threadId: thread.id });
        const previous = runtime.migrationRecords[id] ?? emptyRecord;
        const position = placement(context, hostId, thread);
        const state = presentState(context, position, "four");
        const reason = state === "deferred" ? savedDeferReason(previous, position) : null;
        const { title: _title, pendingPhaseKey: _phase, deferred: _deferred, ...old } = previous;
        const record: CardRecord = {
            ...old,
            version: 1,
            state,
            ...(reason ? { deferred: { reason, sectionVersion: position.version } } : {}),
        };
        const source = migrationFields({ ...previous, state });
        const existing = runtime.records[id];
        const destination = existing ? migrationFields(existing) : undefined;
        const needsReview =
            (thread.section !== null && state === null) ||
            (state === "deferred" && !reason) ||
            Boolean(previous.deferred && !reason) ||
            !canWrite(runtime.settings, thread.id);
        return {
            id,
            action: migrationAction(id, source, needsReview),
            source,
            destination,
            section: thread.section,
            record,
        };
    }

    function nativeArchiveOutcome(id: string) {
        const { hostId, threadId } = cardThread(id);
        const host = runtime.hosts.get(hostId);
        if (!host || !isLive(desktop, host) || host.archiveError) return "unknown";
        if (host.currentArchived.has(threadId)) return "archived";
        return host.currentActive.has(threadId) ? "active" : "unknown";
    }

    function oldArchiveEvidence() {
        return runtime.ledger.batches.map((batch) => ({
            ...batch,
            items: batch.items.map((item) => ({
                ...item,
                nativeOutcome: nativeArchiveOutcome(item.id),
            })),
        }));
    }

    function migrationHosts(context: SidebarContext) {
        return [...runtime.hosts].map(([hostId, host]) => ({
            hostId,
            store: host.taskStore?.id ?? null,
            available: Boolean(
                isLive(desktop, host) && host.scanComplete && host.taskStore && !host.taskError,
            ),
            candidates: [...host.active.values()]
                .filter((thread) => host.currentActive.has(thread.id))
                .map((thread) => migrationCandidate(context, hostId, thread))
                .sort((left, right) => left.id.localeCompare(right.id)),
        }));
    }

    async function taskMigration(confirm?: unknown) {
        await refresh();
        if (runtime.settings.taskState !== "migration")
            throw new Error("请先在隔离配置中启用任务迁移模式");
        const context = requiredContext();
        const account = accountKey(context);
        const { records } = await ports.load(account);
        await freshContext(context);
        runtime.migrationRecords = records;
        const report = migrationHosts(context);
        const reviewed = new Set(
            report.flatMap(({ candidates }) => candidates.map(({ id }) => id)),
        );
        const preview = {
            accountScope: requiredScope(),
            hosts: report,
            unsupportedRemoteHosts: unsupportedRemoteHosts(),
            missingLegacyRecords: Object.keys(records)
                .filter((id) => !reviewed.has(id))
                .sort(),
            oldArchiveBatches: oldArchiveEvidence(),
            columnSorts: runtime.ledger.columnSorts,
        };
        const token = await scopeDigest(JSON.stringify(preview));
        if (confirm === undefined) return { ...preview, token };
        if (confirm !== token) throw new Error("迁移清单已变更，请重新预览");
        return applyMigration(context, report, token);
    }

    async function applyMigration(
        context: SidebarContext,
        report: ReturnType<typeof migrationHosts>,
        token: string,
    ) {
        const account = accountKey(context);
        const imported = [];
        const pending = [];
        const candidates = report
            .filter(({ available }) => available)
            .flatMap(({ candidates }) => candidates.filter(({ action }) => action === "import"));
        for (const item of candidates) {
            requireAccount(account);
            try {
                await commitRecord(context, item.id, 0, item.record);
                imported.push(item.id);
            } catch (error) {
                pending.push({ id: item.id, error: errorText(error) });
            }
        }
        return { token, imported, pending };
    }

    async function request(path: string, body?: object, account?: string): Promise<unknown> {
        if (account !== undefined) requireAccount(account);
        if (path.startsWith("/api/todo/")) return requestTodo(path, body);
        if (
            [
                "/api/archive-migration/preview",
                "/api/archive-migration/apply",
                "/api/archive-migration/rollback",
            ].includes(path)
        )
            return requestArchiveMigration(path, body);
        if (path.startsWith("/api/archive")) return requestArchive(path, body);
        const input = body as (DraftInput & { id?: string }) | undefined;
        switch (path) {
            case "/api/projects":
            case "/api/projects/remove-preview":
            case "/api/projects/submit":
                return requestProjects(path, body, account);
            case "/api/task-migration/preview":
                return taskMigration();
            case "/api/task-migration/apply": {
                const confirm = (body as { confirm?: unknown } | undefined)?.confirm;
                if (typeof confirm !== "string") throw new Error("缺少已核对的迁移确认值");
                return taskMigration(confirm);
            }
            case "/api/sessions":
            case "/api/refresh":
                return refreshSnapshot(account);
            case "/api/state":
            case "/api/column-sort":
            case "/api/new/reset":
                return requestChange(path, body);
            case "/api/open":
            case "/api/preview-reply":
            case "/api/project/assign":
                return requestExistingSession(path, input);
            case "/api/new":
                return create(input ?? {});
            case "/api/connect":
                requireRequestedHost(input?.hostId);
                await openConnectionSettings();
                return { ok: true };
            case "/api/ssh-setup":
                await openConnectionSettings();
                return { ok: true, state: "applied", message: "已打开 Codex 远程连接设置" };
            case "/api/plugin-update":
                return ports.updateStatus(body !== undefined);
        }
        throw new Error(unsupportedOperation);
    }

    async function requestProjects(path: string, body?: object, account?: string) {
        if (!runtime.context) await refresh();
        if (account !== undefined) requireAccount(account);
        if (path === "/api/projects") return projectManagement.readCatalog();
        const input = body as Partial<ProjectSubmission> | undefined;
        if (
            path === "/api/projects/remove-preview" &&
            typeof input?.projectId === "string" &&
            typeof input.revision === "string"
        )
            return projectManagement.removalPreview(input.projectId, input.revision);
        if (path !== "/api/projects/submit") throw new Error(unsupportedOperation);
        const result = await projectManagement.submit(projectSubmission(input));
        if (result.state === "applied") {
            await runtime.refreshing?.catch(() => undefined);
            await refresh().catch((error: unknown) =>
                ports.proof("board-project-refresh", { error: errorText(error) }),
            );
        }
        if (account !== undefined) requireAccount(account);
        return result;
    }

    function requestTodo(path: string, body?: object) {
        if (!body) throw new Error("缺少 TODO 操作参数");
        if (path === "/api/todo/delete") return todos.remove(body as TodoDeleteRequest);
        if (path === "/api/todo/delete-status")
            return todos.deletionStatus(body as TodoDeleteRequest);
        const input = body as TodoOpenRequest;
        if (path === "/api/todo/run") return todos.run(input);
        if (path === "/api/todo/reconcile") return todos.check(input);
        throw new Error(unsupportedOperation);
    }

    async function refreshSnapshot(account?: string) {
        await refresh();
        if (account !== undefined) requireAccount(account);
        return snapshot();
    }

    function requestChange(
        path: "/api/state" | "/api/column-sort" | "/api/new/reset",
        body?: object,
    ) {
        if (!body) throw new Error(unsupportedOperation);
        if (path === "/api/state") return updateSession(body as Edit);
        if (path === "/api/new/reset") return resetDraft(body as DraftInput);
        const sort = body as SortPreference & { state: string };
        return sortColumn(sort.state, sort);
    }

    function queueArchiveRead() {
        void Promise.resolve(runtime.refreshing)
            .catch(() => undefined)
            .then(refresh)
            .catch((error: unknown) =>
                ports.proof("board-archive-read-failed", { error: errorText(error) }),
            );
    }

    function sideChatConnectionChanged(hostId: HostId, connected: boolean) {
        if (!connected) {
            sideChats.disconnect(hostId);
            return;
        }
        if (
            !runtime.context ||
            (hostManagementError(hostId) &&
                !(projectManagementEnabled() && isRemoteControl(hostId)))
        )
            return;
        queueArchiveRead();
    }

    function projectChanged(host: HostId) {
        if (projectManagementEnabled() && (isRemoteControl(host) || !hostManagementError(host)))
            queueArchiveRead();
    }

    return {
        refresh,
        sideChatConnectionChanged,
        projectChanged,
        notice,
        taskChanged,
        subscribe(listener: (value: ReturnType<typeof snapshot>) => void) {
            const update = () => listener(snapshot());
            runtime.listeners.add(update);
            if (runtime.context) update();
            return () => runtime.listeners.delete(update);
        },
        snapshot,
        openTodo: async (body: object | undefined) => {
            if (!body) throw new Error("缺少 TODO 编辑参数");
            return todos.open(body as TodoOpenRequest);
        },
        update: updateSession,
        request,
        openBesideBoard: (id: string) => open(id, true),
        createBesideBoard: (body: object | undefined, showDraft: ShowDraft) =>
            create((body ?? {}) as DraftInput, showDraft),
    };
}
