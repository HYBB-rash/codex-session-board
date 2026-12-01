/// <reference lib="dom" />

import type {
    NativeProjectRegistryRequest,
    ProjectChange,
    ProjectValue,
} from "../project-management-types.js";
import { type DesktopCommand, type DesktopRequest, isThreadId } from "./world.js";

export { isThreadId } from "./world.js";

declare const hostBrand: unique symbol;
declare const threadBrand: unique symbol;
declare const logicalBrand: unique symbol;
declare const replicaBrand: unique symbol;

export type HostId = string & { readonly [hostBrand]: true };
export type ThreadId = string & { readonly [threadBrand]: true };
export type LogicalSectionId = string & { readonly [logicalBrand]: true };
export type HostSectionId = string & { readonly [replicaBrand]: true };
export const localHostId = "local" as HostId;
const interactiveSources = ["cli", "vscode", "appServer"];

export interface ThreadRef {
    hostId: HostId;
    threadId: ThreadId;
}

export interface SideChatLink {
    parentThreadId: ThreadId;
    childThreadId: ThreadId;
}

export type SideChatLinks =
    | { kind: "available"; links: SideChatLink[] }
    | { kind: "unavailable"; reason: string };

export interface Thread {
    id: ThreadId;
    name: string | null;
    preview: string;
    cwd: string;
    projectId: string | null;
    updatedAt: number;
    createdAt: number;
    recencyAt: number | null;
    section: { id: HostSectionId; name: string } | null;
    sectionEnteredAt: number | null;
    ephemeral: boolean;
    attachedToThreadId?: ThreadId | null;
    parentThreadId?: ThreadId | null;
    source?: string | { custom: string } | { subAgent: unknown };
    status: { type: string; activeFlags?: string[] };
    turns: Turn[];
}

export interface Turn {
    id: string;
    status: string;
    itemsView?: string;
    startedAt?: number | null;
    completedAt?: number | null;
    items: {
        id: string;
        type: string;
        clientId?: string;
        phase?: string;
        text?: string;
        content?: { type: string; text?: string }[];
    }[];
}

export interface HostConnection {
    hostId: HostId;
    epoch: number;
}

export interface SidebarContext {
    accountId: string;
    userId: string;
    remoteHostNames?: Readonly<Record<string, string>>;
    sections: {
        id: LogicalSectionId;
        name: string;
        hostSectionIds?: Record<string, HostSectionId>;
        itemKeys: string[];
    }[];
}

interface NativePacket {
    type?: string;
    hostId?: string;
    state?: string;
    method?: string;
    params?: { threadId?: string; watchId?: string; changedPaths?: string[] };
    message?: { id?: string; result?: unknown; error?: { code?: number; message?: string } };
}

interface Pending {
    connection: HostConnection;
    timeout: number;
    resolve(result: unknown): void;
    reject(error: Error): void;
}

interface Page<T> {
    data: T[];
    nextCursor: string | null;
}

export async function* cursorPages<Row>(
    read: (cursor: string | null) => Promise<Page<Row>>,
    repeated: string,
    limit?: { pages: () => number; exhausted: () => string },
) {
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let index = 0; index < (limit?.pages() ?? Infinity); index++) {
        const page = await read(cursor);
        yield page;
        cursor = page.nextCursor;
        if (!cursor) return;
        if (seen.has(cursor)) throw new Error(repeated);
        seen.add(cursor);
    }
    throw new Error(limit?.exhausted());
}

type PageMethod = "thread/list" | "thread/loaded/list" | "thread/turns/list" | "project/list";
const projectWriteProbes = {
    create: { method: "project/create", field: "name" },
    rename: { method: "project/update", field: "projectId" },
    changeDirectory: { method: "project/update", field: "projectId" },
    remove: { method: "project/delete", field: "projectId" },
} as const;
type ProjectWriteProbe = (typeof projectWriteProbes)[keyof typeof projectWriteProbes];
type NativeMethod =
    | PageMethod
    | "project/read"
    | "project/create"
    | "project/update"
    | "project/delete"
    | "thread/read"
    | "thread/start"
    | "turn/start"
    | "model/list"
    | "skills/list"
    | "permissionProfile/list"
    | "thread/name/set"
    | "thread/metadata/update"
    | "thread/archive"
    | "thread/unarchive"
    | "fs/readDirectory"
    | "fs/getMetadata"
    | "fs/readFile"
    | "fs/writeFile"
    | "fs/remove"
    | "fs/watch"
    | "fs/unwatch"
    | "command/exec";

