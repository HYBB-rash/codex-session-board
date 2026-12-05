/// <reference lib="dom" />

import { pendingRequests, whileActive, withTimeout } from "../../runtime/requests.js";
import { base64Bytes } from "../encoding.js";
import type {
    NativeProjectRegistryRequest,
    ProjectChange,
    ProjectValue,
} from "../project-management-types.js";
import {
    type DesktopAccount,
    encodeCardId,
    type HostId,
    hostId,
    isRemoteControl,
    isSshHost,
    isThreadId,
    localHostId,
    type ThreadId,
} from "./identity.js";
import type { DesktopNavigation, DesktopRequest } from "./world.js";

export {
    accountKey,
    encodeCardId,
    type HostId,
    hostId,
    isRemoteControl,
    isSshHost,
    isThreadId,
    localHostId,
    type ThreadId,
} from "./identity.js";

declare const logicalBrand: unique symbol;
declare const replicaBrand: unique symbol;

export type LogicalSectionId = string & { readonly [logicalBrand]: true };
export type HostSectionId = string & { readonly [replicaBrand]: true };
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

export interface SidebarSection<SectionId extends string, ReplicaId extends string> {
    id: SectionId;
    name: string;
    hostSectionIds?: Record<string, ReplicaId>;
    itemKeys: string[];
}

export interface SidebarContext extends DesktopAccount {
    remoteHostNames?: Readonly<Record<string, string>>;
    sections: SidebarSection<LogicalSectionId, HostSectionId>[];
}

