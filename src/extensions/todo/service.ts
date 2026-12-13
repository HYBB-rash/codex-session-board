import { errorText } from "../../error-text.js";
import { withInFlight } from "../../runtime/requests.js";
import {
    type DesktopConnection,
    type HostConnection,
    type HostId,
    hostId,
    isDefiniteNativeWriteFailure,
    localHostId,
    type SidebarContext,
    type Thread,
} from "../desktop/connection.js";
import { encodeCardId, isUuid, uuidPattern } from "../desktop/identity.js";
import type { PriorityFields } from "../priority-types.js";
import { createTodoStore, type TodoStoreTarget } from "../session-authority/ports/todo.js";
import {
    mismatchActual,
    prepareTodoExecution,
    projectDirectory,
    provisionTodoWorktree,
    startTodoThread,
    todoHomeDirectory,
    verifyTodoWorktree,
} from "./execution.js";
import { createFirstTurnObservations } from "./first-turn-observation.js";
import { checkRunVersion, runBasis, submittedRecord } from "./run-claim.js";
import { readTodoRunOptions } from "./selection.js";
import {
    cardSelection,
    type TodoComposerBinding,
    type TodoDeleteRequest,
    type TodoDeleteResult,
    type TodoInput,
    type TodoOpenRequest,
    type TodoPhase,
    type TodoRecord,
    type TodoRunRequest,
    type TodoRunVersion,
    type TodoSelection,
    type TodoTarget,
    todoEditable,
    todoEffort,
} from "./types.js";

export type TodoCard = NonNullable<ReturnType<typeof toCache>>["card"] &
    PriorityFields & { offline?: boolean; connectionEpoch?: HostConnection["epoch"] | undefined };

export interface CachedTodo {
    card: TodoCard;
    pendingThread?: string;
}

type TodoProject = Pick<TodoTarget, "hostId" | "projectId">;
type TodoDestination = TodoProject & { roots: string[] };
interface DraftTarget {
    owner: SidebarContext;
    current: TodoStoreTarget;
    target: TodoDestination;
    id: string;
    sequence: number | undefined;
    revision: number;
}
interface DraftRecovery {
    from: DraftTarget;
    input: TodoInput;
}

interface TodoPorts {
    scope(): string;
    fresh(owner?: SidebarContext): Promise<SidebarContext>;
    target(request: TodoOpenRequest): TodoDestination;
    verify(target: TodoProject, connection: HostConnection): Promise<TodoDestination>;
    place(owner: SidebarContext, current: TodoStoreTarget, record: TodoRecord): Promise<Thread>;
    published(host: HostId, thread: Thread): void;
    changed(): void;
    proof(stage: string, detail: Record<string, unknown>): void;
}

const changed = "TODO 已在另一端更新，请重新打开";
const unavailable = "此 Codex 版本暂不支持 TODO";
const editable = (record: TodoRecord) => todoEditable(record.phase.kind);
const hostKey = (host: string, id: string) => JSON.stringify([host, id]);
const claimLifetimeMs = 5 * 60 * 1000;

function toCache(record: TodoRecord, running: boolean, accountScope: string) {
    const { phase, input, target } = record;
    if (phase.kind === "complete") return null;
    const status =
        phase.kind === "preparing" || (phase.kind === "sending" && running)
            ? ("starting" as const)
            : phase.kind === "sending"
              ? ("checking" as const)
              : phase.kind;
    return {
        card: {
            id: record.id,
            hostId: target.hostId,
            projectId: target.projectId,
            cwd: target.cwd,
            revision: record.revision,
            sequence: record.sequence,
            accountScope,
            storeId: target.storeId,
            selection: cardSelection(record),
            effort: todoEffort(input.settings),
            preview: input.text,
            attachmentCount: input.attachments.length,
            updatedAt: record.updatedAt,
            status,
            ...(phase.kind === "retry" ? { message: phase.message } : {}),
        },
        ...("threadId" in phase
            ? { pendingThread: encodeCardId(target.hostId, phase.threadId) }
            : {}),
    };
}

function isLocalHome(inputCwd: unknown, target: TodoDestination) {
    return inputCwd === "~" && target.hostId === localHostId && target.projectId === null;
}

function checkInput(input: TodoInput, target: TodoDestination) {
    if (
        input?.hostId !== target.hostId ||
        (input.cwd !== null &&
            !isLocalHome(input.cwd, target) &&
            (typeof input.cwd !== "string" || !input.cwd.startsWith("/"))) ||
        typeof input.text !== "string" ||
        typeof input.persisted !== "string" ||
        input.document?.type !== "doc" ||
        !Array.isArray(input.attachments) ||
        !["default", "plan"].includes(input.settings?.mode) ||
        typeof input.settings.permission?.mode !== "string" ||
        input.attachments.some(
            (item) =>
                !["file", "image"].includes(item?.kind) ||
                typeof item.name !== "string" ||
                !item.name ||
                /[\r\n\0]/.test(item.name),
        )
    )
        throw new Error("TODO 原生输入回执无效");
    if (!input.text.trim() && !input.attachments.length) throw new Error("请输入要保存的 TODO");
}

function worktreeRoot(current: TodoStoreTarget, record: TodoRecord) {
    const home = current.directory.slice(0, current.directory.lastIndexOf("/"));
    return `${home}/worktrees/todo-${record.id}-${record.operation}`;
}

