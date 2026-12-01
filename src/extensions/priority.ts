import { serialQueue } from "../runtime/requests.js";
import type {
    DesktopConnection,
    HostConnection,
    HostId,
    SidebarContext,
} from "./desktop/connection.js";
import {
    isPriority,
    type Priority,
    type PriorityEdit,
    type PriorityFields,
} from "./priority-types.js";
import {
    cacheHostTarget,
    createHostStore,
    type HostStoreTarget,
    journalVersions,
} from "./task-store.js";
import type { TodoStoreTarget } from "./todo/store.js";
import { type TodoRecord, todoEditable, todoIdPattern } from "./todo/types.js";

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

function decode(text: string, version: number): StoredPriority {
    const row = JSON.parse(text) as Partial<StoredPriority> | null;
    if (
        row?.version !== version ||
        !isPriority(row.value) ||
        typeof row.operation !== "string" ||
        !todoIdPattern.test(row.operation)
    )
        throw new Error("目标主机的优先级记录无效");
    return { version, value: row.value, operation: row.operation };
}

function ownership(records: TodoRecord[]) {
    const linked = new Map<string, string>();
    const pending = new Set<string>();
    let preparing = false;
    for (const { id, phase } of records) {
        if (phase.kind === "complete" && !phase.deleted) {
            if (linked.has(phase.threadId)) pending.add(phase.threadId);
            linked.set(phase.threadId, id);
        } else if (phase.kind === "preparing") preparing = true;
        else if ("threadId" in phase) pending.add(phase.threadId);
    }
    return { linked, pending, preparing };
}

function sessionKey(
    { linked, pending, preparing }: ReturnType<typeof ownership>,
    id: string,
): Key | undefined {
    if (pending.has(id)) return;
    const todo = linked.get(id);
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
            [edit.id, edit.storeId, edit.operation].every(
                (id) => typeof id === "string" && todoIdPattern.test(id),
            ),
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
    const { open, fileNames, publish } = createHostStore(desktop, "enhancer-priorities-v1");
    const targetFor = cacheHostTarget(open);
    const hosts = new Map<HostId, HostPriorities>();
    const online = new Set<HostId>();
    const enqueue = serialQueue();
    let scope: string | undefined;

    function activate(account: string) {
        if (scope === account) return;
        scope = account;
        hosts.clear();
        online.clear();
    }

    function versions(names: string[], kind: Kind) {
        const prefix = `${kind}.`;
        return journalVersions(
            names
                .filter((name) => name.startsWith(prefix))
                .map((name) => name.slice(prefix.length)),
        );
    }

    async function load(target: HostStoreTarget, { current, records }: TodoRead) {
        const names = await fileNames(target);
        const previous = hosts.get(target.connection.hostId);
        const cached = previous?.target.id === target.id ? previous.values : undefined;
        const entries = kinds.flatMap((kind) =>
            [...versions(names, kind)].map(([id, version]) => [keyOf(kind, id), version] as const),
        );
        const values = new Map(
            await Promise.all(
                entries.map(async ([key, version]) => {
                    const row = cached?.get(key);
                    return [
                        key,
                        row?.version === version ? row : await read(target, key, version),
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

    async function read(target: HostStoreTarget, key: Key, version: number) {
        const path = `${target.directory}/${key}.${version}.json`;
        return decode(await desktop.taskFiles.read(target.connection, path), version);
    }

    function refresh(account: string, owner: SidebarContext, reads: Map<HostId, TodoRead>) {
        return enqueue(async () => {
            if (scope !== account) return;
            const confirmed = new Set<HostId>();
            await Promise.all(
                [...reads].map(async ([host, result]) => {
                    try {
                        const target = await targetFor(result.current.connection, account, owner);
                        const observed = await load(target, result);
                        if (scope !== account) return;
                        hosts.set(host, observed);
                        confirmed.add(host);
                    } catch (error) {
                        proof("board-priority-read-failed", { host, error: String(error) });
                    }
                }),
            );
            if (scope === account) {
                online.clear();
                for (const host of confirmed) online.add(host);
            }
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
        if (!key) {
            const cached = observed.values.get(keyOf("session", id))?.value;
            return cached ? { priority: cached } : undefined;
        }
        const row = observed.values.get(key);
        return {
            ...(row?.value && { priority: row.value }),
            ...(editable &&
                online.has(host) &&
                ready(observed.target.connection) && {
                    priorityRevision: {
                        storeId: observed.target.id,
                        recordKey: key,
                        version: row?.version ?? 0,
                    },
                }),
        };
    }

    function ready(connection: HostConnection) {
        try {
            desktop.assertCurrent(connection);
            return true;
        } catch {
            return false;
        }
    }

    function updateOwnership() {
        for (const [host, observed] of hosts)
            if (online.has(host) && ready(observed.target.connection))
                Object.assign(observed, ownership(trackedTodos(host, observed.todoStoreId)));
    }

    async function save(target: HostStoreTarget, key: Key, edit: PriorityEdit) {
        const { version, operation, value } = edit;
        const next = version + 1;
        const names = await fileNames(target);
        const name = `${key}.${next}.json`;
        const alreadyPublished = names.includes(name);
        const kind = key.startsWith("todo.") ? "todo" : "session";
        const latest = versions(names, kind).get(key.slice(kind.length + 1)) ?? 0;
        if (!alreadyPublished && latest !== version) throw new Error(conflict);
        const record = { version: next, operation, value };
        const actual = alreadyPublished
            ? await read(target, key, next)
            : decode(await publish(target, name, JSON.stringify(record)), next);
        if (actual.operation !== operation || actual.value !== value) throw new Error(conflict);
    }

    function edit(
        input: object | undefined,
        connection: HostConnection,
        owner: SidebarContext,
        verify: () => Promise<void>,
    ) {
        return enqueue(async () => {
            const edit = input as Partial<PriorityEdit> | undefined;
            if (!accepts(edit)) throw new Error("优先级请求无效");
            const account = edit.accountScope;
            if (account !== scope || edit.hostId !== connection.hostId)
                throw new Error(unavailable);
            const { records } = await readTodos(connection, account, owner);
            const key = editableKey(records, edit);
            const target = await targetFor(connection, account, owner);
            if (!key || target.id !== edit.storeId || key !== edit.recordKey)
                throw new Error(unavailable);
            await verify();
            await save(target, key, edit);
            await verify();
            return { ok: true };
        });
    }

    return { activate, refresh, updateOwnership, fields, edit };
}
