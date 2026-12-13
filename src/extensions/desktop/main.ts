import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { ComposerDraft } from "../../composer/contract.js";
import { object } from "../../object.js";
import {
    type CloudConversation,
    type CloudDirectoryCheckpoint,
    isCloudProjectId,
} from "../cloud-directory.js";
import type { TodoComposerBinding, TodoSettings } from "../todo/types.js";
import { type CloudCommand, parseCloudRequest } from "./cloud.js";
import { type DesktopAccount, isUuid, hostId as parseHostId, uuidPattern } from "./identity.js";
import { desktopWorldSource } from "./world-source.js";

function rootsMatch(roots: unknown, matches?: (path: string) => boolean): roots is string[] {
    return (
        Array.isArray(roots) &&
        roots.every((root) => typeof root === "string" && (matches?.(root) ?? true))
    );
}

function parseNewTarget(projectId: unknown, roots: unknown, error: string) {
    if ((projectId !== null && typeof projectId !== "string") || !rootsMatch(roots))
        throw new Error(error);
    return { projectId, roots };
}

function validThreadId(value: unknown): value is string {
    return typeof value === "string" && /^[\da-f-]{36}$/i.test(value);
}

function validHostId(value: unknown): value is string {
    return typeof value === "string" && parseHostId(value) !== null;
}

function parseAccount(accountId: unknown, userId: unknown, error: string): DesktopAccount {
    if (typeof accountId !== "string" || typeof userId !== "string") throw new Error(error);
    return { accountId, userId };
}

function absolutePath(value: unknown): value is string {
    return typeof value === "string" && isAbsolute(value);
}