function worktreeBinding(phase: TodoPhase) {
    if ("worktreeCheckout" in phase && phase.worktreeRoot && phase.worktreeCheckout)
        return { worktreeRoot: phase.worktreeRoot, worktreeCheckout: phase.worktreeCheckout };
    return {};
}

function retryPhase(phase: TodoPhase, message: string): TodoPhase {
    return { kind: "retry", message, ...worktreeBinding(phase) };
}

function acceptedTurn(reply: unknown) {
    const id = (reply as { turn?: { id?: unknown } } | null)?.turn?.id;
    return typeof id === "string" && id.trim() ? id : null;
}

function observedSettings(
    record: TodoRecord,
    actual: TodoSelection | undefined,
    source: "thread" | "turn",
) {
    if (!record.lastRun || !actual) return record;
    return { ...record, lastRun: { ...record.lastRun, actual, source } };
}

export function createTodoService(desktop: DesktopConnection, ports: TodoPorts) {
    const store = createTodoStore(desktop);
    const records = new Map<string, TodoRecord>();
    const cached = new Map<string, CachedTodo>();
    const online = new Map<HostId, HostConnection["epoch"]>();
    const running = new Set<string>();
    const recovering = new Set<string>();
    const observations = createFirstTurnObservations();
    let scope: string | undefined;
    let supported = false;

    function activate(value: string, cache: CachedTodo[]) {
        if (scope === value) return;
        scope = value;
        observations.clear();
        supported = false;
        records.clear();
        online.clear();
        cached.clear();
        for (const item of cache) cached.set(hostKey(item.card.hostId, item.card.id), item);
    }

    function track(account: string, record: TodoRecord) {
        if (scope !== account) return;
        const key = hostKey(record.target.hostId, record.id);
        if ((records.get(key)?.sequence ?? 0) > record.sequence) return;
        records.set(key, record);
        const view = toCache(record, running.has(workKey(account, record)), account);
        if (view) cached.set(key, view);
        else cached.delete(key);
    }

    function workKey(account: string, record: TodoRecord) {
        return `${account}:${record.target.storeId}:${record.id}`;
    }

    async function readRecords(connection: HostConnection, account: string, owner: SidebarContext) {
        const current = await store.target(connection, account, owner);
        const records = await store.list(current);
        desktop.assertCurrent(connection);
        return { current, records };
    }

    async function readHost(account: string, owner: SidebarContext, host: HostId) {
        const found = await readRecords(desktop.capture(host), account, owner);
        if (scope !== account) throw new Error("Codex 账号已变更");
        if (supported) online.set(host, found.current.connection.epoch);
        for (const record of found.records) {
            track(account, record);
            queueRecovery(owner, found.current, record);
        }
        return found;
    }

    async function refresh(owner: SidebarContext, hosts: HostId[], readForPriority = false) {
        const account = ports.scope();
        const reads = new Map<HostId, Awaited<ReturnType<typeof readRecords>>>();
        const connected = await desktop.navigate({ kind: "todo-native-status" }).catch(() => false);
        if (scope !== account) return reads;
        supported = connected === true;
        if (!supported) online.clear();
        if (!(supported || readForPriority)) return reads;
        for (const host of online.keys()) if (!hosts.includes(host)) online.delete(host);
        await Promise.all(
            hosts.map(async (host) => {
                try {
                    reads.set(host, await readHost(account, owner, host));
                } catch (error) {
                    if (scope === account && online.delete(host))
                        ports.proof("todo-host-read-failed", { host, error: errorText(error) });
                }
            }),
        );
        return reads;
    }

    async function checkedTarget(request: TodoOpenRequest) {
        const owner = await ports.fresh();
        const host = typeof request.hostId === "string" && hostId(request.hostId);
        if (!host) throw new Error("请选择执行主机");
        const account = ports.scope();
        if (scope !== account) throw new Error("Codex 账号已变更");
        const current = await store.target(desktop.capture(host), account, owner);
        return { owner, current };
    }

    async function assertCurrent(owner: SidebarContext, { connection }: TodoStoreTarget) {
        await ports.fresh(owner);
        desktop.assertCurrent(connection);
    }

    function reportPending(stage: string, id: string) {
        return (error: unknown) => ports.proof(stage, { id, error: errorText(error) });
    }

    async function changedPhase(current: TodoStoreTarget, record: TodoRecord, phase: TodoPhase) {
        const account = current.scope;
        if (scope !== account) throw new Error("Codex 账号已变更");
        const operation = crypto.randomUUID();
        const actual = await store.publishNext(current, { ...record, operation, phase });
        track(account, actual);
        ports.changed();
        return actual.operation === operation ? actual : undefined;
    }

    async function requireRevision(current: TodoStoreTarget, { id, revision }: TodoOpenRequest) {
        if (!id) throw new Error("缺少 TODO 标识");
        const record = await store.latest(current, id);
        if (!record || record.revision !== revision) throw new Error(changed);
        return record;
    }

    async function requireDraft(current: TodoStoreTarget, request: TodoOpenRequest) {
        const record = await requireRevision(current, request);
        if (!editable(record)) throw new Error("这条 TODO 已开始启动，请刷新后查看");
        return record;
    }
}
