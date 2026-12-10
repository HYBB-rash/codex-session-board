import { serialQueue } from "../../runtime/requests.js";
import {
    type DesktopConnection,
    type HostConnection,
    type HostId,
    isCurrentConnection,
    type SidebarContext,
} from "../desktop/connection.js";
import { isUuid } from "../desktop/identity.js";
import {
    isPriority,
    type Priority,
    type PriorityEdit,
    type PriorityFields,
} from "../priority-types.js";
import { type TodoRecord, todoEditable } from "../todo/types.js";
import {
    cacheHostTarget,
    createHostStore,
    type HostStoreTarget,
    journalFileName,
    journalVersions,
} from "./task-store.js";
import type { TodoStoreTarget } from "./todo-store.js";

type Kind = PriorityEdit["kind"];
type Key = `${Kind}.${string}`;
type StoredPriority = { version: number; value: Priority; operation: string };
type TodoRead = { current: TodoStoreTarget; records: TodoRecord[] };
type HostPriorities = ReturnType<typeof ownership> & {
    target: HostStoreTarget;
    todoStoreId: string;
    values: Map<Key, StoredPriority>;
};
const unavailable = "任务优先级暂不可修改，请刷新看板";
const conflict = "优先级已在另一端更新，请刷新后重试";
const kinds = ["todo", "session"] as const;
const keyOf = (kind: Kind, id: string): Key => `${kind}.${id}`;
const editScope = ({ id, connection }: HostStoreTarget, visit: string) =>
    JSON.stringify([id, connection.epoch, visit]);

function decode(row: Partial<StoredPriority> | null, version: number): StoredPriority {
    if (row?.version !== version || !isPriority(row.value) || !isUuid(row.operation))
        throw new Error("目标主机的优先级记录无效");
    return { version, value: row.value, operation: row.operation };
}

function ownership(records: TodoRecord[]) {
    const todoByThread = new Map<string, string | null>();
    let preparing = false;
    for (const { id, phase } of records) {
        if (phase.kind === "complete" && !phase.deleted) {
            todoByThread.set(phase.threadId, todoByThread.has(phase.threadId) ? null : id);
        } else if (phase.kind === "preparing") preparing = true;
        else if ("threadId" in phase) todoByThread.set(phase.threadId, null);
    }
    return { todoByThread, preparing };
}

function sessionKey(
    { todoByThread, preparing }: ReturnType<typeof ownership>,
    id: string,
): Key | undefined {
    const todo = todoByThread.get(id);
    if (todo === null) return;
    if (todo) return keyOf("todo", todo);
    return preparing ? undefined : keyOf("session", id);
}

function accepts(edit: Partial<PriorityEdit> | undefined): edit is PriorityEdit {
    return Boolean(
        edit &&
            kinds.some((kind) => kind === edit.kind) &&
            isPriority(edit.value) &&
            Number.isSafeInteger(edit.version) &&
            (edit.version ?? -1) >= 0 &&
            (edit.version ?? Infinity) < Number.MAX_SAFE_INTEGER &&
            typeof edit.editScope === "string" &&
            [edit.id, edit.operation].every(isUuid),
    );
}

function editableKey(records: TodoRecord[], { kind, id }: PriorityEdit) {
    if (kind === "session") return sessionKey(ownership(records), id);
    return records.some((record) => record.id === id && todoEditable(record.phase.kind))
        ? keyOf("todo", id)
        : undefined;
}