export interface HostFileEntry {
    fileName: string;
    isFile: boolean;
}

export interface HostProject {
    id: string;
    name: string;
    roots: { path: string }[];
}

export interface DesktopTransport {
    bootstrap(): unknown;
    send(value: object): Promise<unknown>;
    sidebar(command: DesktopRequest): Promise<unknown>;
}

export function hostId(value: string): HostId | null {
    return value === "local" || /^remote-(ssh|wsl|control)[-:]/.test(value)
        ? (value as HostId)
        : null;
}

export function isRemoteControl(host: HostId): boolean {
    return /^remote-control[-:]/.test(host);
}

export function isSshHost(host: HostId): boolean {
    return /^remote-ssh[-:]/.test(host);
}

export function hostManagementError(host: HostId): string | undefined {
    if (host === localHostId || isSshHost(host)) return;
    if (isRemoteControl(host))
        return "本版本暂不支持通过 Remote Control 管理远程任务，请使用 SSH 连接。";
    return "本版本仅支持通过 SSH 管理远程任务。";
}

export function requireManagedHost(host: HostId): void {
    const error = hostManagementError(host);
    if (error) throw new Error(error);
}

const projectDiscoveryMethods: ReadonlySet<NativeMethod> = new Set([
    "project/list",
    "project/read",
    "thread/list",
    "thread/read",
    "thread/turns/list",
]);

export function cardId(ref: ThreadRef): string {
    return ref.hostId === "local" ? ref.threadId : JSON.stringify([ref.hostId, ref.threadId]);
}

export function cardThread(id: string): ThreadRef {
    if (isThreadId(id)) return { hostId: localHostId, threadId: id };
    if (!id.startsWith("[")) throw new Error("看板会话 ID 无效");
    const pair: unknown = JSON.parse(id);
    if (Array.isArray(pair) && pair.length === 2) {
        const [host, thread] = pair;
        const target = typeof host === "string" ? hostId(host) : null;
        if (target && isThreadId(thread)) {
            const reference = { hostId: target, threadId: thread };
            if (cardId(reference) === id) return reference;
        }
    }
    throw new Error("看板会话 ID 无效");
}

export function interactiveThread(thread: Thread): boolean {
    if (thread.ephemeral || !isThreadId(thread.id)) return false;
    return (
        thread.source === undefined ||
        (typeof thread.source === "string" && interactiveSources.includes(thread.source))
    );
}

export type DesktopConnection = ReturnType<typeof createDesktopConnection>;

export const nativeRequestTimeoutMs = 15000;
export function isDefiniteNativeWriteFailure(error: unknown) {
    if (!(error instanceof Error)) return false;
    if (error.name === "NativeRequestUnsent") return true;
    return (
        error.name === "NativeRequestRejected" &&
        "code" in error &&
        typeof error.code === "number" &&
        [-32600, -32601, -32602].includes(error.code)
    );
}

function isSideChatLink(value: unknown): value is SideChatLink {
    if (typeof value !== "object" || value === null) return false;
    const { parentThreadId, childThreadId } = value as Partial<SideChatLink>;
    return isThreadId(parentThreadId) && isThreadId(childThreadId);
}

function sideChatLinkReply(value: unknown): SideChatLinks {
    const reply = value as Partial<SideChatLinks> | null;
    if (
        reply?.kind === "available" &&
        Array.isArray(reply.links) &&
        reply.links.every(isSideChatLink)
    )
        return { kind: "available", links: reply.links };
    if (reply?.kind === "unavailable" && typeof reply.reason === "string" && reply.reason)
        return { kind: "unavailable", reason: reply.reason };
    return { kind: "unavailable", reason: "Codex 侧边会话关系回执无效" };
}

function matchesNativeError(error: unknown, code: number, message: string) {
    if (!(error instanceof Error) || !("code" in error)) return false;
    return error.code === code && error.message === message;
}

