import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { IpcMainEvent } from "electron";
import type { NativeProjectRegistryRequest, ProjectChange } from "../project-management-types.js";
import { type TodoComposerBinding, type TodoSettings, todoIdPattern } from "../todo/types.js";
import { hostId as parseHostId } from "./connection.js";
import { type DesktopCommand, type DesktopRequest, desktopWorldSource } from "./world.js";

function parseNewTarget(projectId: unknown, roots: unknown) {
    if (projectId !== null && typeof projectId !== "string") return;
    if (!Array.isArray(roots) || !roots.every((root): root is string => typeof root === "string"))
        return;
    return { projectId, roots };
}

function validThreadId(value: unknown): value is string {
    return typeof value === "string" && /^[\da-f-]{36}$/i.test(value);
}

function parseDraftCommand(draftId: unknown, account: { accountId: string; userId: string }) {
    if (typeof draftId !== "string" || !/^client-new-thread:[\da-f-]{36}$/i.test(draftId))
        throw new Error("Invalid board draft ID");
    return { kind: "draft" as const, ...account, draftId };
}

function parseLocalProjectRoot(cwd: unknown, roots: unknown): DesktopRequest {
    if (
        typeof cwd !== "string" ||
        !isAbsolute(cwd) ||
        !Array.isArray(roots) ||
        !roots.every((root): root is string => typeof root === "string" && isAbsolute(root))
    )
        throw new Error("Invalid local project directory");
    return { kind: "local-project-root", cwd, roots };
}

async function resolvedDirectory(path: string) {
    try {
        return await realpath(path);
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") return undefined;
        throw error;
    }
}

export async function matchesLocalProjectRoot(cwd: string, roots: readonly string[]) {
    const directory = await resolvedDirectory(cwd);
    if (directory === undefined) return false;
    return (await Promise.all(roots.map(resolvedDirectory))).includes(directory);
}

type TodoDesktopFields = {
    kind?: unknown;
    projectId?: unknown;
    roots?: unknown;
    cwd?: unknown;
    binding?: TodoComposerBinding;
    worktreesRoot?: unknown;
    options?: TodoSettings["worktree"];
};

function parseTodoCommand(
    command: TodoDesktopFields,
    owner: { accountId: string; userId: string; hostId: string },
): DesktopCommand {
    if (command.kind === "todo-native-open") {
        const target = parseNewTarget(command.projectId, command.roots);
        const binding = command.binding;
        if (
            !target ||
            !binding ||
            !todoIdPattern.test(binding.id) ||
            binding.hostId !== owner.hostId ||
            binding.projectId !== target.projectId
        )
            throw new Error("Invalid TODO composer target");
        return { kind: "todo-native-open", ...owner, ...target, binding };
    }
    const { cwd, worktreesRoot, options } = command;
    if (
        typeof cwd !== "string" ||
        !isAbsolute(cwd) ||
        typeof worktreesRoot !== "string" ||
        !isAbsolute(worktreesRoot) ||
        !options ||
        !["branch", "working-tree"].includes(options.startingState?.type)
    )
        throw new Error("Invalid TODO worktree target");
    return { kind: "todo-worktree", ...owner, cwd, worktreesRoot, options };
}

type DesktopFields = Partial<Omit<Extract<DesktopCommand, { kind: "move" }>, "kind">> &
    TodoDesktopFields & {
        besideBoard?: unknown;
        draftId?: unknown;
        id?: unknown;
        action?: unknown;
        name?: unknown;
        expected?: unknown;
        operationId?: unknown;
    };

function parseProjectChange(name: unknown, roots: unknown): ProjectChange {
    if (
        typeof name !== "string" ||
        !name.trim() ||
        !Array.isArray(roots) ||
        !roots.length ||
        !roots.every(
            (path): path is string =>
                typeof path === "string" && path.length > 0 && !path.includes("\0"),
        ) ||
        new Set(roots).size !== roots.length
    )
        throw new Error("Invalid native project details");
    return { name, roots };
}