export function createPriorities(
    desktop: DesktopConnection,
    readTodos: (
        connection: HostConnection,
        account: string,
        owner: SidebarContext,
    ) => Promise<TodoRead>,
    trackedTodos: (host: HostId, storeId: string) => TodoRecord[],
    proof: (stage: string, detail: Record<string, unknown>) => void,
) {
    const journal = createHostStore(desktop, "enhancer-priorities-v1", decode);
    const targetFor = cacheHostTarget(journal.open);
    const hosts = new Map<HostId, HostPriorities>();
    let online = new Set<HostId>();
    const enqueue = serialQueue();
    let scope: { account: string; visit: string } | undefined;

    function activate(account: string, visit: string) {
        if (scope?.visit === visit) return;
        scope = { account, visit };
        hosts.clear();
        online.clear();
    }

    async function load(target: HostStoreTarget, { current, records }: TodoRead) {
        const names = await journal.fileNames(target);
        const previous = hosts.get(target.connection.hostId);
        const cached = previous?.target.id === target.id ? previous.values : undefined;
        const entries = kinds.flatMap((kind) =>
            [...journalVersions(names, `${kind}.`)].map(
                ([id, { sequence }]) => [keyOf(kind, id), sequence] as const,
            ),
        );
        const values = new Map(
            await Promise.all(
                entries.map(async ([key, version]) => {
                    const row = cached?.get(key);
                    return [
                        key,
                        row?.version === version
                            ? row
                            : await journal.revision(target, key, version),
                    ] as const;
                }),
            ),
        );
        desktop.assertCurrent(target.connection);
        const tracked = trackedTodos(current.connection.hostId, current.id);
        return {
            target,
            values,
            todoStoreId: current.id,
            ...ownership(tracked.length ? tracked : records),
        };
    }

    function refresh(account: string, owner: SidebarContext, reads: Map<HostId, TodoRead>) {
        const expected = scope;
        return enqueue(async () => {
            if (expected?.account !== account || scope !== expected) return;
            const confirmed = new Set<HostId>();
            await Promise.all(
                [...reads].map(async ([host, result]) => {
                    try {
                        const target = await targetFor(result.current.connection, account, owner);
                        const observed = await load(target, result);
                        if (scope !== expected) return;
                        hosts.set(host, observed);
                        confirmed.add(host);
                    } catch (error) {
                        proof("board-priority-read-failed", { host, error: String(error) });
                    }
                }),
            );
            if (scope === expected) online = confirmed;
        });
    }

    function fields(
        host: HostId,
        kind: Kind,
        id: string,
        editable: boolean,
    ): PriorityFields | undefined {
        const observed = hosts.get(host);
        if (!observed) return;
        const key = kind === "todo" ? keyOf(kind, id) : sessionKey(observed, id);
        const row = observed.values.get(key ?? keyOf("session", id));
        const visit = scope?.visit;
        if (!key && !row?.value) return;
        return {
            ...(row?.value && { priority: row.value }),
            ...(key &&
                editable &&
                visit &&
                online.has(host) &&
                isCurrentConnection(desktop, observed.target.connection) && {
                    priorityRevision: {
                        editScope: editScope(observed.target, visit),
                        recordKey: key,
                        version: row?.version ?? 0,
                    },
                }),
        };
    }

    function updateOwnership() {
        for (const [host, observed] of hosts)
            if (online.has(host) && isCurrentConnection(desktop, observed.target.connection))
                Object.assign(observed, ownership(trackedTodos(host, observed.todoStoreId)));
    }

    async function save(
        target: HostStoreTarget,
        key: Key,
        edit: PriorityEdit,
        verify: () => Promise<void>,
        beforeCommit: () => void,
    ) {
        const { version, operation, value } = edit;
        const next = version + 1;
        const names = await journal.fileNames(target);
        const name = journalFileName(key, next);
        const alreadyPublished = names.includes(name);
        const kind = key.startsWith("todo.") ? "todo" : "session";
        const latest =
            journalVersions(names, `${kind}.`).get(key.slice(kind.length + 1))?.sequence ?? 0;
        if (!alreadyPublished && latest !== version) throw new Error(conflict);
        const record = alreadyPublished ? undefined : { version: next, operation, value };
        await verify();
        const actual = await journal.revision(target, key, next, record, beforeCommit);
        if (actual.operation !== operation || actual.value !== value) throw new Error(conflict);
    }

    function edit(
        input: object | undefined,
        connection: HostConnection,
        owner: SidebarContext,
        verify: (stage: "before-save" | "after-save") => Promise<void>,
        beforeCommit: () => void,
    ) {
        const expected = scope;
        return enqueue(async () => {
            const edit = input as Partial<PriorityEdit> | undefined;
            if (!accepts(edit)) throw new Error("优先级请求无效");
            const account = edit.accountScope;
            if (
                !expected ||
                scope !== expected ||
                account !== expected.account ||
                edit.hostId !== connection.hostId
            )
                throw new Error(unavailable);
            const { records } = await readTodos(connection, account, owner);
            const key = editableKey(records, edit);
            const target = await targetFor(connection, account, owner);
            if (
                !key ||
                editScope(target, expected.visit) !== edit.editScope ||
                key !== edit.recordKey
            )
                throw new Error(unavailable);
            await save(target, key, edit, () => verify("before-save"), beforeCommit);
            await verify("after-save");
            return { ok: true };
        });
    }

    return { activate, refresh, updateOwnership, fields, edit };
}
