import {
    cardId,
    type DesktopConnection,
    type HostConnection,
    type HostId,
    hostId,
    type SidebarContext,
    type Thread,
} from "../desktop/connection.js";
import { projectDirectory } from "./execution.js";
import { createTodoStore, type TodoStoreTarget } from "./store.js";
import {
    type TodoCard,
    type TodoComposerBinding,
    type TodoInput,
    type TodoOpenRequest,
    type TodoRecord,
    type TodoTarget,
    todoIdPattern,
} from "./types.js";

export interface CachedTodo {
    card: TodoCard;
    pendingThread?: string;
}

type TodoProject = Pick<TodoTarget, "hostId" | "projectId">;
type TodoDestination = TodoProject & { roots: string[] };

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
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const editable = (record: TodoRecord) => ["draft", "retry"].includes(record.phase.kind);
const hostKey = (host: string, id: string) => JSON.stringify([host, id]);

function toCache(record: TodoRecord, running: boolean): CachedTodo | null {
    const { phase, input, target } = record;
    if (phase.kind === "complete") return null;
    const status =
        phase.kind === "preparing" || (phase.kind === "sending" && running)
            ? "starting"
            : phase.kind === "sending"
              ? "checking"
              : phase.kind;
    return {
        card: {
            id: record.id,
            hostId: target.hostId,
            projectId: target.projectId,
            cwd: target.cwd,
            revision: record.revision,
            preview: input.text,
            attachmentCount: input.attachments.length,
            updatedAt: record.updatedAt,
            status,
            ...(phase.kind === "retry" ? { message: phase.message } : {}),
        },
        ...("threadId" in phase
            ? { pendingThread: cardId({ hostId: target.hostId, threadId: phase.threadId }) }
            : {}),
    };
}