function parseNativeProjectRegistry(
    command: DesktopFields,
    hostId: string,
): NativeProjectRegistryRequest {
    const { action, operationId, projectId, expected } = command;
    const owner = { kind: "project-registry" as const, hostId };
    if (action === "list") return { ...owner, action };
    if (action === "create") {
        if (typeof operationId !== "string" || !operationId)
            throw new Error("Invalid native project operation ID");
        return {
            ...owner,
            action,
            operationId,
            ...parseProjectChange(command.name, command.roots),
        };
    }
    if (
        (action !== "update" && action !== "remove") ||
        typeof projectId !== "string" ||
        !projectId ||
        typeof expected !== "object" ||
        expected === null ||
        !("name" in expected) ||
        !("roots" in expected)
    )
        throw new Error("Invalid native project operation");
    const before = { projectId, expected: parseProjectChange(expected.name, expected.roots) };
    if (action === "remove") return { ...owner, action, ...before };
    return { ...owner, action, ...before, ...parseProjectChange(command.name, command.roots) };
}

function parseStandaloneCommand(command: DesktopFields): DesktopRequest | undefined {
    switch (command.kind) {
        case "context":
            return { kind: "context" };
        case "todo-native-status":
            return { kind: "todo-native-status" };
        case "todo-native-close":
            if (typeof command.id !== "string" || !todoIdPattern.test(command.id))
                throw new Error("Invalid TODO ID");
            return { kind: "todo-native-close", id: command.id };
        case "local-project-root":
            return parseLocalProjectRoot(command.cwd, command.roots);
        default:
            return undefined;
    }
}

function parseDesktopCommand(value: unknown): DesktopRequest {
    if (typeof value !== "object" || value === null)
        throw new Error("Invalid board desktop request");
    const command = value as DesktopFields;
    return parseStandaloneCommand(command) ?? parseAuthenticatedCommand(command);
}

function parseAuthenticatedCommand(command: DesktopFields): DesktopRequest {
    const { accountId, userId, hostId, threadId, from, to } = command;
    if (typeof accountId !== "string" || typeof userId !== "string")
        throw new Error("Invalid board account");
    const account = { accountId, userId };
    switch (command.kind) {
        case "settings":
            return { kind: "settings", ...account };
        case "draft":
            return parseDraftCommand(command.draftId, account);
    }
    if (typeof hostId !== "string" || !parseHostId(hostId)) throw new Error("Invalid board host");
    switch (command.kind) {
        case "data-home":
            return { kind: "data-home", ...account, hostId };
        case "project-registry":
            return { ...parseNativeProjectRegistry(command, hostId), ...account };
        case "side-chat-links":
            return { kind: "side-chat-links", ...account, hostId };
        case "new":
            return parseNewCommand(command.projectId, command.roots, { ...account, hostId });
        case "todo-native-open":
        case "todo-worktree":
            return parseTodoCommand(command, { ...account, hostId });
    }
    if (!validThreadId(threadId)) throw new Error("Invalid thread ID");
    if (command.kind === "open")
        return {
            kind: "open",
            ...account,
            hostId,
            threadId,
            besideBoard: command.besideBoard === true,
        };
    if (
        command.kind !== "move" ||
        (from !== null && typeof from !== "string") ||
        typeof to !== "string"
    )
        throw new Error("Invalid board desktop request");
    return { kind: "move", ...account, hostId, threadId, from, to };
}

function parseNewCommand(
    projectId: unknown,
    roots: unknown,
    owner: { accountId: string; userId: string; hostId: string },
): DesktopCommand {
    const target = parseNewTarget(projectId, roots);
    if (!target) throw new Error("Invalid project target");
    return { kind: "new", ...owner, ...target };
}

export function boardDesktopRequest(event: IpcMainEvent, value: unknown): Promise<unknown> {
    const command = parseDesktopCommand(value);
    if (command.kind === "local-project-root")
        return matchesLocalProjectRoot(command.cwd, command.roots);
    return event.sender.executeJavaScript(desktopWorldSource(command));
}