export function createDesktopConnection(transport: DesktopTransport) {
    const hosts = new Map<HostId, { epoch: number; connected: boolean; catalog: boolean }>();
    const requests = new Map<string, Pending>();
    const projectWriteChecks = new Map<
        HostId,
        Map<ProjectWriteProbe["method"], Promise<boolean>>
    >();

    function synchronizeCatalog() {
        const bootstrap = transport.bootstrap() as { catalogHostIds?: string[] } | null;
        if (!Array.isArray(bootstrap?.catalogHostIds)) return;
        const catalog = new Set(bootstrap.catalogHostIds.map(hostId).filter((key) => key !== null));
        for (const key of catalog) {
            if (!hosts.has(key)) hosts.set(key, { epoch: 0, connected: true, catalog: true });
        }
        for (const [key, state] of hosts) {
            const present = catalog.has(key);
            if (state.catalog !== present) setConnection(key, present, present);
        }
    }

    function knownHosts(): HostId[] {
        synchronizeCatalog();
        return [...hosts.keys()].filter((key) => !hostManagementError(key));
    }

    function projectDiscoveryHosts(): HostId[] {
        synchronizeCatalog();
        return [...hosts].flatMap(([key, state]) =>
            isRemoteControl(key) && (state.catalog || state.connected) ? [key] : [],
        );
    }

    function unsupportedHosts() {
        return [...hosts].flatMap(([key, state]) => {
            const reason = hostManagementError(key);
            return reason && (state.catalog || state.connected) ? [{ hostId: key, reason }] : [];
        });
    }

    function hostConnection(key: HostId): HostConnection {
        const state = hosts.get(key);
        if (!state?.connected) throw new Error(`Codex 连接已断开 (${key})`);
        return { hostId: key, epoch: state.epoch };
    }

    function capture(key: HostId): HostConnection {
        requireManagedHost(key);
        return hostConnection(key);
    }

    function captureProjectHost(key: HostId): HostConnection {
        return isRemoteControl(key) ? hostConnection(key) : capture(key);
    }

    function assertCurrent(connection: HostConnection): void {
        if (captureProjectHost(connection.hostId).epoch !== connection.epoch) {
            throw new Error("Codex 连接已变更，请刷新后重试");
        }
    }

    function receive(value: unknown): NativePacket | undefined {
        if (typeof value !== "object" || value === null) return;
        const packet = value as NativePacket;
        const key = typeof packet.hostId === "string" && hostId(packet.hostId);
        if (!key) return;
        if (packet.type === "codex-app-server-connection-changed") {
            setConnection(key, packet.state === "connected");
        }
        if (packet.type === "mcp-response" && typeof packet.message?.id === "string") {
            receiveReply(key, packet.message.id, packet.message);
        }
        return packet;
    }

    function setConnection(key: HostId, connected: boolean, catalog?: boolean): void {
        const previous = hosts.get(key);
        const present = catalog ?? previous?.catalog ?? false;
        if (previous?.connected === connected && previous.catalog === present) return;
        hosts.set(key, { epoch: (previous?.epoch ?? 0) + 1, connected, catalog: present });
        projectWriteChecks.delete(key);
        for (const [id, pending] of requests) {
            if (pending.connection.hostId === key) fail(id, "Codex 连接已变更");
        }
    }

    function receiveReply(
        key: HostId,
        id: string,
        reply: NonNullable<NativePacket["message"]>,
    ): void {
        const pending = takeRequest(id);
        if (!pending) return;
        if (pending.connection.hostId !== key) {
            pending.reject(new Error("Codex 回执主机不一致"));
            return;
        }
        if (reply.error) {
            pending.reject(
                Object.assign(new Error(reply.error.message ?? "Codex 请求失败"), {
                    name: "NativeRequestRejected",
                    code: reply.error.code,
                }),
            );
            return;
        }
        pending.resolve(reply.result);
    }

    function takeRequest(id: string): Pending | undefined {
        const pending = requests.get(id);
        if (!pending) return;
        window.clearTimeout(pending.timeout);
        requests.delete(id);
        return pending;
    }

    function fail(id: string, message: string): void {
        takeRequest(id)?.reject(new Error(message));
    }

    function request(
        connection: HostConnection,
        method: NativeMethod,
        params: object,
        timeoutMs = nativeRequestTimeoutMs,
    ): Promise<unknown> {
        try {
            if (!projectDiscoveryMethods.has(method)) requireManagedHost(connection.hostId);
            assertCurrent(connection);
        } catch (error) {
            throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
                name: "NativeRequestUnsent",
            });
        }
        const id = crypto.randomUUID();
        return new Promise((resolve, reject) => {
            const timeout = window.setTimeout(
                () => fail(id, `Codex ${method} 请求超时`),
                timeoutMs,
            );
            requests.set(id, { connection, timeout, resolve, reject });
            void transport
                .send({
                    type: "mcp-request",
                    hostId: connection.hostId,
                    request: { id, method, params },
                })
                .catch((error: unknown) => fail(id, String(error)));
        });
    }

    async function page<T>(
        connection: HostConnection,
        method: PageMethod,
        params: object,
        timeoutMs?: number,
    ): Promise<Page<T>> {
        const reply = (await request(connection, method, params, timeoutMs)) as Partial<
            Page<T>
        > | null;
        if (
            !Array.isArray(reply?.data) ||
            (reply.nextCursor != null && typeof reply.nextCursor !== "string")
        ) {
            throw new Error(`Codex ${method} 分页回执无效`);
        }
        return { data: reply.data, nextCursor: reply.nextCursor ?? null };
    }

    async function list(
        connection: HostConnection,
        archived: boolean,
        cursor: string | null,
        limit: number,
    ): Promise<Page<Thread>> {
        return page(connection, "thread/list", {
            cursor,
            limit,
            archived,
            sortKey: "updated_at",
            sortDirection: "desc",
            sourceKinds: interactiveSources,
            modelProviders: [],
            useStateDbOnly: true,
        });
    }

    async function loaded(
        connection: HostConnection,
        cursor: string | null,
        limit: number,
        timeoutMs?: number,
    ): Promise<Page<ThreadId>> {
        const reply = (await request(
            connection,
            "thread/loaded/list",
            { cursor, limit },
            timeoutMs,
        )) as Partial<Page<unknown>> | null;
        assertCurrent(connection);
        if (
            !Array.isArray(reply?.data) ||
            !reply.data.every(isThreadId) ||
            (reply.nextCursor !== null &&
                (typeof reply.nextCursor !== "string" || reply.nextCursor === ""))
        )
            throw new Error("Codex thread/loaded/list 分页回执无效");
        return { data: reply.data, nextCursor: reply.nextCursor };
    }

    function projects(
        connection: HostConnection,
        cursor: string | null,
    ): Promise<Page<HostProject>> {
        return page(connection, "project/list", { cursor, limit: 100 });
    }

    function projectValue(reply: unknown): ProjectValue {
        const value = (reply as { project?: HostProject } | null)?.project;
        if (
            typeof value?.id !== "string" ||
            typeof value.name !== "string" ||
            !Array.isArray(value.roots) ||
            !value.roots.every((root) => typeof root?.path === "string")
        )
            throw new Error("Codex 项目回执无效");
        return { id: value.id, name: value.name, roots: value.roots.map(({ path }) => path) };
    }

    async function probeProjectWrite(connection: HostConnection, probe: ProjectWriteProbe) {
        try {
            await request(connection, probe.method, {});
            return false;
        } catch (error) {
            const message = `Invalid request: missing field \`${probe.field}\``;
            if (matchesNativeError(error, -32600, message)) return true;
            if (isDefiniteNativeWriteFailure(error)) return false;
            throw error;
        }
    }

    function supportsProjectWrite(
        connection: HostConnection,
        action: keyof typeof projectWriteProbes,
    ): Promise<boolean> {
        assertCurrent(connection);
        let checks = projectWriteChecks.get(connection.hostId);
        if (!checks) {
            checks = new Map();
            projectWriteChecks.set(connection.hostId, checks);
        }
        const probe = projectWriteProbes[action];
        const existing = checks.get(probe.method);
        if (existing) return existing;
        const result = probeProjectWrite(connection, probe).catch(() => {
            checks.delete(probe.method);
            return false;
        });
        checks.set(probe.method, result);
        return result;
    }

    const projectRegistry = {
        supportsWrite: supportsProjectWrite,
        async validateDirectory(connection: HostConnection, path: string): Promise<void> {
            const metadata = (await request(connection, "fs/getMetadata", { path })) as {
                isDirectory?: unknown;
            } | null;
            if (metadata?.isDirectory !== true)
                throw new Error("工作目录必须是目标主机上已存在的目录");
        },
        async read(connection: HostConnection, projectId: string): Promise<ProjectValue | null> {
            try {
                return projectValue(await request(connection, "project/read", { projectId }));
            } catch (error) {
                if (matchesNativeError(error, -32602, `project not found: ${projectId}`))
                    return null;
                throw error;
            }
        },
        async create(
            connection: HostConnection,
            project: ProjectChange,
            idempotencyKey: string,
        ): Promise<ProjectValue> {
            return projectValue(
                await request(connection, "project/create", {
                    name: project.name,
                    roots: project.roots.map((path) => ({ path })),
                    idempotencyKey,
                }),
            );
        },
        async update(
            connection: HostConnection,
            projectId: string,
            fields: Partial<ProjectChange>,
        ) {
            const { name, roots } = fields;
            return projectValue(
                await request(connection, "project/update", {
                    projectId,
                    ...(name !== undefined && { name }),
                    ...(roots && { roots: roots.map((path) => ({ path })) }),
                }),
            );
        },
        async remove(connection: HostConnection, projectId: string): Promise<void> {
            await request(connection, "project/delete", { projectId });
        },
    };

    function turns(
        connection: HostConnection,
        threadId: ThreadId,
        itemsView: "summary" | "notLoaded" | "full",
        cursor: string | null = null,
        timeoutMs?: number,
    ): Promise<Page<Turn>> {
        return page(
            connection,
            "thread/turns/list",
            {
                threadId,
                limit: 1,
                sortDirection: "desc",
                itemsView,
                cursor,
            },
            timeoutMs,
        );
    }

    async function rename(
        connection: HostConnection,
        threadId: ThreadId,
        name: string,
        timeoutMs?: number,
    ): Promise<void> {
        await request(connection, "thread/name/set", { threadId, name }, timeoutMs);
    }

    async function assignProject(
        connection: HostConnection,
        threadId: ThreadId,
        projectId: string,
    ): Promise<void> {
        await request(connection, "thread/metadata/update", { threadId, projectId });
    }

    async function setArchived(
        connection: HostConnection,
        threadId: ThreadId,
        archived: boolean,
    ): Promise<void> {
        await request(connection, archived ? "thread/archive" : "thread/unarchive", {
            threadId,
        });
    }

    async function read(
        connection: HostConnection,
        threadId: ThreadId,
        includeTurns: boolean,
        timeoutMs?: number,
    ): Promise<Thread> {
        const reply = (await request(
            connection,
            "thread/read",
            { threadId, includeTurns },
            timeoutMs,
        )) as {
            thread?: Thread;
        } | null;
        if (reply?.thread?.id !== threadId) throw new Error("Codex 回执会话不一致");
        return reply.thread;
    }

    async function context(): Promise<SidebarContext> {
        return (await transport.sidebar({ kind: "context" })) as SidebarContext;
    }

    async function sideChatLinks(
        connection: HostConnection,
        { accountId, userId }: SidebarContext,
        timeoutMs = nativeRequestTimeoutMs,
    ): Promise<SideChatLinks> {
        assertCurrent(connection);
        let timeout: number | undefined;
        try {
            const result = await Promise.race([
                transport.sidebar({
                    kind: "side-chat-links",
                    hostId: connection.hostId,
                    accountId,
                    userId,
                }),
                new Promise<never>((_resolve, reject) => {
                    timeout = window.setTimeout(
                        () => reject(new Error("Codex 侧边会话关系读取超时")),
                        timeoutMs,
                    );
                }),
            ]);
            assertCurrent(connection);
            return sideChatLinkReply(result);
        } finally {
            window.clearTimeout(timeout);
        }
    }

    async function dataHome(
        connection: HostConnection,
        identity: Pick<SidebarContext, "accountId" | "userId">,
    ): Promise<string> {
        assertCurrent(connection);
        const home = await transport.sidebar({
            kind: "data-home",
            hostId: connection.hostId,
            ...identity,
        });
        assertCurrent(connection);
        if (typeof home !== "string" || !home.startsWith("/") || home.includes("\0"))
            throw new Error("目标主机的 Codex 数据目录无效");
        return home.replace(/\/+$/, "");
    }

    async function taskCommand(
        connection: HostConnection,
        cwd: string,
        command: string[],
        options: { writableRoots?: string[]; timeoutMs?: number } = {},
    ) {
        const result = (await request(
            connection,
            "command/exec",
            {
                command,
                cwd,
                timeoutMs: options.timeoutMs ?? 5000,
                outputBytesCap: 16384,
                sandboxPolicy: {
                    type: "workspaceWrite",
                    writableRoots: options.writableRoots ?? [cwd],
                    networkAccess: false,
                    excludeTmpdirEnvVar: true,
                    excludeSlashTmp: true,
                },
            },
            options.timeoutMs === undefined
                ? undefined
                : options.timeoutMs + nativeRequestTimeoutMs,
        )) as { exitCode?: number; stdout?: string; stderr?: string } | null;
        if (!Number.isSafeInteger(result?.exitCode)) throw new Error("目标主机命令回执无效");
        return result as { exitCode: number; stdout?: string; stderr?: string };
    }

    async function readFileBase64(connection: HostConnection, path: string): Promise<string> {
        const reply = (await request(connection, "fs/readFile", { path })) as {
            dataBase64?: string;
        } | null;
        if (typeof reply?.dataBase64 !== "string") throw new Error("目标主机文件回执无效");
        return reply.dataBase64;
    }

    const taskFiles = {
        async list(connection: HostConnection, path: string): Promise<HostFileEntry[]> {
            const reply = (await request(connection, "fs/readDirectory", { path })) as {
                entries?: HostFileEntry[];
            } | null;
            if (!Array.isArray(reply?.entries)) throw new Error("目标主机目录回执无效");
            return reply.entries;
        },
        async read(connection: HostConnection, path: string): Promise<string> {
            return new TextDecoder("utf-8", { fatal: true }).decode(
                Uint8Array.from(atob(await readFileBase64(connection, path)), (byte) =>
                    byte.charCodeAt(0),
                ),
            );
        },
        write(connection: HostConnection, path: string, text: string) {
            const bytes = new TextEncoder().encode(text);
            return taskFiles.writeBase64(
                connection,
                path,
                btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")),
            );
        },
        readBase64: readFileBase64,
        writeBase64(connection: HostConnection, path: string, dataBase64: string) {
            return request(connection, "fs/writeFile", { path, dataBase64 });
        },
        remove(connection: HostConnection, path: string) {
            return request(connection, "fs/remove", { path, force: true, recursive: false });
        },
        watch(connection: HostConnection, path: string, watchId: string) {
            return request(connection, "fs/watch", { path, watchId });
        },
        unwatch(connection: HostConnection, watchId: string) {
            return request(connection, "fs/unwatch", { watchId });
        },
    };

    async function navigate(
        command: Extract<
            DesktopCommand,
            {
                kind:
                    | "open"
                    | "new"
                    | "settings"
                    | "draft"
                    | "todo-native-status"
                    | "todo-native-open"
                    | "todo-native-close"
                    | "todo-worktree";
            }
        >,
    ): Promise<unknown> {
        if ("hostId" in command) {
            const target = hostId(command.hostId);
            if (target && !(command.kind === "open" && isRemoteControl(target)))
                requireManagedHost(target);
        }
        return transport.sidebar(command);
    }

    async function matchesLocalProjectRoot(cwd: string, roots: string[]): Promise<boolean> {
        if (roots.includes(cwd)) return true;
        if (!roots.length) return false;
        return (await transport.sidebar({ kind: "local-project-root", cwd, roots })) === true;
    }

    function nativeProjectRegistry(
        command: NativeProjectRegistryRequest,
        identity: Pick<SidebarContext, "accountId" | "userId">,
    ) {
        return transport.sidebar({ ...command, ...identity });
    }

    async function move(
        connection: HostConnection,
        identity: Pick<SidebarContext, "accountId" | "userId">,
        threadId: ThreadId,
        from: LogicalSectionId | null,
        to: LogicalSectionId,
    ): Promise<void> {
        assertCurrent(connection);
        await transport.sidebar({
            kind: "move",
            ...identity,
            hostId: connection.hostId,
            threadId,
            from,
            to,
        });
        assertCurrent(connection);
    }

    return {
        knownHosts,
        projectDiscoveryHosts,
        unsupportedHosts,
        capture,
        captureProjectHost,
        assertCurrent,
        receive,
        list,
        loaded,
        projects,
        projectRegistry,
        turns,
        rename,
        assignProject,
        setArchived,
        read,
        request,
        context,
        sideChatLinks,
        dataHome,
        taskCommand,
        taskFiles,
        navigate,
        nativeProjectRegistry,
        matchesLocalProjectRoot,
        move,
    };
}
