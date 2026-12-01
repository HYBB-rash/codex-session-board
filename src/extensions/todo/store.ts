import type { DesktopConnection, HostConnection } from "../desktop/connection.js";
import { cacheHostTarget, createHostStore, journalVersions } from "../task-store.js";
import {
    type TodoAttachment,
    type TodoAttachmentInput,
    type TodoRecord,
    todoIdPattern,
} from "./types.js";

const maxAttachmentBytes = 24 * 1024 * 1024;

export type TodoStore = ReturnType<typeof createTodoStore>;
export interface TodoStoreTarget {
    connection: HostConnection;
    directory: string;
    id: string;
    scope: string;
}

function decode(text: string, target: TodoStoreTarget, id: string, sequence: number) {
    const record = JSON.parse(text) as TodoRecord | null;
    if (
        record?.id !== id ||
        record.sequence !== sequence ||
        !Number.isSafeInteger(record.revision) ||
        !todoIdPattern.test(record.operation) ||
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

function attachmentPath(target: TodoStoreTarget, attachment: TodoAttachment) {
    const name = attachment.name.replace(/[^.\p{L}\p{N} _-]/gu, "_").slice(0, 48) || "附件";
    if (!/^[\da-f]{64}$/.test(attachment.digest)) throw new Error("附件摘要无效");
    return `${target.directory}/blob-${attachment.digest}-${name}`;
}

export function createTodoStore(desktop: DesktopConnection) {
    const { open, publish } = createHostStore(desktop, "enhancer-todos-v1");
    const files = desktop.taskFiles;
    const target = cacheHostTarget((connection, scope, owner) =>
        open(connection, scope, owner).then((result) => ({ ...result, scope })),
    );

    async function heads({ connection, directory }: TodoStoreTarget) {
        const entries = await files.list(connection, directory);
        return journalVersions(
            entries.filter(({ isFile }) => isFile).map(({ fileName }) => fileName),
        );
    }

    async function read(current: TodoStoreTarget, id: string, sequence: number) {
        const text = await files.read(
            current.connection,
            `${current.directory}/${id}.${sequence}.json`,
        );
        return decode(text, current, id, sequence);
    }

    async function latest(current: TodoStoreTarget, id: string) {
        if (!todoIdPattern.test(id)) throw new Error("TODO 标识无效");
        const sequence = (await heads(current)).get(id);
        return sequence ? read(current, id, sequence) : undefined;
    }

    async function list(current: TodoStoreTarget) {
        return Promise.all(
            [...(await heads(current))].map(([id, sequence]) => read(current, id, sequence)),
        );
    }

    async function commit(current: TodoStoreTarget, next: TodoRecord) {
        const name = `${next.id}.${next.sequence}.json`;
        const value = await publish(
            current.connection,
            current.directory,
            name,
            JSON.stringify(next),
        );
        return decode(value, current, next.id, next.sequence);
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
        const path = attachmentPath(current, attachment);
        const name = path.slice(current.directory.length + 1);
        const actual = await publish(current.connection, current.directory, name, data, true);
        if ((await checksum(actual)).digest !== attachment.digest)
            throw new Error("附件校验失败，请重新附加");
        return attachment;
    }

    async function readAttachment(current: TodoStoreTarget, attachment: TodoAttachment) {
        const path = attachmentPath(current, attachment);
        const dataBase64 = await files.readBase64(current.connection, path);
        if ((await checksum(dataBase64)).digest !== attachment.digest)
            throw new Error(`附件不可读取：${attachment.name}`);
        return { path, dataBase64 };
    }

    return { target, latest, list, commit, saveAttachment, readAttachment };
}
