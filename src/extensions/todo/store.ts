import type { DesktopConnection } from "../desktop/connection.js";
import { uuidPattern } from "../desktop/identity.js";
import {
    cacheHostTarget,
    createHostStore,
    type HostStoreTarget,
    journalFileName,
    journalVersions,
} from "../task-store.js";
import type { TodoAttachment, TodoAttachmentInput, TodoRecord } from "./types.js";

const maxAttachmentBytes = 24 * 1024 * 1024;

export type TodoStore = ReturnType<typeof createTodoStore>;
export type TodoStoreTarget = HostStoreTarget;

function decode(text: string, target: TodoStoreTarget, id: string, sequence: number) {
    const record = JSON.parse(text) as TodoRecord | null;
    if (
        record?.id !== id ||
        record.sequence !== sequence ||
        !Number.isSafeInteger(record.revision) ||
        !uuidPattern.test(record.operation) ||
        record.target?.storeId !== target.id ||
        !record.phase?.kind ||
        !Array.isArray(record.input?.attachments)
    )
        throw new Error("目标主机的 TODO 记录无效");
    return {
        ...record,
        target: { ...record.target, hostId: target.connection.hostId },
        input: { ...record.input, hostId: target.connection.hostId },
    };
}

async function checksum(dataBase64: string) {
    if (dataBase64.length > Math.ceil(maxAttachmentBytes / 3) * 4)
        throw new Error("附件超过 24 MiB");
    const bytes = Uint8Array.from(atob(dataBase64), (byte) => byte.charCodeAt(0));
    const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return {
        digest: [...sum].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
        byteLength: bytes.byteLength,
    };
}

function attachmentName(attachment: TodoAttachment) {
    const name = attachment.name.replace(/[^.\p{L}\p{N} _-]/gu, "_").slice(0, 48) || "附件";
    if (!/^[\da-f]{64}$/.test(attachment.digest)) throw new Error("附件摘要无效");
    return `blob-${attachment.digest}-${name}`;
}

export function createTodoStore(desktop: DesktopConnection) {
    const journal = createHostStore(desktop, "enhancer-todos-v1");
    const files = desktop.taskFiles;
    const target = cacheHostTarget(journal.open);
    const heads = async (current: TodoStoreTarget) =>
        journalVersions(await journal.fileNames(current));

    async function read(current: TodoStoreTarget, id: string, sequence: number) {
        const value = await journal.read(current, journalFileName(id, sequence));
        return decode(value, current, id, sequence);
    }

    async function latest(current: TodoStoreTarget, id: string) {
        if (!uuidPattern.test(id)) throw new Error("TODO 标识无效");
        const sequence = (await heads(current)).get(id);
        return sequence ? read(current, id, sequence) : undefined;
    }

    async function list(current: TodoStoreTarget) {
        return Promise.all(
            [...(await heads(current))].map(([id, sequence]) => read(current, id, sequence)),
        );
    }

    async function publishNext(current: TodoStoreTarget, draft: TodoRecord) {
        const next = { ...draft, sequence: draft.sequence + 1 };
        const { id, sequence } = next;
        const name = journalFileName(id, sequence);
        const value = await journal.publish(current, name, JSON.stringify(next));
        return decode(value, current, id, sequence);
    }

    async function saveAttachment(current: TodoStoreTarget, input: TodoAttachmentInput) {
        const data =
            input.dataBase64 ??
            (input.path?.startsWith("/") && !input.path.includes("\0")
                ? await files.readBase64(current.connection, input.path)
                : undefined);
        if (data === undefined) throw new Error("附件不可读取，请重新附加");
        const attachment: TodoAttachment = {
            ...(input.id ? { id: input.id } : {}),
            name: input.name,
            kind: input.kind,
            mime: input.mime || "application/octet-stream",
            ...(await checksum(data)),
        };
        const actual = await journal.publish(current, attachmentName(attachment), data, true);
        if ((await checksum(actual)).digest !== attachment.digest)
            throw new Error("附件校验失败，请重新附加");
        return attachment;
    }

    function readAttachments(current: TodoStoreTarget, attachments: readonly TodoAttachment[]) {
        return Promise.all(
            attachments.map(async (attachment) => {
                const name = attachmentName(attachment);
                const dataBase64 = await journal.read(current, name, true);
                if ((await checksum(dataBase64)).digest !== attachment.digest)
                    throw new Error(`附件不可读取：${attachment.name}`);
                return { ...attachment, path: `${current.directory}/${name}`, dataBase64 };
            }),
        );
    }

    return { target, latest, list, publishNext, saveAttachment, readAttachments };
}