function checkInput(input: TodoInput, target: TodoDestination) {
    if (
        input?.hostId !== target.hostId ||
        (input.cwd !== null && (typeof input.cwd !== "string" || !input.cwd.startsWith("/"))) ||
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

export function createTodoService(desktop: DesktopConnection, ports: TodoPorts) {
    const store = createTodoStore(desktop);
    const records = new Map<string, TodoRecord>();
    const cached = new Map<string, CachedTodo>();
    const online = new Set<HostId>();
    const running = new Set<string>();
    let scope: string | undefined;
    let supported = false;

    function activate(value: string, cache: CachedTodo[]) {
        if (scope === value) return;
        scope = value;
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
        const view = toCache(record, running.has(workKey(account, record)));
        if (view) cached.set(key, view);
        else cached.delete(key);
    }

    function workKey(account: string, record: TodoRecord) {
        return `${account}:${record.target.storeId}:${record.id}`;
    }

    async function readHost(account: string, owner: SidebarContext, host: HostId) {
        const connection = desktop.capture(host);
        const current = await store.target(connection, account, owner);
        const found = await store.list(current);
        desktop.assertCurrent(connection);
        if (scope !== account) return;
        online.add(host);
        for (const record of found) {
            track(account, record);
        }
    }

    async function refresh(owner: SidebarContext, hosts: HostId[]) {
        const account = ports.scope();
        const connected = await desktop.navigate({ kind: "todo-native-status" }).catch(() => false);
        if (scope !== account) return;
        supported = connected === true;
        if (!supported) {
            online.clear();
            return;
        }
        for (const host of online) if (!hosts.includes(host)) online.delete(host);
        await Promise.all(
            hosts.map(async (host) => {
                try {
                    await readHost(account, owner, host);
                } catch (error) {
                    if (scope === account && online.delete(host))
                        ports.proof("todo-host-read-failed", { host, error: errorText(error) });
                }
            }),
        );
    }

    async function checkedTarget(request: TodoOpenRequest, owner: SidebarContext) {
        const host = typeof request.hostId === "string" && hostId(request.hostId);
        if (!host) throw new Error("请选择执行主机");
        const account = ports.scope();
        if (scope !== account) throw new Error("Codex 账号已变更");
        const current = await store.target(desktop.capture(host), account, owner);
        return { host, account, current };
    }

    async function requireDraft(
        current: TodoStoreTarget,
        id: string,
        revision: number | undefined,
    ) {
        const record = await store.latest(current, id);
        if (!record || record.revision !== revision) throw new Error(changed);
        if (!editable(record)) throw new Error("这条 TODO 已开始启动，请刷新后查看");
        return record;
    }

    async function restore(current: TodoStoreTarget, record: TodoRecord): Promise<TodoInput> {
        return {
            ...record.input,
            attachments: await Promise.all(
                record.input.attachments.map(async (attachment) => ({
                    ...attachment,
                    ...(await store.readAttachment(current, attachment)),
                })),
            ),
        };
    }

    async function open(request: TodoOpenRequest) {
        if ((await desktop.navigate({ kind: "todo-native-status" })) !== true)
            throw new Error(unavailable);
        const owner = await ports.fresh();
        const { host, account, current } = await checkedTarget(request, owner);
        const record = request.id
            ? await requireDraft(current, request.id, request.revision)
            : undefined;
        const target = record
            ? await ports.verify(record.target, current.connection)
            : ports.target(request);
        if (host !== target.hostId) throw new Error("TODO 项目的执行主机已变更");
        const binding: TodoComposerBinding = {
            id: record?.id ?? crypto.randomUUID(),
            hostId: host,
            projectId: target.projectId,
            cwd: record?.input.cwd ?? target.roots[0] ?? record?.target.cwd ?? null,
            ...(record ? { input: await restore(current, record) } : {}),
        };
        await ports.fresh(owner);
        return {
            binding,
            navigate: () =>
                desktop.navigate({
                    kind: "todo-native-open",
                    accountId: owner.accountId,
                    userId: owner.userId,
                    hostId: host,
                    projectId: target.projectId,
                    roots: target.roots,
                    binding,
                }),
            save: (input: TodoInput, operation: string) =>
                save({
                    owner,
                    current,
                    account,
                    target,
                    binding,
                    record,
                    input,
                    operation,
                }),
        };
    }

    async function validateDirectory(
        current: TodoStoreTarget,
        target: TodoDestination,
        cwd: string | null,
    ) {
        const root = target.roots[0] ?? cwd;
        if (!root) throw new Error("请选择 TODO 的项目目录");
        const path = await projectDirectory(desktop, current.connection, root);
        if (cwd && cwd !== root && cwd !== path)
            throw new Error("原生项目目录已变更，请重新打开 TODO");
        return path;
    }

    async function save({
        owner,
        current,
        account,
        target,
        binding,
        record,
        input,
        operation,
    }: {
        owner: SidebarContext;
        current: TodoStoreTarget;
        account: string;
        target: TodoDestination;
        binding: TodoComposerBinding;
        record: TodoRecord | undefined;
        input: TodoInput;
        operation: string;
    }) {
        if (!todoIdPattern.test(operation) || scope !== account)
            throw new Error("TODO 保存绑定已失效");
        checkInput(input, target);
        const latest = await store.latest(current, binding.id);
        if (latest?.operation === operation) return;
        if (latest?.sequence !== record?.sequence || (latest && !editable(latest)))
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
        const actual = await store.commit(current, {
            id: binding.id,
            sequence: (latest?.sequence ?? 0) + 1,
            revision: (latest?.revision ?? 0) + 1,
            operation,
            updatedAt: Date.now() / 1000,
            target: {
                hostId: target.hostId,
                storeId: current.id,
                projectId: target.projectId,
                cwd,
            },
            input: { ...input, attachments },
            phase: { kind: "draft" },
        });
        track(account, actual);
        if (actual.operation !== operation) throw new Error(changed);
        online.add(target.hostId);
        ports.changed();
    }

    return {
        activate,
        refresh,
        open,
        available: () => supported,
        cache: () => [...cached.values()],
        cards: () =>
            [...cached.values()].map(({ card }) => ({
                ...card,
                offline: !online.has(card.hostId),
            })),
        hidesThread: (id: string) =>
            [...cached.values()].some(({ pendingThread }) => pendingThread === id),
        handoffs: () =>
            Object.fromEntries(
                [...records].flatMap(([key, { phase, target }]) =>
                    phase.kind === "complete"
                        ? [[key, cardId({ hostId: target.hostId, threadId: phase.threadId })]]
                        : [],
                ),
            ),
    };
}
