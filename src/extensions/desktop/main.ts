import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { desktopRequestIssue } from "../../i18n/wire/desktopRequest.js";
import { object } from "../../object.js";
import { type CloudConversation, isCloudProjectId } from "../cloud-directory.js";
import { type CloudCommand, parseCloudRequest } from "./cloud.js";
import {
    type DesktopAccount,
    isThreadId,
    isUuid,
    localHostId,
    hostId as parseHostId,
} from "./identity.js";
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
        throw new Error(desktopRequestIssue.local);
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

async function gitLink(file: string, prefix = "") {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 8192) return;
    const line = (await readFile(file, "utf8")).trimEnd();
    if (!line.startsWith(prefix) || line.includes("\n")) return;
    const path = line.slice(prefix.length);
    return path && realpath(resolve(dirname(file), path));
}

async function linkedWorktree(directory: string, roots: readonly (string | undefined)[]) {
    try {
        const file = join(directory, ".git");
        const admin = await gitLink(file, "gitdir: ");
        if (!admin) return false;
        const common = dirname(dirname(admin));
        if (!roots.some((root) => root && join(root, ".git") === common)) return false;
        if (dirname(admin) !== join(common, "worktrees")) return false;
        const [backlink, registered] = await Promise.all([
            gitLink(join(admin, "gitdir")),
            gitLink(join(admin, "commondir")),
        ]);
        return backlink === file && registered === common;
    } catch {
        return false;
    }
}

export async function matchesLocalProjectRoot(cwd: string, roots: readonly string[]) {
    const directory = await resolvedDirectory(cwd);
    if (directory === undefined) return false;
    const paths = await Promise.all(roots.map(resolvedDirectory));
    return paths.includes(directory) || linkedWorktree(directory, paths);
}

type DesktopFields = Record<string, unknown>;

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
    if (!isUuid(boardRoute)) throw new Error(desktopRequestIssue.route);
    return { boardRoute };
}

function parseProjectChange(name: unknown, roots: unknown) {
    if (
        typeof name !== "string" ||
        !name.trim() ||
        !rootsMatch(roots, (path) => path.length > 0 && !path.includes("\0")) ||
        !roots.length ||
        new Set(roots).size !== roots.length
    )
        throw new Error(desktopRequestIssue.project);
    return { name, roots };
}

function projectAction(command: DesktopFields) {
    const { action, operationId, projectId, expected, name, roots } = command;
    if (action === "list") return { action: "list" as const };
    if (action === "create") {
        if (typeof operationId !== "string" || !operationId)
            throw new Error(desktopRequestIssue.operationId);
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
        throw new Error(desktopRequestIssue.operation);
    const before = { projectId, expected: parseProjectChange(expected.name, expected.roots) };
    if (action === "remove") return { action: "remove" as const, ...before };
    return { action: "update" as const, ...before, ...parseProjectChange(name, roots) };
}

export type NativeProjectRegistryRequest = {
    kind: "project-registry";
    hostId: string;
} & ReturnType<typeof projectAction>;

export function parseDesktopCommand(value: unknown) {
    if (typeof value !== "object" || value === null) throw new Error(desktopRequestIssue.request);
    const command = value as DesktopFields;
    const { kind, id, target, cwd, roots, retireOnNavigation } = command;
    switch (kind) {
        case "context":
            return { kind: "context" as const };
        case "local-project-root":
            return parseLocalProjectRoot(cwd, roots);
        case "watch-conversation":
            return parseConversationWatch(id, target);
        case "watch-main-conversation":
            if (!isUuid(id)) throw new Error(desktopRequestIssue.watchMain);
            return { kind: "watch-main-conversation" as const, id };
        case "watch-workspace":
            if (!isUuid(id)) throw new Error(desktopRequestIssue.workspace);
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
        throw new Error(desktopRequestIssue.watch);
    const { accountId, userId, hostId, threadId, cloud, projectId } = value as DesktopFields;
    const error = desktopRequestIssue.target;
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
    const account = parseAccount(accountId, userId, desktopRequestIssue.account);
    switch (kind) {
        case "cloud":
            return { kind, ...account, ...parseCloudRequest(command) } satisfies CloudCommand;
        case "settings":
            return { kind: "settings" as const, ...account };
        case "draft": {
            const { draftId } = command;
            if (typeof draftId !== "string" || !/^client-new-thread:[\da-f-]{36}$/i.test(draftId))
                throw new Error(desktopRequestIssue.draft);
            return { kind: "draft" as const, ...account, draftId };
        }
    }
    if (!validHostId(hostId)) throw new Error(desktopRequestIssue.host);
    const owner = { ...account, hostId };
    switch (kind) {
        case "local-project-memberships": {
            const { threadIds } = command;
            if (hostId !== localHostId || !Array.isArray(threadIds) || !threadIds.every(isThreadId))
                throw new Error(desktopRequestIssue.memberships);
            return { kind: "local-project-memberships" as const, ...owner, threadIds };
        }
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
                ...parseNewTarget(projectId, roots, desktopRequestIssue.destination),
                ...parseBoardRoute(command),
            };
    }
    if (!validThreadId(threadId)) throw new Error(desktopRequestIssue.thread);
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
        throw new Error(desktopRequestIssue.request);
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
    {
        kind:
            | "context"
            | "cloud"
            | "move"
            | "project-registry"
            | "data-home"
            | "side-chat-links"
            | "local-project-memberships";
    }
>;

type CloudWriteCommand = Extract<CloudCommand, { action: "change" }>;
type CloudReadCommand = Exclude<CloudCommand, CloudWriteCommand>;
type CloudDispatch = {
    saved?(command: CloudCommand): CloudConversation | undefined;
    change(
        command: CloudWriteCommand,
        send: (change: CloudWriteCommand["change"], receipt: string) => Promise<unknown>,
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
        if (!cloud) throw new Error(desktopRequestIssue.cloud);
        return cloud.change(command, (change, receipt) => {
            const bound = change.kind === "archive" ? { archiveReceipt: receipt } : {};
            return execute(
                desktopWorldSource(
                    command.sidebarArchive !== undefined
                        ? { ...command, ...bound }
                        : { ...command, change, ...bound, ...(saved && { saved }) },
                ),
            );
        });
    }
    if (command.kind === "cloud" && cloud) return cloud.read(command, send);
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
