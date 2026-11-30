import type {
    DesktopConnection,
    HostConnection,
    HostProject,
    SidebarContext,
} from "./desktop/connection.js";
import { desiredNativeProject } from "./project-management.js";
import type {
    NativeProjectCatalog,
    NativeProjectRegistry,
    NativeProjectRegistryRequest,
    NativeProjectValue,
    ProjectIntent,
    ProjectValue,
    ProjectWriteAction,
} from "./project-management-types.js";

export function toProjectValue(project: HostProject): ProjectValue {
    return { id: project.id, name: project.name, roots: project.roots.map(({ path }) => path) };
}

function nativeRequest(intent: ProjectIntent): NativeProjectRegistryRequest {
    const before = intent.nativeBefore;
    const hostId = before?.hostId ?? intent.hostId;
    const desired = desiredNativeProject(intent);
    const base = { kind: "project-registry" as const, hostId };
    if (!before && desired)
        return { ...base, action: "create", operationId: intent.id, ...desired };
    if (!before) throw new Error("缺少原生项目登记");
    const expected = { name: before.name, roots: before.roots };
    return desired
        ? { ...base, action: "update", projectId: before.id, expected, ...desired }
        : { ...base, action: "remove", projectId: before.id, expected };
}

function isNativeProject(value: unknown): value is NativeProjectValue {
    if (!value || typeof value !== "object") return false;
    const entry = value as Partial<NativeProjectValue>;
    return (
        typeof entry.id === "string" &&
        typeof entry.hostId === "string" &&
        typeof entry.name === "string" &&
        Array.isArray(entry.roots) &&
        entry.roots.every((root) => typeof root === "string")
    );
}

export function createProjectRegistries(
    desktop: DesktopConnection,
    context: () => Promise<SidebarContext>,
    connectionFor: (hostId: string) => HostConnection,
    listTarget: (connection: HostConnection) => Promise<Map<string, HostProject>>,
    nativeHosts: () => string[],
) {
    async function readNativeHost(hostId: string): Promise<NativeProjectRegistry> {
        const identity = await context();
        const result = (await desktop.nativeProjectRegistry(
            {
                kind: "project-registry",
                action: "list",
                hostId,
            },
            identity,
        )) as Partial<NativeProjectRegistry> | null;
        await context();
        if (
            !Array.isArray(result?.entries) ||
            !result.entries.every((entry) => isNativeProject(entry) && entry.hostId === hostId)
        )
            throw new Error("原生项目目录回执无效");
        return {
            entries: result.entries,
            canCreate: result.canCreate === true,
            canEdit: result.canEdit === true,
            canRemove: result.canRemove === true,
        };
    }

    const native = {
        async catalog(): Promise<NativeProjectCatalog> {
            const hosts = nativeHosts();
            const rows = await Promise.all(hosts.map(readNativeHost));
            const capabilities = new Map(
                hosts.map((id, index) => {
                    const {
                        canCreate = false,
                        canEdit = false,
                        canRemove = false,
                    } = rows[index] ?? {};
                    return [id, { canCreate, canEdit, canRemove }] as const;
                }),
            );
            return { entries: rows.flatMap(({ entries }) => entries), capabilities };
        },
        async write(intent: ProjectIntent): Promise<NativeProjectValue | null> {
            const command = nativeRequest(intent);
            const registry = await readNativeHost(command.hostId);
            if (
                (command.action === "create" && !registry.canCreate) ||
                (command.action === "update" && !registry.canEdit) ||
                (command.action === "remove" && !registry.canRemove)
            )
                throw new Error("当前桌面版本未提供此原生项目操作");
            const identity = await context();
            const result = await desktop.nativeProjectRegistry(command, identity);
            await context();
            if (result !== null && !isNativeProject(result))
                throw new Error("原生项目操作回执无效");
            return result;
        },
    };

    const target = {
        async supportsWrite(hostId: string, action: ProjectWriteAction) {
            const connection = connectionFor(hostId);
            const supported = await desktop.projectRegistry.supportsWrite(connection, action);
            await context();
            desktop.assertCurrent(connection);
            return supported;
        },
        async validateDirectory(hostId: string, path: string) {
            const connection = connectionFor(hostId);
            await desktop.projectRegistry.validateDirectory(connection, path);
            await context();
        },
        async list(hostId: string) {
            return [...(await listTarget(connectionFor(hostId))).values()].map(toProjectValue);
        },
        async read(hostId: string, projectId: string) {
            const connection = connectionFor(hostId);
            const result = await desktop.projectRegistry.read(connection, projectId);
            await context();
            return result;
        },
        async write(hostId: string, intent: ProjectIntent) {
            await context();
            const connection = connectionFor(hostId);
            const before = intent.targetBefore;
            const desired = intent.after;
            if (intent.action === "create" && desired)
                return desktop.projectRegistry.create(connection, desired, intent.id);
            if (!before) throw new Error("目标项目身份未确认");
            if (intent.action === "rename" && desired)
                return desktop.projectRegistry.update(connection, before.id, {
                    name: desired.name,
                });
            if (intent.action === "changeDirectory" && desired)
                return desktop.projectRegistry.update(connection, before.id, {
                    roots: desired.roots,
                });
            if (intent.action !== "remove") throw new Error("目标项目写操作无效");
            await desktop.projectRegistry.remove(connection, before.id);
            return null;
        },
    };
    return { native, target };
}
