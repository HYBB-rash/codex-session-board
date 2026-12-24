import { projectIssue } from "../i18n/wire/project.js";
import {
    type DesktopConnection,
    type HostConnection,
    type HostProject,
    type SidebarContext,
    toProjectValue,
} from "./desktop/connection.js";
import { desiredNativeProject } from "./project-management.js";
import type {
    NativeProjectCatalog,
    NativeProjectRegistry,
    NativeProjectRegistryRequest,
    NativeProjectValue,
    ProjectIntent,
    ProjectWriteAction,
} from "./project-management-types.js";

function nativeRequest(
    intent: ProjectIntent,
): Exclude<NativeProjectRegistryRequest, { action: "list" }> {
    const before = intent.nativeBefore;
    const hostId = before?.hostId ?? intent.hostId;
    const desired = desiredNativeProject(intent);
    const base = { kind: "project-registry" as const, hostId };
    if (!before && desired)
        return { ...base, action: "create", operationId: intent.id, ...desired };
    if (!before) throw new Error(projectIssue.registration);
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
    async function nativeCall(command: NativeProjectRegistryRequest) {
        const identity = await context();
        const result = await desktop.nativeProjectRegistry(command, identity);
        await context();
        return result;
    }

    async function readNativeHost(hostId: string): Promise<NativeProjectRegistry> {
        const result = (await nativeCall({
            kind: "project-registry",
            action: "list",
            hostId,
        })) as Partial<NativeProjectRegistry> | null;
        if (
            !Array.isArray(result?.entries) ||
            !result.entries.every((entry) => isNativeProject(entry) && entry.hostId === hostId)
        )
            throw new Error(projectIssue.catalogReceipt);
        return {
            entries: result.entries,
            canCreate: result.canCreate === true,
            canEdit: result.canEdit === true,
            canRemove: result.canRemove === true,
        };
    }

    const native = {
        async catalog(): Promise<NativeProjectCatalog> {
            const rows = await Promise.all(
                nativeHosts().map(async (id) => [id, await readNativeHost(id)] as const),
            );
            return {
                entries: rows.flatMap(([, { entries }]) => entries),
                capabilities: new Map(
                    rows.map(([id, { entries: _entries, ...capabilities }]) => [id, capabilities]),
                ),
            };
        },
        async write(intent: ProjectIntent): Promise<NativeProjectValue | null> {
            const command = nativeRequest(intent);
            const { canCreate, canEdit, canRemove } = await readNativeHost(command.hostId);
            const allowed = { create: canCreate, update: canEdit, remove: canRemove };
            if (!allowed[command.action]) throw new Error(projectIssue.unsupported);
            const result = await nativeCall(command);
            if (result !== null && !isNativeProject(result))
                throw new Error(projectIssue.actionReceipt);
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
            const { action, targetBefore: before, after: desired } = intent;
            if (action === "create" && desired)
                return desktop.projectRegistry.create(connection, desired, intent.id);
            if (!before) throw new Error(projectIssue.identity);
            if (desired && (action === "rename" || action === "changeDirectory")) {
                const change =
                    action === "rename" ? { name: desired.name } : { roots: desired.roots };
                return desktop.projectRegistry.update(connection, before.id, change);
            }
            if (action !== "remove") throw new Error(projectIssue.write);
            await desktop.projectRegistry.remove(connection, before.id);
            return null;
        },
    };
    return { native, target };
}