interface NativePacket {
    type?: string;
    hostId?: string;
    state?: string;
    method?: string;
    params?: { threadId?: string; watchId?: string; changedPaths?: string[] };
    message?: { id?: string; result?: unknown; error?: { code?: number; message?: string } };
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
type ThreadWriteFields = {
    "thread/name/set": { threadId: ThreadId; name: string };
    "thread/metadata/update": { threadId: ThreadId; projectId: string };
} & Record<"thread/archive" | "thread/unarchive", { threadId: ThreadId }>;
type NativeMethod =
    | PageMethod
    | ProjectWriteProbe["method"]
    | keyof ThreadWriteFields
    | "project/read"
    | "thread/read"
    | "thread/start"
    | "turn/start"
    | "model/list"
    | "config/read"
    | "configRequirements/read"
    | "skills/list"
    | "permissionProfile/list"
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

export function toProjectValue({ id, name, roots }: HostProject): ProjectValue {
    return { id, name, roots: roots.map(({ path }) => path) };
}

export interface DesktopTransport {
    bootstrap(): unknown;
    send(value: object): Promise<unknown>;
    sidebar(command: DesktopRequest): Promise<unknown>;
}

type HostSidebarCommand<
    Command = Extract<DesktopRequest, { kind: "side-chat-links" | "data-home" | "move" }>,
> = Command extends DesktopRequest ? Omit<Command, "hostId"> : never;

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

export function cardThread(id: string): ThreadRef {
    if (isThreadId(id)) return { hostId: localHostId, threadId: id };
    if (!id.startsWith("[")) throw new Error("看板会话 ID 无效");
    const pair: unknown = JSON.parse(id);
    if (Array.isArray(pair) && pair.length === 2) {
        const [host, thread] = pair;
        const target = typeof host === "string" ? hostId(host) : null;
        if (target && isThreadId(thread) && encodeCardId(target, thread) === id)
            return { hostId: target, threadId: thread };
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

export function isCurrentConnection(
    desktop: Pick<DesktopConnection, "assertCurrent">,
    connection?: HostConnection,
): connection is HostConnection {
    if (!connection) return false;
    try {
        desktop.assertCurrent(connection);
        return true;
    } catch {
        return false;
    }
}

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

function hostState(epoch: number, connected: boolean, catalog: boolean) {
    const projectWrites = new Map<ProjectWriteProbe["method"], Promise<boolean>>();
    return { epoch, connected, catalog, projectWrites };
}

export function createDesktopConnection(transport: DesktopTransport, signal?: AbortSignal) {
    const hosts = new Map<HostId, ReturnType<typeof hostState>>();
    const requests = pendingRequests<string, unknown, HostId>();
    const watches = new Map<string, HostConnection>();
    signal?.addEventListener(
        "abort",
        () => {
            for (const [watchId, connection] of watches) {
                if (isCurrentConnection({ assertCurrent: currentHost }, connection))
                    void request(connection, "fs/unwatch", { watchId }).catch(() => undefined);
            }
            watches.clear();
            hosts.clear();
            requests.cancel("看板已关闭");
        },
        { once: true },
    );

    function sidebar(command: DesktopRequest) {
        return whileActive(signal, () => transport.sidebar(command));
    }

    function synchronizeCatalog() {
        signal?.throwIfAborted();
        const bootstrap = transport.bootstrap() as { catalogHostIds?: string[] } | null;
        if (!Array.isArray(bootstrap?.catalogHostIds)) return;
        const catalog = new Set(bootstrap.catalogHostIds.map(hostId).filter((key) => key !== null));
        for (const key of catalog) {
            if (!hosts.has(key)) hosts.set(key, hostState(0, true, true));
        }
        for (const [key, state] of hosts) {
            const present = catalog.has(key);
            if (state.catalog !== present) setConnection(key, present, present);
        }
    }

    function connectedHost(key: HostId, projectDiscovery = false) {
        if (!projectDiscovery || !isRemoteControl(key)) requireManagedHost(key);
        const state = hosts.get(key);
        if (!state?.connected) throw new Error(`Codex 连接已断开 (${key})`);
        return state;
    }

    function captureHost(key: HostId, projectDiscovery: boolean): HostConnection {
        return { hostId: key, epoch: connectedHost(key, projectDiscovery).epoch };
    }

    function currentHost(connection: HostConnection, projectDiscovery = true) {
        const state = connectedHost(connection.hostId, projectDiscovery);
        if (state.epoch !== connection.epoch) throw new Error("Codex 连接已变更，请刷新后重试");
        return state;
    }

    async function hostSidebar<Value>(
        connection: HostConnection,
        command: HostSidebarCommand,
        readback: (reply: unknown) => Value,
        timeout = nativeRequestTimeoutMs,
    ) {
        currentHost(connection);
        const request = sidebar({ ...command, hostId: connection.hostId });
        const reply = await (command.kind === "side-chat-links"
            ? withTimeout(request, timeout, "Codex 侧边会话关系读取超时")
            : request);
        currentHost(connection);
        return readback(reply);
    }

    function setConnection(key: HostId, connected: boolean, catalog?: boolean): void {
        const previous = hosts.get(key);
        const present = catalog ?? previous?.catalog ?? false;
        if (previous?.connected === connected && previous.catalog === present) return;
        for (const [watchId, connection] of watches)
            if (connection.hostId === key) watches.delete(watchId);
        hosts.set(key, hostState((previous?.epoch ?? 0) + 1, connected, present));
        requests.cancel("Codex 连接已变更", (host) => host === key);
    }

    function receiveReply(
        key: HostId,
        id: string,
        reply: NonNullable<NativePacket["message"]>,
    ): void {
        const pending = requests.take(id);
        if (!pending) return;
        if (pending.owner !== key) {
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

    function request(
        connection: HostConnection,
        method: NativeMethod,
        params: object,
        timeoutMs = nativeRequestTimeoutMs,
    ): Promise<unknown> {
        try {
            currentHost(connection, projectDiscoveryMethods.has(method));
        } catch (error) {
            throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
                name: "NativeRequestUnsent",
            });
        }
        const id = crypto.randomUUID();
        return requests.request(
            id,
            connection.hostId,
            timeoutMs,
            `Codex ${method} 请求超时`,
            () => {
                void transport
                    .send({
                        type: "mcp-request",
                        hostId: connection.hostId,
                        request: { id, method, params },
                    })
                    .catch((error: unknown) => requests.reject(id, new Error(String(error))));
            },
        );
    }

    async function page<T>(
        connection: HostConnection,
        method: PageMethod,
        params: object,
        timeoutMs?: number,
        loadedRow?: (value: unknown) => value is T,
    ): Promise<Page<T>> {
        const reply = (await request(connection, method, params, timeoutMs)) as Partial<
            Page<T>
        > | null;
        if (loadedRow) currentHost(connection);
        if (
            !Array.isArray(reply?.data) ||
            (loadedRow &&
                (!reply.data.every(loadedRow) ||
                    reply.nextCursor === undefined ||
                    reply.nextCursor === "")) ||
            (reply.nextCursor != null && typeof reply.nextCursor !== "string")
        ) {
            throw new Error(`Codex ${method} 分页回执无效`);
        }
        return { data: reply.data, nextCursor: reply.nextCursor ?? null };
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
        return toProjectValue(value);
    }

    async function writeProject(
        connection: HostConnection,
        method: "project/create" | "project/update",
        fields: () => object,
    ) {
        return projectValue(await request(connection, method, fields()));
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
        const checks = currentHost(connection).projectWrites;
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
        create(connection: HostConnection, project: ProjectChange, idempotencyKey: string) {
            return writeProject(connection, "project/create", () => ({
                name: project.name,
                roots: project.roots.map((path) => ({ path })),
                idempotencyKey,
            }));
        },
        update(connection: HostConnection, projectId: string, fields: Partial<ProjectChange>) {
            return writeProject(connection, "project/update", () => {
                const { name, roots } = fields;
                return {
                    projectId,
                    ...(name !== undefined && { name }),
                    ...(roots && { roots: roots.map((path) => ({ path })) }),
                };
            });
        },
        async remove(connection: HostConnection, projectId: string): Promise<void> {
            await request(connection, "project/delete", { projectId });
        },
    };

    function sideChatLinks(
        connection: HostConnection,
        { accountId, userId }: SidebarContext,
        timeoutMs?: number,
    ): Promise<SideChatLinks> {
        const command = { kind: "side-chat-links", accountId, userId } as const;
        return hostSidebar(connection, command, sideChatLinkReply, timeoutMs);
    }

    async function taskCommand(
        connection: HostConnection,
        cwd: string,
        command: string[],
        options: { readOnly?: boolean; writableRoots?: string[]; timeoutMs?: number } = {},
    ) {
        const sandboxPolicy = options.readOnly
            ? { type: "readOnly", networkAccess: false }
            : {
                  type: "workspaceWrite",
                  writableRoots: options.writableRoots ?? [cwd],
                  networkAccess: false,
                  excludeTmpdirEnvVar: true,
                  excludeSlashTmp: true,
              };
        const result = (await request(
            connection,
            "command/exec",
            {
                command,
                cwd,
                timeoutMs: options.timeoutMs ?? 5000,
                outputBytesCap: 16384,
                sandboxPolicy,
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
            const bytes = base64Bytes(await readFileBase64(connection, path));
            return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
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
            const ready = request(connection, "fs/watch", { path, watchId });
            if (signal) watches.set(watchId, connection);
            return ready;
        },
        unwatch(connection: HostConnection, watchId: string) {
            watches.delete(watchId);
            return request(connection, "fs/unwatch", { watchId });
        },
    };

    function move(
        connection: HostConnection,
        identity: DesktopAccount,
        threadId: ThreadId,
        from: LogicalSectionId | null,
        to: LogicalSectionId,
    ): Promise<void> {
        const command = { kind: "move", ...identity, threadId, from, to } as const;
        return hostSidebar(connection, command, () => undefined);
    }

    return {
        knownHosts(): HostId[] {
            synchronizeCatalog();
            return [...hosts.keys()].filter((key) => !hostManagementError(key));
        },
        connected: (key: HostId) => hosts.get(key)?.connected === true,
        projectDiscoveryHosts(): HostId[] {
            synchronizeCatalog();
            return [...hosts].flatMap(([key, state]) =>
                isRemoteControl(key) && (state.catalog || state.connected) ? [key] : [],
            );
        },
        unsupportedHosts() {
            return [...hosts].flatMap(([key, state]) => {
                const reason = hostManagementError(key);
                return reason && (state.catalog || state.connected)
                    ? [{ hostId: key, reason }]
                    : [];
            });
        },
        capture: (key: HostId) => captureHost(key, false),
        captureProjectHost: (key: HostId) => captureHost(key, true),
        assertCurrent(connection: HostConnection): void {
            currentHost(connection);
        },
        receive(value: unknown) {
            if (signal?.aborted || typeof value !== "object" || value === null) return;
            const packet = value as NativePacket;
            const key = typeof packet.hostId === "string" && hostId(packet.hostId);
            if (!key) return;
            if (packet.type === "codex-app-server-connection-changed") {
                setConnection(key, packet.state === "connected");
            }
            if (packet.type === "mcp-response" && typeof packet.message?.id === "string") {
                receiveReply(key, packet.message.id, packet.message);
            }
            return packet as NativePacket & { hostId: HostId };
        },
        async list(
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
        },
        loaded(
            connection: HostConnection,
            cursor: string | null,
            limit: number,
            timeoutMs?: number,
        ): Promise<Page<ThreadId>> {
            return page(connection, "thread/loaded/list", { cursor, limit }, timeoutMs, isThreadId);
        },
        projects(connection: HostConnection, cursor: string | null): Promise<Page<HostProject>> {
            return page(connection, "project/list", { cursor, limit: 100 });
        },
        projectRegistry,
        turns(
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
        },
        async writeThread<Method extends keyof ThreadWriteFields>(
            connection: HostConnection,
            method: Method,
            fields: ThreadWriteFields[Method],
            timeoutMs?: number,
        ): Promise<void> {
            await request(connection, method, fields, timeoutMs);
        },
        async read(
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
        },
        request,
        async context(): Promise<SidebarContext> {
            return (await sidebar({ kind: "context" })) as SidebarContext;
        },
        sideChatLinks,
        dataHome(connection: HostConnection, identity: DesktopAccount): Promise<string> {
            return hostSidebar(connection, { kind: "data-home", ...identity }, (home) => {
                if (typeof home !== "string" || !home.startsWith("/") || home.includes("\0"))
                    throw new Error("目标主机的 Codex 数据目录无效");
                return home.replace(/\/+$/, "");
            });
        },
        taskCommand,
        taskFiles,
        async navigate(command: DesktopNavigation): Promise<unknown> {
            if ("hostId" in command) {
                const target = hostId(command.hostId);
                if (target && !(command.kind === "open" && isRemoteControl(target)))
                    requireManagedHost(target);
            }
            return sidebar(command);
        },
        nativeProjectRegistry(
            command: NativeProjectRegistryRequest,
            identity: Pick<SidebarContext, "accountId" | "userId">,
        ) {
            return sidebar({ ...command, ...identity });
        },
        async matchesLocalProjectRoot(cwd: string, roots: string[]): Promise<boolean> {
            if (roots.includes(cwd)) return true;
            if (!roots.length) return false;
            return (await sidebar({ kind: "local-project-root", cwd, roots })) === true;
        },
        move,
    };
}
