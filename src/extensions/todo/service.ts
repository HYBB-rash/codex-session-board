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

    async function deletionTarget(request: TodoDeleteRequest) {
        if (!supported) throw new Error(unavailable);
        if (
            !isUuid(request.id) ||
            !isUuid(request.operation) ||
            !Number.isSafeInteger(request.revision) ||
            !Number.isSafeInteger(request.sequence)
        )
            throw new Error("TODO 删除请求无效");
        const { current, owner } = await checkedTarget(request);
        if (
            (request.accountScope && request.accountScope !== current.scope) ||
            (request.storeId && request.storeId !== current.id)
        )
            throw new Error(changed);
        const record = await store.latest(current, request.id);
        await assertCurrent(owner, current);
        return { current, record };
    }

    async function remove(request: TodoDeleteRequest): Promise<TodoDeleteResult> {
        const target = await deletionTarget(request).catch((error: unknown) => errorText(error));
        if (typeof target === "string") return { status: "rejected", message: target };
        const { current, record } = target;
        if (record?.sequence !== request.sequence) return observeDeletion(current, record, request);
        if (record.revision !== request.revision) return { status: "rejected", message: changed };
        if (!editable(record))
            return { status: "rejected", message: "只有草稿或可重试运行的 TODO 可以删除" };
        const actual = await store.publishNext(current, {
            ...record,
            operation: request.operation,
            revision: record.revision + 1,
            updatedAt: Date.now() / 1000,
            phase: { kind: "complete", deleted: true, threadId: "" },
        });
        return observeDeletion(current, actual, request);
    }

    function observeDeletion(
        current: TodoStoreTarget,
        record: TodoRecord | undefined,
        request: TodoDeleteRequest,
    ): TodoDeleteResult {
        if (!record) return { status: "rejected", message: changed };
        if (record.sequence === request.sequence) return { status: "unchanged" };
        track(current.scope, record);
        ports.changed();
        if (
            record.sequence === request.sequence + 1 &&
            record.revision === request.revision + 1 &&
            record.phase.kind === "complete" &&
            record.phase.deleted &&
            record.operation === request.operation
        )
            return { status: "deleted" };
        return { status: "rejected", message: changed };
    }

    async function deletionStatus(request: TodoDeleteRequest) {
        const { current, record } = await deletionTarget(request);
        return observeDeletion(current, record, request);
    }

    async function open(request: TodoOpenRequest, recovery?: DraftRecovery) {
        if ((await desktop.navigate({ kind: "todo-native-status" })) !== true)
            throw new Error(unavailable);
        const { current, owner } = await checkedTarget(request);
        const host = current.connection.hostId;
        const record = await recordForOpen(current, request, recovery);
        const target = record
            ? await ports.verify(record.target, current.connection)
            : ports.target(request);
        if (host !== target.hostId) throw new Error("TODO 项目的执行主机已变更");
        const input = recovery?.input ?? (await savedInput(current, record));
        const binding: TodoComposerBinding = {
            id: crypto.randomUUID(),
            hostId: host,
            projectId: target.projectId,
            cwd: input?.cwd ?? target.roots[0] ?? record?.target.cwd ?? null,
            ...(input && { input }),
        };
        await ports.fresh(owner);
        const draft: DraftTarget = {
            owner,
            current,
            target,
            id: recovery?.from.id ?? request.id ?? binding.id,
            sequence: record?.sequence,
            revision: record?.revision ?? 0,
        };
        return {
            binding,
            navigate: (boardRoute?: string) =>
                desktop.navigate({
                    kind: "todo-native-open",
                    ...(boardRoute && { boardRoute }),
                    accountId: owner.accountId,
                    userId: owner.userId,
                    hostId: host,
                    projectId: target.projectId,
                    roots: target.roots,
                    binding,
                }),
            save: (input: TodoInput, operation: string) => save(draft, input, operation),
            preview: (input: TodoInput) => previewDraft(draft, input),
            status: (operation: string) => draftStatus(draft, operation),
            reopen: (input: TodoInput) =>
                open({ hostId: host, projectId: target.projectId }, { from: draft, input }),
        };
    }

    function recordForOpen(
        current: TodoStoreTarget,
        request: TodoOpenRequest,
        recovery?: DraftRecovery,
    ) {
        if (recovery) return recordForRecovery(current, recovery.from);
        return request.id ? requireDraft(current, request) : undefined;
    }

    async function savedInput(current: TodoStoreTarget, record: TodoRecord | undefined) {
        if (!record) return;
        return {
            ...record.input,
            attachments: await store.readAttachments(current, record.input.attachments),
        };
    }

    function assertDraftStore(current: TodoStoreTarget, draft: DraftTarget) {
        if (current.id !== draft.current.id || current.scope !== draft.current.scope)
            throw new Error("TODO 草稿不属于当前账号或主机");
    }

    async function recordForRecovery(current: TodoStoreTarget, draft: DraftTarget) {
        assertDraftStore(current, draft);
        const record = await store.latest(current, draft.id);
        if (record && !editable(record)) throw new Error("这条 TODO 已开始启动，请刷新后查看");
        return record;
    }

    function previewDraft(
        { current, target, id, revision, sequence }: DraftTarget,
        input: TodoInput,
    ): TodoCard {
        checkInput(input, target);
        return {
            id,
            hostId: target.hostId,
            projectId: target.projectId,
            cwd: input.cwd ?? target.roots[0] ?? "~",
            accountScope: current.scope,
            storeId: current.id,
            sequence: (sequence ?? 0) + 1,
            revision: revision + 1,
            status: "draft",
            selection: { model: input.settings.model, serviceTier: null },
            effort: todoEffort(input.settings),
            preview: input.text,
            attachmentCount: input.attachments.length,
            updatedAt: Date.now() / 1000,
        };
    }

    async function validateDirectory(
        current: TodoStoreTarget,
        target: TodoDestination,
        cwd: string | null,
    ) {
        if (isLocalHome(cwd, target)) return todoHomeDirectory(desktop, current);
        const root = target.roots[0] ?? cwd;
        if (!root) throw new Error("请选择 TODO 的项目目录");
        const path = await projectDirectory(desktop, current.connection, root);
        if (cwd && cwd !== root && cwd !== path)
            throw new Error("原生项目目录已变更，请重新打开 TODO");
        return path;
    }

    async function save(draft: DraftTarget, input: TodoInput, operation: string) {
        const { owner, current, target, id, sequence } = draft;
        if (!uuidPattern.test(operation) || scope !== current.scope)
            throw new Error("TODO 保存绑定已失效");
        checkInput(input, target);
        const latest = await store.latest(current, id);
        if (latest?.operation === operation) return toCache(latest, false, current.scope)?.card;
        if (latest?.sequence !== sequence || (latest && !editable(latest)))
            throw new Error(changed);
        const destination = await ports.verify(target, current.connection);
        const cwd = await validateDirectory(current, destination, input.cwd);
        const attachments = await Promise.all(
            input.attachments.map((item) =>
                store.saveAttachment(current, item).catch(() => {
                    throw new Error(`附件不可读取，请重新附加：${item.name}`);
                }),
            ),
        );
        await ports.fresh(owner);
        const next: TodoRecord = {
            id,
            sequence: latest?.sequence ?? 0,
            revision: (latest?.revision ?? 0) + 1,
            operation,
            updatedAt: Date.now() / 1000,
            target: {
                hostId: target.hostId,
                storeId: current.id,
                projectId: target.projectId,
                cwd,
            },
            input: {
                ...input,
                settings: {
                    ...input.settings,
                    serviceTier: latest?.input.settings.serviceTier ?? null,
                },
                attachments,
            },
            phase: { kind: "draft" },
        };
        return publishDraft(draft, next);
    }

    async function publishDraft(draft: DraftTarget, next: TodoRecord) {
        const { current, target } = draft;
        const { operation } = next;
        let actual: TodoRecord;
        try {
            actual = await store.publishNext(current, next);
        } catch (error) {
            const observed = await draftStatus(draft, operation).catch(() => null);
            if (observed === undefined) throw error;
            return observed;
        }
        track(current.scope, actual);
        if (actual.operation !== operation) throw new Error(changed);
        online.set(target.hostId, current.connection.epoch);
        ports.changed();
        return toCache(actual, false, current.scope)?.card;
    }

    async function draftStatus(draft: DraftTarget, operation: string) {
        const { owner, current } = await checkedTarget({ hostId: draft.target.hostId });
        assertDraftStore(current, draft);
        const latest = await store.latest(current, draft.id);
        const sequence = (draft.sequence ?? 0) + 1;
        const winner =
            latest && latest.sequence > sequence
                ? await store.version(current, draft.id, sequence)
                : latest;
        await assertCurrent(owner, current);
        if (!latest || winner?.sequence !== sequence || winner.operation !== operation) return;
        track(current.scope, latest);
        ports.changed();
        return toCache(winner, false, current.scope)?.card;
    }

    async function runOptions(request: TodoRunVersion) {
        const { current, owner } = await checkedTarget(request);
        checkRunVersion(request, current);
        const record = await requireDraft(current, request);
        if (record.sequence !== request.sequence) throw new Error(changed);
        await ports.verify(record.target, current.connection);
        const directory = worktreeBinding(record.phase).worktreeCheckout?.cwd ?? record.target.cwd;
        const options = await readTodoRunOptions(
            desktop,
            current.connection,
            directory,
            current.scope,
        );
        await assertCurrent(owner, current);
        return options;
    }

    async function run(request: TodoRunRequest) {
        if (!supported) throw new Error(unavailable);
        const { current, owner } = await checkedTarget(request);
        const basis = await runBasis(store, current, request);
        await assertCurrent(owner, current);
        if (!basis.ready) return { ok: true, status: basis.status };
        const record = submittedRecord(basis.ready, request);
        const { operation } = request;
        const worktree = worktreeBinding(record.phase);
        const claim = await changedPhase(current, record, {
            kind: "preparing",
            operation,
            cwd: worktree.worktreeCheckout?.cwd ?? record.target.cwd,
            expiresAt: Date.now() + claimLifetimeMs,
            ...(record.input.settings.worktree && {
                worktreeRoot: worktreeRoot(current, record),
                ...worktree,
            }),
        });
        if (!claim) {
            const observed = await runBasis(store, current, request);
            return { ok: true, status: observed.status };
        }
        const key = workKey(current.scope, record);
        running.add(key);
        void launch(owner, current, claim)
            .catch(reportPending("todo-launch-state-unconfirmed", record.id))
            .finally(() => {
                running.delete(key);
                const latest = records.get(hostKey(record.target.hostId, record.id));
                if (latest) track(current.scope, latest);
                ports.changed();
            });
        return { ok: true, status: "preparing" };
    }

    async function prepareWorkspace(
        owner: SidebarContext,
        current: TodoStoreTarget,
        claim: TodoRecord,
    ) {
        const { phase, target } = claim;
        if (phase.kind !== "preparing") throw new Error("TODO 启动认领无效");
        const { connection } = current;
        await ports.fresh(owner);
        const destination = await ports.verify(target, connection);
        if ((await validateDirectory(current, destination, target.cwd)) !== target.cwd)
            throw new Error("项目目录已变更");
        if (!phase.worktreeRoot) return claim;
        const existing = phase.worktreeCheckout;
        const workspace =
            existing?.cwd ??
            (await provisionTodoWorktree(desktop, connection, owner, claim, phase.worktreeRoot));
        const checkout = await verifyTodoWorktree(
            desktop,
            connection,
            target.cwd,
            workspace,
            existing,
        );
        if (existing) return claim;
        return changedPhase(current, claim, {
            ...phase,
            cwd: checkout.cwd,
            worktreeCheckout: checkout,
        });
    }

    async function initialize(owner: SidebarContext, current: TodoStoreTarget, claim: TodoRecord) {
        const { phase } = claim;
        if (phase.kind !== "preparing") throw new Error("TODO 启动认领无效");
        const { connection } = current;
        const ready = await prepareTodoExecution(desktop, store, current, claim, phase.cwd);
        await ports.fresh(owner);
        const thread = await startTodoThread(
            desktop,
            connection,
            ready.threadParams,
            current.scope,
        );
        const params = ready.turnParams(thread);
        return {
            actual: { model: thread.model, serviceTier: thread.serviceTier },
            cwd: phase.cwd,
            params,
            threadId: thread.threadId,
            operation: phase.operation,
            ...worktreeBinding(phase),
        };
    }

    async function launch(owner: SidebarContext, current: TodoStoreTarget, claim: TodoRecord) {
        let binding: Awaited<ReturnType<typeof initialize>>;
        let prepared = claim;
        try {
            const workspace = await prepareWorkspace(owner, current, claim);
            if (!workspace) return;
            prepared = workspace;
            binding = await initialize(owner, current, prepared);
            await ports.fresh(owner);
        } catch (error) {
            await ports.fresh(owner);
            const failed = observedSettings(prepared, mismatchActual(error), "thread");
            await changedPhase(current, failed, retryPhase(prepared.phase, errorText(error)));
            return;
        }
        const { params, actual, ...intent } = binding;
        const phase = { ...intent, kind: "sending" as const, messageId: crypto.randomUUID() };
        const sending = await changedPhase(
            current,
            observedSettings(prepared, actual, "thread"),
            phase,
        );
        if (!sending) return;
        await sendFirstTurn(owner, current, sending, phase, params);
    }

    async function sendFirstTurn(
        owner: SidebarContext,
        current: TodoStoreTarget,
        sending: TodoRecord,
        phase: Extract<TodoPhase, { kind: "sending" | "checking" }>,
        params: object,
    ) {
        let sent = false;
        let reply: unknown;
        const observation = observations.begin(current.connection, phase.threadId);
        try {
            await ports.fresh(owner);
            sent = true;
            reply = await desktop.request(current.connection, "turn/start", {
                ...params,
                threadId: phase.threadId,
                clientUserMessageId: phase.messageId,
            });
        } catch (error) {
            observation.cancel();
            if (scope !== current.scope) return;
            if (!sent || isDefiniteNativeWriteFailure(error)) {
                await changedPhase(current, sending, retryPhase(phase, errorText(error)));
                return;
            }
        }
        const turnId = acceptedTurn(reply);
        const actual = observation.finish(turnId);
        if (scope !== current.scope) return;
        if (turnId)
            await placeAcceptedTurn(
                owner,
                current,
                observedSettings(sending, actual, "turn"),
                phase,
                turnId,
            );
        else await changedPhase(current, sending, { ...phase, kind: "checking" });
    }

    async function placeAcceptedTurn(
        owner: SidebarContext,
        current: TodoStoreTarget,
        record: TodoRecord,
        phase: Extract<TodoPhase, { kind: "sending" | "checking" }>,
        turnId: string,
    ) {
        const accepted = await changedPhase(current, record, {
            ...phase,
            kind: "placing",
            turnId,
        });
        if (accepted) await finishPlacement(owner, current, accepted);
    }

    async function finishPlacement(
        owner: SidebarContext,
        current: TodoStoreTarget,
        record: TodoRecord,
    ) {
        if (record.phase.kind !== "placing") return;
        const thread = await ports.place(owner, current, record);
        await ports.fresh(owner);
        ports.published(record.target.hostId, thread);
        await changedPhase(current, record, { ...record.phase, kind: "complete" });
    }

    async function reconcile(owner: SidebarContext, current: TodoStoreTarget, record: TodoRecord) {
        await ports.fresh(owner);
        const { phase } = record;
        if (phase.kind === "preparing" && phase.expiresAt < Date.now()) {
            await changedPhase(
                current,
                record,
                retryPhase(phase, "上次启动在发送首条消息前中断，可以重试"),
            );
        } else if (phase.kind === "placing") {
            await finishPlacement(owner, current, record);
        } else if (phase.kind === "sending" || phase.kind === "checking") {
            const turnId = await findFirstMessage(current, phase);
            if (turnId) await placeAcceptedTurn(owner, current, record, phase, turnId);
        }
    }

    async function findFirstMessage(
        current: TodoStoreTarget,
        phase: Extract<TodoPhase, { kind: "sending" | "checking" }>,
    ) {
        let cursor: string | null = null;
        do {
            const turns = await desktop.turns(current.connection, phase.threadId, "full", cursor);
            const turn = turns.data.find(({ items }) =>
                items.some(
                    ({ type, clientId }) => type === "userMessage" && clientId === phase.messageId,
                ),
            );
            if (turn) return turn.id;
            cursor = turns.nextCursor;
        } while (cursor !== null);
        return undefined;
    }

    function queueRecovery(owner: SidebarContext, current: TodoStoreTarget, record: TodoRecord) {
        if (!supported) return;
        const key = workKey(current.scope, record);
        if (
            editable(record) ||
            record.phase.kind === "complete" ||
            running.has(key) ||
            recovering.has(key)
        )
            return;
        if (record.phase.kind === "preparing" && record.phase.expiresAt >= Date.now()) return;
        void withInFlight(recovering, key, () =>
            reconcile(owner, current, record).catch(
                reportPending("todo-reconcile-pending", record.id),
            ),
        );
    }

    async function check(request: TodoOpenRequest) {
        const { current, owner } = await checkedTarget(request);
        queueRecovery(owner, current, await requireRevision(current, request));
        return { ok: true };
    }

    return {
        activate,
        notice(host: HostId, method: string, params: unknown) {
            if (!scope || !running.size || scope !== ports.scope()) return;
            if (online.has(host)) {
                try {
                    observations.notice(desktop.capture(host), method, params);
                } catch {
                    observations.clear();
                }
            }
        },
        refresh,
        readRecords,
        trackedRecords: (host: HostId, storeId: string) =>
            [...records.values()].filter(
                ({ target }) => target.hostId === host && target.storeId === storeId,
            ),
        open,
        run,
        runOptions,
        remove,
        deletionStatus,
        check,
        available: () => supported,
        cache: () => [...cached.values()],
        cards: () =>
            [...cached.values()].map(({ card }) => ({
                ...card,
                offline: !online.has(card.hostId),
                connectionEpoch: online.get(card.hostId),
            })),
        hiddenThreads: () =>
            new Set([...cached.values()].map(({ pendingThread }) => pendingThread)),
        handoffs: () =>
            Object.fromEntries(
                [...records].flatMap(([key, { phase, target }]) =>
                    phase.kind === "complete" && !phase.deleted
                        ? [[key, encodeCardId(target.hostId, phase.threadId)]]
                        : [],
                ),
            ),
    };
}
