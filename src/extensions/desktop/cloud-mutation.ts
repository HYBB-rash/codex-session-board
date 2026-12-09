import { errorText } from "../../error-text.js";
import { object } from "../../object.js";
import { type CloudConversation, isCloudProjectId, sameCloudTime } from "../cloud-directory.js";
import { isThreadId, type ThreadId } from "./identity.js";

export type CloudChange =
    | { kind: "rename"; title: string; previousTitle: string }
    | { kind: "archive"; archived: boolean; updatedAt: number }
    | { kind: "project"; projectId: string | null; previousProjectId: string | null };

export const cloudWriteRetryDelayMs = 15000;

export interface CloudWrite {
    action: "change";
    id: ThreadId;
    boardRoute: string;
    generation: string;
    change: CloudChange;
    retryPending?: true;
}

export type CloudWriteResult =
    | { status: "confirmed"; row: CloudConversation; revision?: number }
    | { status: "rejected"; message: string; row?: CloudConversation }
    | { status: "pending" };

export function parseCloudWrite(id: ThreadId, input: Record<string, unknown>): CloudWrite {
    const { boardRoute, generation, change: rawChange, retryPending } = input;
    const change = object(rawChange);
    if (!isThreadId(boardRoute) || !isThreadId(generation) || !change)
        throw new Error("Invalid App cloud write owner");
    const owner = {
        action: "change" as const,
        id,
        boardRoute,
        generation,
        ...(retryPending === true && { retryPending: true as const }),
    };
    const { kind, title, previousTitle, archived, updatedAt, projectId, previousProjectId } =
        change;
    if (kind === "rename" && typeof title === "string" && typeof previousTitle === "string") {
        const trimmed = title.trim();
        if (trimmed && trimmed.length <= 200 && previousTitle.length <= 2000)
            return {
                ...owner,
                change: { kind, title: trimmed, previousTitle },
            };
    }
    if (
        kind === "archive" &&
        typeof archived === "boolean" &&
        typeof updatedAt === "number" &&
        Number.isFinite(updatedAt) &&
        updatedAt >= 0
    )
        return {
            ...owner,
            change: { kind, archived, updatedAt },
        };
    if (
        kind === "project" &&
        (projectId === null || isCloudProjectId(projectId)) &&
        (previousProjectId === null || isCloudProjectId(previousProjectId))
    )
        return { ...owner, change: { kind, projectId, previousProjectId } };
    throw new Error("Invalid App cloud conversation change");
}

export function writableCloudOrigin(origin: string | null): boolean {
    return origin === null || origin === "tpp";
}

export function matchesCloudChange(change: CloudChange, row: CloudConversation): boolean {
    if (change.kind === "rename") return row.title === change.title;
    if (change.kind === "project") return row.projectId === change.projectId;
    return row.archived === change.archived;
}

export function sameCloudWriteTarget(requested: CloudChange, pending?: CloudChange): boolean {
    if (requested.kind === "rename")
        return pending?.kind === "rename" && pending.title === requested.title;
    if (requested.kind === "project")
        return pending?.kind === "project" && pending.projectId === requested.projectId;
    return pending?.kind === "archive" && pending.archived === requested.archived;
}

export function concurrentCloudWrite(
    requested: CloudChange,
    pending?: CloudChange,
): CloudWriteResult {
    return sameCloudWriteTarget(requested, pending)
        ? { status: "pending" }
        : { status: "rejected", message: "此会话正在处理另一项操作，请稍后重试" };
}

interface MutationPorts {
    read(): Promise<CloudConversation>;
    send(change: CloudChange, before: CloudConversation): Promise<unknown>;
    current(): void;
    pause(ms: number): Promise<void>;
    dispatched?(): boolean;
}

function rejection(change: CloudChange, row: CloudConversation): string | undefined {
    if (!writableCloudOrigin(row.origin)) return "此云端会话的来源尚未支持写入";
    if (change.kind === "rename" && row.title !== change.previousTitle)
        return "会话标题已更新，请核对当前标题后重新提交";
    if (change.kind === "project" && row.projectId !== change.previousProjectId)
        return "会话的项目归属已更新，请核对后重新提交";
    if (change.kind === "project" && row.archived) return "请先恢复会话，再调整项目";
    if (change.kind === "archive" && change.archived && row.running)
        return "会话正在执行，请等本轮结束后归档";
    if (
        change.kind === "archive" &&
        change.archived &&
        (row.updatedAt ?? 0) > change.updatedAt &&
        !sameCloudTime(row.updatedAt, change.updatedAt)
    )
        return "会话在提交前有更新，请核对后再归档";
    return undefined;
}

function rejectedByApp(error: unknown) {
    const status = object<"status">(error)?.status;
    return typeof status === "number" && [400, 401, 403, 404, 409, 422, 429].includes(status);
}

export async function confirmCloudMutation(
    change: CloudChange,
    ports: MutationPorts,
): Promise<CloudWriteResult> {
    const before = await ports.read();
    ports.current();
    if (matchesCloudChange(change, before)) return { status: "confirmed", row: before };
    const message = rejection(change, before);
    if (message) return { status: "rejected", row: before, message };
    try {
        await ports.send(change, before);
    } catch (error) {
        if (ports.dispatched?.() === false)
            return { status: "rejected", message: errorText(error) };
        ports.current();
        if (rejectedByApp(error))
            return { status: "rejected", message: `App 拒绝了此操作：${errorText(error)}` };
    }
    return readCloudMutation(change, ports);
}

async function readCloudMutation(
    change: CloudChange,
    ports: MutationPorts,
): Promise<CloudWriteResult> {
    for (const delay of [0, 650, 1300]) {
        if (delay > 0) await ports.pause(delay);
        ports.current();
        try {
            const row = await ports.read();
            ports.current();
            if (matchesCloudChange(change, row)) return { status: "confirmed", row };
        } catch (error) {
            ports.current();
            if (object<"status">(error)?.status === 429) break;
        }
    }
    return { status: "pending" };
}
