/// <reference lib="dom" />

import { sideChatIssue } from "../../i18n/wire/sideChat.js";
import { pendingRequests, whileActive, withTimeout } from "../../runtime/requests.js";
import { base64Bytes } from "../encoding.js";
import type {
    NativeProjectRegistryRequest,
    ProjectChange,
    ProjectValue,
} from "../project-management-types.js";
import type { ArchiveOperation, ArchiveReply } from "./archive-operation.js";
import type { CloudReplies, CloudRequest } from "./cloud.js";
import { dataHomePath } from "./host-path.js";
import {
    type DesktopAccount,
    encodeCardId,
    type HostId,
    hostId,
    isRemoteControl,
    isSshHost,
    isThreadId,
    isUuid,
    localHostId,
    type ThreadId,
} from "./identity.js";
import { localMembershipReply } from "./local-projects.js";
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
const interactiveSources = ["cli", "vscode", "appServer", "exec"];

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
    nativeIndicators?: { hasUnreadTurn?: boolean; hasSideChatError?: boolean };
    historyMode?: "legacy" | "paginated";
    sessionId?: string;
    forkedFromId?: string | null;
    path?: string | null;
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
    error?: { message: string; codexErrorInfo?: unknown } | null;
    items: {
        id: string;
        type: string;
        clientId?: string;
        phase?: string;
        text?: string;
        content?: { type: string; text?: string }[];
    }[];
}

type TimelineEntry = {
    type?: unknown;
    turnId?: unknown;
    status?: unknown;
    position?: number;
    item?: { type?: string };
};

function timelineTail(entry?: TimelineEntry) {
    if (!entry) return null;
    return JSON.stringify([
        entry.position,
        entry.turnId,
        entry.type,
        entry.status,
        entry.item?.type,
    ]);
}

async function matchTerminalBoundary(
    read: (cursor: string | null) => Promise<Page<TimelineEntry>>,
    turn: Turn,
) {
    let previous = Infinity;
    let head: string | null = null;
    for await (const { data } of cursorPages(read, "时间线游标重复", {
        pages: () => 8,
        exhausted: () => "时间线未找到本轮终止证据",
    })) {
        if (!data.length) return false;
        head ??= timelineTail(data.at(-1));
        for (const entry of data.toReversed()) {
            if (!orderedTimelineEntry(entry, turn.id, previous)) return false;
            previous = entry.position;
            if (appendedItem(entry)) continue;
            const result = terminalEntry(entry, turn);
            if (!result || head !== timelineTail((await read(null)).data.at(-1))) return false;
            return result;
        }
    }
    return false;
}

function terminalEntry(entry: TimelineEntry, turn: Turn) {
    if (entry.type === "turnCompleted") return entry.status === turn.status;
    if (
        entry.type === "turnStarted" ||
        (entry.type === "item" && entry.item?.type === "userMessage")
    )
        return "missing" as const;
    return false;
}

function appendedItem(entry: TimelineEntry) {
    return entry.type === "item" && Boolean(entry.item?.type) && entry.item?.type !== "userMessage";
}

function orderedTimelineEntry(
    entry: TimelineEntry,
    turn: string,
    previous: number,
): entry is TimelineEntry & { position: number } {
    const position = entry?.position;
    return (
        entry?.turnId === turn &&
        typeof position === "number" &&
        Number.isSafeInteger(position) &&
        position >= 0 &&
        position < previous
    );
}

