import {
    needsPriorityMigration,
    priorityGuardFile,
    readPriorityBlocks,
} from "../../migration/retirement-guard.js";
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
import {
    cacheHostTarget,
    createHostStore,
    type HostStoreTarget,
    journalFileName,
    journalVersions,
} from "./task-store.js";

type Key = `session.${string}`;
type StoredPriority = { version: number; value: Priority; operation: string };
type HostPriorities = {
    target: HostStoreTarget;
    blocked: Set<string>;
    values: Map<Key, StoredPriority>;
};
const unavailable = "会话优先级暂不可修改，请刷新看板";
const conflict = "优先级已在另一端更新，请刷新后重试";
const keyOf = (id: string): Key => `session.${id}`;
const editScope = ({ id, connection }: HostStoreTarget, visit: string) =>
    JSON.stringify([id, connection.epoch, visit]);

function decode(row: Partial<StoredPriority> | null, version: number): StoredPriority {
    if (row?.version !== version || !isPriority(row.value) || !isUuid(row.operation))
        throw new Error("目标主机的优先级记录无效");
    return { version, value: row.value, operation: row.operation };
}

function accepts(edit: Partial<PriorityEdit> | undefined): edit is PriorityEdit {
    return Boolean(
        edit &&
            edit.kind === "session" &&
            isPriority(edit.value) &&
            Number.isSafeInteger(edit.version) &&
            (edit.version ?? -1) >= 0 &&
            (edit.version ?? Infinity) < Number.MAX_SAFE_INTEGER &&
            typeof edit.editScope === "string" &&
            [edit.id, edit.operation].every(isUuid),
    );
}

export function createPriorities(
    desktop: DesktopConnection,
    proof: (stage: string, detail: Record<string, unknown>) => void,
) {
    const journal = createHostStore(desktop, "enhancer-priorities-v2", decode);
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

    async function blocks(target: HostStoreTarget, names: string[]) {
        if ((await journal.read(target, "identity")) !== target.id) throw new Error(unavailable);
        if (names.includes(priorityGuardFile)) {
            const guard = JSON.parse(await journal.read(target, priorityGuardFile));
            return readPriorityBlocks(guard, target.scope, target.id);
        }
        if (needsPriorityMigration(names)) throw new Error("优先级旧库尚未核对");
        return new Set<string>();
    }

    async function load(target: HostStoreTarget) {
        const names = await journal.fileNames(target);
        const blocked = await blocks(target, names);
        const previous = hosts.get(target.connection.hostId);
        const cached = previous?.target === target ? previous.values : undefined;
        const entries = [...journalVersions(names, "session.")].map(
            ([id, { sequence }]) => [keyOf(id), sequence] as const,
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
        return { target, values, blocked };
    }

    function refresh(account: string, owner: SidebarContext, routes: HostId[]) {
        const expected = scope;
        return enqueue(async () => {
            if (expected?.account !== account || scope !== expected) return;
            const confirmed = new Set<HostId>();
            await Promise.all(
                routes.map(async (host) => {
                    try {
                        const target = await targetFor(desktop.capture(host), account, owner);
                        const observed = await load(target);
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

    function fields(host: HostId, id: string, editable: boolean): PriorityFields | undefined {
        const observed = hosts.get(host);
        if (
            !observed ||
            !online.has(host) ||
            !isCurrentConnection(desktop, observed.target.connection)
        )
            return;
        const key = keyOf(id);
        const row = observed.values.get(key);
        const visit = scope?.visit;
        return {
            ...(row?.value && { priority: row.value }),
            ...(editable &&
                visit &&
                !observed.blocked.has(id) && {
                    priorityRevision: {
                        editScope: editScope(observed.target, visit),
                        recordKey: key,
                        version: row?.version ?? 0,
                    },
                }),
        };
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
        const latest = journalVersions(names, "session.").get(edit.id)?.sequence ?? 0;
        if (!alreadyPublished && latest !== version) throw new Error(conflict);
        const record = alreadyPublished ? undefined : { version: next, operation, value };
        await verify();
        if ((await blocks(target, await journal.fileNames(target))).has(edit.id))
            throw new Error(unavailable);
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
            const key = keyOf(edit.id);
            const target = await targetFor(connection, account, owner);
            const observed = hosts.get(connection.hostId);
            if (
                observed?.target !== target ||
                !online.has(connection.hostId) ||
                observed.blocked.has(edit.id) ||
                editScope(target, expected.visit) !== edit.editScope ||
                key !== edit.recordKey
            )
                throw new Error(unavailable);
            await save(target, key, edit, () => verify("before-save"), beforeCommit);
            await verify("after-save");
            return { ok: true };
        });
    }

    return { activate, refresh, fields, edit };
}