function parseLocalProjectRoot(cwd: unknown, roots: unknown) {
    if (!absolutePath(cwd) || !rootsMatch(roots, isAbsolute))
        throw new Error("Invalid local project directory");
    return { kind: "local-project-root" as const, cwd, roots };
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

type DesktopFields = Record<string, unknown> & {
    binding?: TodoComposerBinding;
    options?: NonNullable<TodoSettings["worktree"]>;
    expected?: ComposerDraft;
    draft?: ComposerDraft;
};

interface ConversationWatch {
    kind: "watch-conversation";
    id: string;
    target: DesktopAccount & { threadId: string } & (
            | { hostId: string }
            | { cloud: true; projectId: string | null }
        );
}

function parseBoardRoute({ boardRoute }: DesktopFields): { boardRoute?: string } {
    if (boardRoute === undefined) return {};
    if (!isUuid(boardRoute)) throw new Error("Invalid board navigation owner");
    return { boardRoute };
}

function parseTodoCommand(command: DesktopFields, owner: DesktopAccount & { hostId: string }) {
    const { kind } = command;
    if (kind === "todo-native-open") {
        const { projectId, roots, binding } = command;
        const target = parseNewTarget(projectId, roots, "Invalid TODO composer target");
        if (
            !binding ||
            !uuidPattern.test(binding.id) ||
            binding.hostId !== owner.hostId ||
            binding.projectId !== target.projectId
        )
            throw new Error("Invalid TODO composer target");
        return {
            kind: "todo-native-open" as const,
            ...owner,
            ...target,
            binding,
            ...parseBoardRoute(command),
        };
    }
    const { cwd, worktreesRoot, options } = command;
    if (
        !absolutePath(cwd) ||
        !absolutePath(worktreesRoot) ||
        !options ||
        !["branch", "working-tree"].includes(options.startingState?.type)
    )
        throw new Error("Invalid TODO worktree target");
    return { kind: "todo-worktree" as const, ...owner, cwd, worktreesRoot, options };
}

function parseProjectChange(name: unknown, roots: unknown) {
    if (
        typeof name !== "string" ||
        !name.trim() ||
        !rootsMatch(roots, (path) => path.length > 0 && !path.includes("\0")) ||
        !roots.length ||
        new Set(roots).size !== roots.length
    )
        throw new Error("Invalid native project details");
    return { name, roots };
}

function projectAction(command: DesktopFields) {
    const { action, operationId, projectId, expected, name, roots } = command;
    if (action === "list") return { action: "list" as const };
    if (action === "create") {
        if (typeof operationId !== "string" || !operationId)
            throw new Error("Invalid native project operation ID");
        return { action: "create" as const, operationId, ...parseProjectChange(name, roots) };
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
    if (action === "remove") return { action: "remove" as const, ...before };
    return { action: "update" as const, ...before, ...parseProjectChange(name, roots) };
}

export type NativeProjectRegistryRequest = {
    kind: "project-registry";
    hostId: string;
} & ReturnType<typeof projectAction>;

function composerId(id: unknown) {
    if (!isUuid(id)) throw new Error("Invalid Composer session ID");
    return id;
}

export function parseDesktopCommand(value: unknown) {
    if (typeof value !== "object" || value === null)
        throw new Error("Invalid board desktop request");
    const command = value as DesktopFields;
    const { kind, id, target, cwd, roots, retireOnNavigation } = command;
    switch (kind) {
        case "context":
            return { kind: "context" as const };
        case "todo-native-status":
            return { kind: "todo-native-status" as const };
        case "todo-native-close":
            return { kind: "todo-native-close" as const, id: composerId(id) };
        case "composer-status":
            return { kind: "composer-status" as const, id: composerId(id) };
        case "composer-read":
            return { kind: "composer-read" as const, id: composerId(id) };
        case "composer-restore": {
            const { draft, expected } = command;
            if (
                !isUuid(id) ||
                !draft ||
                !expected ||
                draft.document?.type !== "doc" ||
                !Array.isArray(draft.attachments) ||
                !draft.settings?.permission
            )
                throw new Error("Invalid Composer restore request");
            return { kind: "composer-restore" as const, id, draft, expected };
        }
        case "local-project-root":
            return parseLocalProjectRoot(cwd, roots);
        case "watch-conversation":
            return parseConversationWatch(id, target);
        case "watch-main-conversation":
            if (!isUuid(id)) throw new Error("Invalid main conversation watch");
            return { kind: "watch-main-conversation" as const, id };
        case "watch-workspace":
            if (!isUuid(id)) throw new Error("Invalid workspace watch");
            return {
                kind: "watch-workspace" as const,
                id,
                retireOnNavigation: retireOnNavigation !== false,
            };
        default:
            return parseAuthenticatedCommand(command);
    }
}

function parseConversationWatch(id: unknown, value: unknown): ConversationWatch {
    if (!validThreadId(id) || typeof value !== "object" || value === null)
        throw new Error("Invalid conversation watch");
    const { accountId, userId, hostId, threadId, cloud, projectId } = value as DesktopFields;
    const error = "Invalid conversation watch target";
    const account = parseAccount(accountId, userId, error);
    if (!validThreadId(threadId)) throw new Error(error);
    if (cloud === true) {
        if (!isUuid(threadId) || (projectId !== null && !isCloudProjectId(projectId)))
            throw new Error(error);
        return {
            kind: "watch-conversation" as const,
            id,
            target: { ...account, cloud, projectId, threadId },
        };
    }
    if (!validHostId(hostId)) throw new Error(error);
    return { kind: "watch-conversation" as const, id, target: { ...account, hostId, threadId } };
}

function parseAuthenticatedCommand(command: DesktopFields) {
    const { kind, accountId, userId, hostId, threadId, from, to, projectId, roots, besideBoard } =
        command;
    const account = parseAccount(accountId, userId, "Invalid board account");
    switch (kind) {
        case "cloud":
            return { kind, ...account, ...parseCloudRequest(command) } satisfies CloudCommand;
        case "settings":
            return { kind: "settings" as const, ...account };
        case "draft": {
            const { draftId } = command;
            if (typeof draftId !== "string" || !/^client-new-thread:[\da-f-]{36}$/i.test(draftId))
                throw new Error("Invalid board draft ID");
            return { kind: "draft" as const, ...account, draftId };
        }
    }
    if (!validHostId(hostId)) throw new Error("Invalid board host");
    const owner = { ...account, hostId };
    switch (kind) {
        case "data-home":
            return { kind: "data-home" as const, ...owner };
        case "side-chat-links":
            return { kind: "side-chat-links" as const, ...owner };
        case "project-registry":
            return { kind: kind as typeof kind, hostId, ...projectAction(command), ...account };
        case "new":
            return {
                kind: "new" as const,
                ...owner,
                ...parseNewTarget(projectId, roots, "Invalid project target"),
                ...parseBoardRoute(command),
            };
        case "todo-native-open":
        case "todo-worktree":
            return parseTodoCommand(command, owner);
    }
    if (!validThreadId(threadId)) throw new Error("Invalid thread ID");
    if (kind === "open") {
        return {
            kind: "open" as const,
            ...owner,
            threadId,
            besideBoard: besideBoard === true,
            ...parseBoardRoute(command),
        };
    }
    if (kind !== "move" || (from !== null && typeof from !== "string") || typeof to !== "string")
        throw new Error("Invalid board desktop request");
    return { kind: "move" as const, ...owner, threadId, from, to };
}

type ParsedDesktopRequest = ReturnType<typeof parseDesktopCommand>;
type ParsedOpen = Extract<ParsedDesktopRequest, { kind: "open" }>;
export type DesktopRequest =
    | Exclude<ParsedDesktopRequest, ParsedOpen>
    | (Omit<ParsedOpen, "besideBoard"> & { besideBoard?: boolean });
export type DesktopCommand = Exclude<DesktopRequest, { kind: "local-project-root" }>;
export type DesktopNavigation = Exclude<
    DesktopCommand,
    { kind: "context" | "cloud" | "move" | "project-registry" | "data-home" | "side-chat-links" }
>;

type CloudWriteCommand = Extract<CloudCommand, { action: "change" }>;
type CloudReadCommand = Exclude<CloudCommand, CloudWriteCommand>;
type CloudDispatch = {
    saved?(command: CloudCommand): CloudConversation | undefined;
    checkpoint?: CloudDirectoryCheckpoint | undefined;
    change(
        command: CloudWriteCommand,
        send: (change: CloudWriteCommand["change"]) => Promise<unknown>,
    ): Promise<unknown>;
    read(command: CloudReadCommand, send: () => Promise<unknown>): Promise<unknown>;
};

export function boardDesktopRequest(
    execute: (script: string) => Promise<unknown>,
    value: unknown,
    cloud?: CloudDispatch,
): Promise<unknown> {
    const command = parseDesktopCommand(value);
    if (command.kind === "local-project-root")
        return matchesLocalProjectRoot(command.cwd, command.roots);
    const saved = command.kind === "cloud" ? cloud?.saved?.(command) : undefined;
    const send = () =>
        execute(desktopWorldSource(saved ? ({ ...command, saved } as DesktopCommand) : command));
    if (command.kind === "cloud" && command.action === "change") {
        if (!cloud) throw new Error("此桌面运行时未开放云端写入");
        return cloud.change(command, (change) =>
            execute(desktopWorldSource({ ...command, change, ...(saved && { saved }) })),
        );
    }
    if (command.kind === "cloud" && cloud) {
        const { checkpoint } = cloud;
        return cloud.read(command, () =>
            checkpoint && command.action === "directory"
                ? execute(desktopWorldSource({ ...command, checkpoint }))
                : send(),
        );
    }
    return send();
}

export async function boardDesktopAccount(
    execute: (script: string) => Promise<unknown>,
    unavailable: string,
): Promise<DesktopAccount> {
    const value = await boardDesktopRequest(execute, { kind: "context" });
    const { accountId, userId } = object<"accountId" | "userId">(value) ?? {};
    return parseAccount(accountId, userId, unavailable);
}