export interface HostConnection {
    hostId: HostId;
    epoch: string;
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
    params?: {
        threadId?: string;
        thread?: { id?: string };
        watchId?: string;
        changedPaths?: string[];
    };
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

type PageMethod =
    | "thread/list"
    | "thread/loaded/list"
    | "thread/turns/list"
    | "thread/timeline/list"
    | "project/list";
const projectWriteProbes = {
    create: { method: "project/create", field: "name" },
    rename: { method: "project/update", field: "projectId" },
    changeDirectory: { method: "project/update", field: "projectId" },
    remove: { method: "project/delete", field: "projectId" },
} as const;
type ProjectWriteProbe = (typeof projectWriteProbes)[keyof typeof projectWriteProbes];
type ThreadWriteFields = {
    "thread/metadata/update": { threadId: ThreadId; projectId: string };
};
type NativeMethod =
    | PageMethod
    | ProjectWriteProbe["method"]
    | keyof ThreadWriteFields
    | "project/read"
    | "thread/read"
    | "thread/realtime/list"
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

export interface WindowRequest {
    client: string;
    hostId: HostId;
    method: NativeMethod;
    params: object;
    timeoutMs: number;
}

type WindowRpc = (request?: WindowRequest) => Promise<unknown>;

export interface DesktopTransport {
    bootstrap(): unknown;
    nativeArchive?(request: ArchiveOperation, client?: string): Promise<ArchiveReply>;
    windowRpc?(): WindowRpc | undefined;
    recordWatch?(host: HostId, id: string, action: "register" | "released"): Promise<string[]>;
    send(value: object): Promise<unknown>;
    sidebar(command: DesktopRequest): Promise<unknown>;
}

type HostSidebarCommand<
    Command = Extract<
        DesktopRequest,
        { kind: "side-chat-links" | "data-home" | "move" | "local-project-memberships" }
    >,
> = Command extends DesktopRequest ? Omit<Command, "hostId"> : never;

export function hostManagementError(host: HostId): string | undefined {
    if (host === localHostId || isSshHost(host) || isRemoteControl(host)) return;
    return "本版本支持通过 SSH 或 Remote Control 发现远程会话。";
}

export function requireManagedHost(host: HostId): void {
    const error = hostManagementError(host);
    if (error) throw new Error(error);
}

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

export function threadIdentityError(message: string) {
    return Object.assign(new Error(message), { name: "ThreadIdentityError" });
}

export function interactiveThread(thread: Thread): boolean {
    return isThreadId(thread?.id) && interactiveSource(thread);
}

export function interactiveSource(thread: Thread) {
    if (thread.source === "exec")
        return thread.ephemeral === false && !thread.attachedToThreadId && !thread.parentThreadId;
    return (
        !thread.ephemeral &&
        (thread.source === undefined ||
            (typeof thread.source === "string" && interactiveSources.includes(thread.source)))
    );
}

export function validThreadSummary(thread: Thread) {
    const flags = thread.status?.activeFlags;
    return (
        typeof thread.status?.type === "string" &&
        (flags == null || Array.isArray(flags)) &&
        (thread.name == null || typeof thread.name === "string") &&
        (thread.preview == null || typeof thread.preview === "string") &&
        typeof thread.cwd === "string" &&
        Number.isFinite(thread.updatedAt) &&
        Number.isFinite(thread.createdAt)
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
    return { kind: "unavailable", reason: sideChatIssue.invalidLinks };
}

function matchesNativeError(error: unknown, code: number, message: string) {
    if (!(error instanceof Error) || !("code" in error)) return false;
    return error.code === code && error.message === message;
}

function hostState(connected: boolean, catalog: boolean, client?: string) {
    const projectWrites = new Map<ProjectWriteProbe["method"], Promise<boolean>>();
    return { epoch: crypto.randomUUID(), connected, catalog, client, projectWrites };
}

function windowClients(rows: unknown) {
    if (!Array.isArray(rows)) throw new Error("原生主机目录无效");
    const ready = new Map<HostId, string>();
    for (const row of rows) {
        if (typeof row?.hostId !== "string" || !isUuid(row.client))
            throw new Error("原生主机目录无效");
        const key = hostId(row.hostId);
        if (!key) continue;
        if (ready.has(key)) throw new Error("原生主机目录重复");
        ready.set(key, row.client);
    }
    return ready;
}

export function createDesktopConnection(transport: DesktopTransport, signal?: AbortSignal) {
    const hosts = new Map<HostId, ReturnType<typeof hostState>>();
    let discovery = 0;
    const requests = pendingRequests<string, unknown, HostId>();
    const watches = new Map<
        string,
        { connection: HostConnection; path: string; suspended?: Promise<unknown> }
    >();

    function releaseWatch(connection: HostConnection, watchId: string) {
        const release = request(connection, "fs/unwatch", { watchId });
        if (!transport.recordWatch) return release;
        return release.then(() => transport.recordWatch?.(connection.hostId, watchId, "released"));
    }

    function suspendWatches() {
        for (const [watchId, watch] of watches) {
            watch.suspended ??= releaseWatch(watch.connection, watchId).catch(() => undefined);
        }
    }

    function resumeWatches() {
        for (const [watchId, watch] of watches) {
            const { suspended, connection, path } = watch;
            if (!suspended) continue;
            void suspended
                .then(() => {
                    if (watches.get(watchId) !== watch || suspended !== watch.suspended) return;
                    delete watch.suspended;
                    return taskFiles.watch(connection, path, watchId);
                })
                .catch(() => undefined);
        }
    }

    signal?.addEventListener(
        "abort",
        () => {
            suspendWatches();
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
        if (transport.windowRpc?.()) return false;
        const bootstrap = transport.bootstrap() as { catalogHostIds?: string[] } | null;
        if (!Array.isArray(bootstrap?.catalogHostIds)) return false;
        const catalog = new Set(bootstrap.catalogHostIds.map(hostId).filter((key) => key !== null));
        for (const key of catalog) {
            if (!hosts.has(key)) hosts.set(key, hostState(true, true));
        }
        for (const [key, state] of hosts) {
            const present = catalog.has(key);
            if (state.catalog !== present) setConnection(key, present, present);
        }
        return true;
    }

    function connectedHost(key: HostId) {
        requireManagedHost(key);
        const state = hosts.get(key);
        if (!state?.connected) throw new Error(`Codex 连接已断开 (${key})`);
        return state;
    }

    function captureHost(key: HostId): HostConnection {
        return { hostId: key, epoch: connectedHost(key).epoch };
    }

    function currentHost(connection: HostConnection) {
        const state = connectedHost(connection.hostId);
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
        const scoped = { ...command, hostId: connection.hostId };
        const readTimeout = {
            "side-chat-links": sideChatIssue.linksTimeout,
            "local-project-memberships": "Codex 本机项目归属读取超时",
            "data-home": null,
            move: null,
        }[command.kind];
        const reply = await (readTimeout
            ? withTimeout(transport.sidebar(scoped), timeout, readTimeout, signal)
            : sidebar(scoped));
        currentHost(connection);
        return readback(reply);
    }

    function setConnection(
        key: HostId,
        connected: boolean,
        catalog?: boolean,
        client?: string,
    ): void {
        const previous = hosts.get(key);
        const present = catalog ?? previous?.catalog ?? false;
        if (
            previous?.connected === connected &&
            previous.catalog === present &&
            (client === undefined || previous.client === client)
        )
            return;
        for (const [watchId, { connection }] of watches)
            if (connection.hostId === key) watches.delete(watchId);
        hosts.set(key, hostState(connected, present, client));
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

    function sendNative(
        host: HostId,
        method: NativeMethod,
        params: object,
        timeoutMs = nativeRequestTimeoutMs,
    ) {
        const id = crypto.randomUUID();
        return requests.request(id, host, timeoutMs, `Codex ${method} 请求超时`, () => {
            const rpc = transport.windowRpc?.();
            if (rpc) {
                const client = hosts.get(host)?.client;
                if (!client) throw new Error("原生连接尚未核对");
                void rpc({ hostId: host, client, method, params, timeoutMs }).then(
                    (result) => receiveReply(host, id, { result }),
                    (error) => requests.reject(id, error),
                );
                return;
            }
            void transport
                .send({
                    type: "mcp-request",
                    hostId: host,
                    request: { id, method, params },
                })
                .catch((error: unknown) => requests.reject(id, new Error(String(error))));
        });
    }

    function request(
        connection: HostConnection,
        method: NativeMethod,
        params: object,
        timeoutMs?: number,
    ): Promise<unknown> {
        try {
            currentHost(connection);
        } catch (error) {
            throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
                name: "NativeRequestUnsent",
            });
        }
        return sendNative(connection.hostId, method, params, timeoutMs).then((value) => {
            currentHost(connection);
            return value;
        });
    }

    function decodePage<T>(
        result: unknown,
        method: PageMethod,
        loadedRow?: (value: unknown) => value is T,
    ): Page<T> {
        const reply = result as Partial<Page<T>> | null;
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
        if (
            method === "thread/turns/list" &&
            !reply.data.length &&
            (reply.nextCursor !== null ||
                ("backwardsCursor" in reply && reply.backwardsCursor != null))
        )
            throw new Error("宿主未返回已知的最新轮次，分页回执无效");
        return { data: reply.data, nextCursor: reply.nextCursor ?? null };
    }

    async function page<T>(
        connection: HostConnection,
        method: PageMethod,
        params: object,
        timeoutMs?: number,
        loadedRow?: (value: unknown) => value is T,
    ): Promise<Page<T>> {
        const reply = await request(connection, method, params, timeoutMs);
        return decodePage(reply, method, loadedRow);
    }

    async function confirmLocalConnection(): Promise<void> {
        try {
            const reply = await sendNative(localHostId, "thread/loaded/list", { limit: 1 }, 2500);
            decodePage(reply, "thread/loaded/list", isThreadId);
        } catch {
            return;
        }
        if (!synchronizeCatalog() && !hosts.has(localHostId)) setConnection(localHostId, true);
    }

    function managedHosts() {
        return [...hosts.keys()].filter((key) => !hostManagementError(key));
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
        async watch(connection: HostConnection, path: string, watchId: string) {
            currentHost(connection);
            const watch = { connection, path };
            if (signal) watches.set(watchId, watch);
            if (transport.recordWatch) {
                const prior = await transport.recordWatch(connection.hostId, watchId, "register");
                await Promise.all(prior.map((id) => releaseWatch(connection, id)));
                if (signal && (watches.get(watchId) !== watch || "suspended" in watch)) return;
            }
            return request(connection, "fs/watch", { path, watchId });
        },
        unwatch(connection: HostConnection, watchId: string) {
            currentHost(connection);
            const watch = watches.get(watchId);
            watches.delete(watchId);
            return watch?.suspended ?? releaseWatch(connection, watchId);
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

    async function refreshWindowHosts(rpc: WindowRpc) {
        signal?.throwIfAborted();
        const generation = ++discovery;
        const before = new Map(hosts);
        const rows = await withTimeout(rpc(), 2500, "Codex 主机目录读取超时", signal);
        signal?.throwIfAborted();
        if (generation !== discovery) return;
        const ready = windowClients(rows);
        for (const key of new Set([...before.keys(), ...ready.keys()])) {
            if (before.get(key) !== hosts.get(key)) continue;
            setConnection(key, ready.has(key), ready.has(key), ready.get(key));
        }
    }

    return {
        suspendWatches,
        async discoverHosts(): Promise<HostId[]> {
            const rpc = transport.windowRpc?.();
            if (rpc) await refreshWindowHosts(rpc);
            else if (!synchronizeCatalog() && !hosts.has(localHostId))
                await confirmLocalConnection();
            resumeWatches();
            return managedHosts();
        },
        knownHosts(): HostId[] {
            synchronizeCatalog();
            return managedHosts();
        },
        connected: (key: HostId) => hosts.get(key)?.connected === true,
        unsupportedHosts() {
            return [...hosts].flatMap(([key, state]) => {
                const reason = hostManagementError(key);
                return reason && (state.catalog || state.connected)
                    ? [{ hostId: key, reason }]
                    : [];
            });
        },
        capture: captureHost,
        windowClient(connection: HostConnection) {
            return currentHost(connection).client;
        },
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
            threadId?: ThreadId,
            timeoutMs?: number,
        ): Promise<Page<Thread>> {
            return page(
                connection,
                "thread/list",
                {
                    cursor,
                    limit,
                    archived,
                    ...(threadId && { includedThreadIds: [threadId] }),
                    sortKey: "updated_at",
                    sortDirection: "desc",
                    sourceKinds: interactiveSources,
                    modelProviders: [],
                    useStateDbOnly: true,
                },
                timeoutMs,
            );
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
        async terminalEvidence(
            connection: HostConnection,
            threadId: ThreadId,
            turn: Turn,
            timeoutMs?: number,
        ) {
            const read = (cursor: string | null) =>
                page<TimelineEntry>(
                    connection,
                    "thread/timeline/list",
                    { threadId, limit: 16, cursor },
                    timeoutMs,
                );
            return matchTerminalBoundary(read, turn);
        },
        turns(
            connection: HostConnection,
            threadId: ThreadId,
            itemsView: "summary" | "notLoaded" | "full",
            cursor: string | null = null,
            timeoutMs?: number,
            limit = 1,
        ): Promise<Page<Turn>> {
            return page(
                connection,
                "thread/turns/list",
                {
                    threadId,
                    limit,
                    sortDirection: "desc",
                    itemsView,
                    cursor,
                },
                timeoutMs,
            );
        },
        async nativeArchive(
            connection: HostConnection,
            operation: ArchiveOperation,
        ): Promise<ArchiveReply> {
            const { client } = currentHost(connection);
            if (
                !transport.nativeArchive ||
                operation.hostId !== connection.hostId ||
                isRemoteControl(connection.hostId)
            )
                return {
                    status: "rejected",
                    message: "此连接无法复用原生操作，请打开目标会话的官方菜单",
                };
            const send = transport.nativeArchive;
            const id = crypto.randomUUID();
            const result =
                operation.action === "prepare"
                    ? await whileActive(signal, () => send(operation, client))
                    : await requests.request(
                          id,
                          connection.hostId,
                          nativeRequestTimeoutMs,
                          "原生操作结果待核对",
                          () => {
                              void send(operation, client).then(
                                  (value) => receiveReply(connection.hostId, id, { result: value }),
                                  (error) => requests.reject(id, error),
                              );
                          },
                      );
            currentHost(connection);
            return result as ArchiveReply;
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
            if (reply?.thread?.id !== threadId) throw threadIdentityError("Codex 回执会话不一致");
            return reply.thread;
        },
        request,
        async context(): Promise<SidebarContext> {
            return (await sidebar({ kind: "context" })) as SidebarContext;
        },
        async cloud<Command extends CloudRequest>(
            command: Command,
            identity: DesktopAccount,
        ): Promise<CloudReplies[Command["action"]]> {
            return (await sidebar({
                ...command,
                kind: "cloud",
                ...identity,
            })) as CloudReplies[Command["action"]];
        },
        sideChatLinks,
        async localProjectMemberships(
            connection: HostConnection,
            { accountId, userId }: DesktopAccount,
            threadIds: ThreadId[],
        ) {
            if (connection.hostId !== localHostId || !threadIds.length) return;
            return hostSidebar(
                connection,
                { kind: "local-project-memberships", accountId, userId, threadIds },
                (reply) => localMembershipReply(reply, threadIds),
            );
        },
        dataHome(connection: HostConnection, identity: DesktopAccount): Promise<string> {
            return hostSidebar(connection, { kind: "data-home", ...identity }, (home) => {
                const path = dataHomePath(home);
                if (!path) throw new Error("目标主机的 Codex 数据目录无效");
                return path;
            });
        },
        taskCommand,
        taskFiles,
        async navigate(command: DesktopNavigation): Promise<unknown> {
            if ("hostId" in command) {
                const target = hostId(command.hostId);
                if (target) requireManagedHost(target);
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
