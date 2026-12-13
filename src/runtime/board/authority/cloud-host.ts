import type { CloudActivity } from "../../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectoryCheckpoint,
    type CloudHistoryWindow,
    type CloudProject,
    retainCloudArchiveConfirmation,
} from "../../../extensions/cloud-directory.js";
import type {
    CloudCommand,
    CloudReplies,
    CloudRequest,
} from "../../../extensions/desktop/cloud.js";
import type { HistoryBatch, HistoryCommand } from "../../../extensions/desktop/cloud-history.js";
import type { CloudProjectTargets } from "../../../extensions/desktop/cloud-project-actions.js";
import {
    accountKey,
    cloudThreadId,
    type DesktopAccount,
    type ThreadId,
} from "../../../extensions/desktop/identity.js";
import { boardDesktopAccount, boardDesktopRequest } from "../../../extensions/desktop/main.js";
import { desktopWorldSource } from "../../../extensions/desktop/world-source.js";
import { readSettings } from "../../../extensions/settings.js";
import { isRecord, object } from "../../../object.js";
import { type CloudCatalogRefresh, createCloudCatalogRefresh } from "../cloud-catalog-refresh.js";
import type { CloudConfirmation } from "../cloud-confirmation.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";
import { createHistorySync } from "./cloud-history-sync.js";
import { createCloudRecordEvidence } from "./cloud-record-evidence.js";
import { cloudWriteJournal, type PendingCloudWrite } from "./cloud-write-journal.js";
import { cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

type Execute = (script: string) => Promise<unknown>;

export function createCloudHost(
    directory: string,
    loadSettings: (account: string) => unknown,
    notify: ((revision: number) => void) | undefined,
    observe: (scope: string, rows: CloudConversation[]) => unknown,
) {
    const journal = cloudWriteJournal(directory);
    const catalogue = cloudCatalogueStore(directory);
    const refresh = createCloudCatalogRefresh((scope) => catalogue.snapshot(scope));
    const observations = createCloudRecordEvidence();
    const sync = createHistorySync(directory, catalogue);
    const allowed = (account: string, scope: string) =>
        readSettings(loadSettings(account)).cloudSessionScopes?.includes(scope) === true;
    const confirmations = new Map<number, { scope: string; value: CloudConfirmation }>();
    let revision = 0;

    function confirmed(scope: string, row: CloudConversation) {
        refresh.invalidate(scope);
        if (!notify) return;
        for (const [previous, event] of confirmations)
            if (event.scope === scope && event.value.row.id === row.id)
                confirmations.delete(previous);
        if (confirmations.size >= 64) {
            const oldest = confirmations.keys().next();
            if (!oldest.done) confirmations.delete(oldest.value);
        }
        const value = { revision: ++revision, row };
        confirmations.set(value.revision, { scope, value });
        notify(value.revision);
        return value.revision;
    }

    function pendingWrite(scope: string, id: ThreadId) {
        return journal.pending(scope).find((entry) => entry.id === id);
    }

    function saveConfirmed(
        scope: string,
        write: Pick<PendingCloudWrite, "id" | "change">,
        row: unknown,
    ) {
        try {
            return catalogue.confirm(scope, write.id, row, write.change);
        } catch {
            return undefined;
        }
    }

    function readProjection(scope: string, id: ThreadId, observe?: true) {
        try {
            const write = pendingWrite(scope, id);
            if (write)
                return (row: unknown) => {
                    const confirmedRow = journal.settle(scope, write, () =>
                        saveConfirmed(scope, write, row),
                    );
                    if (confirmedRow) confirmed(scope, confirmedRow);
                };
            const applyObservation = observe && catalogue.observe(scope, id);
            if (applyObservation)
                return (row: unknown) => {
                    if (!pendingWrite(scope, id)) applyObservation(row);
                };
        } catch {}
        return undefined;
    }

    async function checkedOwner(scope: string, execute: Execute) {
        const owner = await boardDesktopAccount(execute, "App 工作区不可用");
        if (cloudWorkspaceScope(accountKey(owner)) !== scope) throw new Error("App 工作区已变更");
        return owner;
    }

    function accountCheck(document?: object, requested?: string) {
        const check = document && observations.checkAccount(document, requested);
        return {
            observeContext(value: unknown) {
                const { accountId, userId } = object<"accountId" | "userId">(value) ?? {};
                if (typeof accountId === "string" && typeof userId === "string")
                    check?.(cloudWorkspaceScope(accountKey({ accountId, userId })));
                else check?.();
            },
            requireAccess(scope: string, owner: DesktopAccount) {
                const account = accountKey(owner);
                const actual = cloudWorkspaceScope(account);
                if (check?.(actual) === false || actual !== scope)
                    throw new Error("App 工作区已变更");
                requireEnabled(account, scope);
                if (document) observations.visit(scope, document);
            },
            failed(error: unknown): never {
                check?.();
                throw error;
            },
        };
    }

    function requireEnabled(account: string, scope: string) {
        if (!allowed(account, scope)) throw new Error("此工作区的云端看板已停用");
    }

    function projectDirectory(scope: string, result: CloudCatalogRefresh) {
        const { resume: _resume, ...catalog } = result.catalog;
        if (catalog.complete && !catalog.conflicts.length) {
            try {
                catalogue.saveSnapshot(scope, {
                    checkedAt: result.checkedAt,
                    conversations: catalog.conversations,
                    projects: catalog.projects,
                });
            } catch {}
        }
        return {
            ...result,
            catalog: {
                ...catalog,
                conversations: catalog.conversations.map(
                    catalogue.includeArchiveConfirmation(scope),
                ),
            },
        };
    }

    async function readConversation(
        scope: string,
        cloud: Extract<CloudRequest, { action: "read" }>,
        read: () => Promise<CloudConversation>,
        current: () => void,
        verify: () => Promise<unknown>,
        sender?: object,
    ) {
        const proof = sender && observations.begin(scope, cloud.id, sender);
        const apply = readProjection(scope, cloud.id, cloud.observe);
        const result = await (cloud.observe && sender
            ? refresh.observeDetail(scope, cloud.id, sender, read, current, verify)
            : refresh.detail(scope, read, current));
        try {
            apply?.(result);
        } catch {}
        const row = catalogue.includeArchiveConfirmation(scope)(result);
        return proof ? proof.detail(row, cloud.evidence) : row;
    }

    function saved(command: CloudCommand) {
        if (command.action !== "read" && command.action !== "open" && command.action !== "change")
            return;
        if (command.expectedOrigin === undefined) return;
        const scope = cloudWorkspaceScope(accountKey(command));
        requireEnabled(accountKey(command), scope);
        const stored = catalogue.snapshot(scope);
        if (stored?.conflicts?.includes(command.id)) throw new Error("会话身份待核对");
        const row = stored?.conversations.find((entry) => entry.id === command.id);
        if (!row) return;
        if (row.origin !== command.expectedOrigin) throw new Error("客户端会话来源已变更");
        if (command.action === "read" && pendingWrite(scope, command.id)) return;
        return { ...row, storedOnly: true as const };
    }

    function includeStored(
        scope: string,
        directory: CloudReplies["client-directory"],
        checkedAt: number,
    ) {
        if (directory.coverage !== "local" || !directory.projects || !directory.conflicts)
            return directory;
        const progress = sync.progress(scope);
        if (progress) directory.cloudSync = progress;
        const unavailable = new Set([...(directory.unverified ?? []), ...directory.conflicts]);
        const confirmed = directory.conversations.filter((row) => !unavailable.has(row.id));
        catalogue.merge(scope, {
            checkedAt,
            conversations: confirmed,
            projects: directory.projects,
            conflicts: directory.conflicts,
        });
        const stored = catalogue.snapshot(scope);
        if (!stored) return directory;
        const live = new Map(directory.conversations.map((row) => [row.id, row]));
        const rows = new Map(live);
        for (const item of stored.conversations) {
            const current = live.get(item.id);
            const matches =
                current &&
                item.origin === current.origin &&
                current.archived === item.archived &&
                current.updatedAt === item.updatedAt;
            rows.set(item.id, matches ? { ...item, ...current } : { ...item, storedOnly: true });
        }
        const conflicts = [...new Set([...directory.conflicts, ...(stored.conflicts ?? [])])];
        return {
            ...directory,
            conflicts,
            conversations: [...rows.values()],
            projects: stored.projects,
        };
    }

    async function readClientDirectory(
        scope: string,
        sender: object | undefined,
        send: () => Promise<unknown>,
        current: () => void,
        batch?: true,
    ) {
        const proof = sender && observations.beginDirectory(scope, sender);
        const checkedAt = Date.now();
        const result = (await send()) as CloudReplies["client-directory"];
        current();
        proof?.assertCurrent();
        const directory = includeStored(scope, result, checkedAt);
        const rows = proof?.inspect(directory.conversations) ?? directory.conversations;
        if (batch && proof) {
            const skip = new Set([
                ...directory.conflicts,
                ...(directory.unverified ?? []),
                ...journal.pending(scope).map((item) => item.id),
            ]);
            const updates = rows.filter((row) => row.recordEvidence && !skip.has(row.id));
            if (updates.length) observe(scope, updates);
        }
        return {
            ...directory,
            conversations: rows.map(catalogue.includeArchiveConfirmation(scope)),
        };
    }

    async function desktop(
        command: unknown,
        execute: Execute,
        sender?: object,
        checkpoint?: CloudDirectoryCheckpoint,
    ) {
        if (sender && object<"kind">(command)?.kind === "context") {
            const check = accountCheck(sender);
            const context = await boardDesktopRequest(execute, command).catch(check.failed);
            check.observeContext(context);
            return context;
        }
        return boardDesktopRequest(execute, command, {
            saved,
            checkpoint,
            async change(change, send) {
                const scope = cloudWorkspaceScope(accountKey(change));
                refresh.invalidate(scope);
                observations.invalidate(scope, change.id);
                return journal.dispatch(change, allowed, send, (result, original) => {
                    const row = saveConfirmed(
                        scope,
                        { id: change.id, change: original },
                        result.row,
                    );
                    if (!row) return;
                    const revision = confirmed(scope, row);
                    return {
                        ...result,
                        row: retainCloudArchiveConfirmation(result.row, row.archiveConfirmedAt),
                        ...(revision !== undefined && { revision }),
                    };
                });
            },
            async read(cloud, send) {
                const account = accountKey(cloud);
                const scope = cloudWorkspaceScope(account);
                const current = () => requireEnabled(account, scope);
                const verify = () => checkedOwner(scope, execute);
                current();
                switch (cloud.action) {
                    case "client-directory":
                        return readClientDirectory(scope, sender, send, current, cloud.batch);
                    case "history": {
                        const proof = sender && observations.beginDirectory(scope, sender);
                        const page = await refresh.history(
                            scope,
                            () => send() as Promise<CloudHistoryWindow>,
                            current,
                            verify,
                            cloud,
                        );
                        proof?.assertCurrent();
                        return {
                            ...page,
                            rows: page.rows.map(catalogue.includeArchiveConfirmation(scope)),
                        };
                    }
                    case "projects":
                        return refresh.projects(
                            scope,
                            () => send() as Promise<CloudProject[]>,
                            current,
                            verify,
                        );
                    case "project-targets":
                        return refresh.detail(
                            scope,
                            () => send() as Promise<CloudProjectTargets>,
                            current,
                        );
                    case "archive-transcript":
                        return refresh.detail(scope, send, current);
                    case "read":
                        return readConversation(
                            scope,
                            cloud,
                            () => send() as Promise<CloudConversation>,
                            current,
                            verify,
                            sender,
                        );
                    case "loaded-activity":
                    case "submitted-activity": {
                        const proof = sender && observations.begin(scope, cloud.id, sender);
                        const activity = (await send()) as CloudActivity | null;
                        return proof ? proof.loaded(activity) : activity;
                    }
                    default:
                        return send();
                }
            },
        });
    }

    async function synchronize(input: unknown, execute: Execute, document: object) {
        const { accountScope: scope, mode } = object(input) ?? {};
        if (typeof scope !== "string" || (mode !== "start" && mode !== "stop" && mode !== "resume"))
            throw new Error("同步请求无效");
        const check = accountCheck(document, scope);
        const owner = await checkedOwner(scope, execute).catch(check.failed);
        check.requireAccess(scope, owner);
        const visit = observations.visit(scope, document);
        const send = (command: HistoryCommand) =>
            execute(desktopWorldSource({ kind: "cloud", ...owner, ...command }));
        if (mode === "stop") sync.stop(scope);
        else {
            const result = sync.run(scope, mode, {
                current() {
                    if (!observations.currentVisit(scope, document, visit))
                        throw new Error("工作区访问已变更");
                    requireEnabled(accountKey(owner), scope);
                },
                async read(page, run) {
                    const result = await send({ action: "sync-page", page, run });
                    await checkedOwner(scope, execute);
                    return result as HistoryBatch;
                },
                stop(run) {
                    void send({ action: "stop-sync", run }).catch(() => undefined);
                },
            });
            void result.catch(() => sync.stop(scope));
        }
        return sync.progress(scope);
    }

    return {
        desktop,
        synchronize,
        async pending(scope: unknown, execute: Execute): Promise<PendingCloudWrite[]> {
            if (typeof scope !== "string") throw new Error("无效的云端工作区");
            const owner = await checkedOwner(scope, execute);
            requireEnabled(accountKey(owner), scope);
            return journal
                .pending(scope)
                .map(({ receipt: _receipt, writer: _writer, ...write }) => write);
        },
        async records(
            input: unknown,
            execute: Execute,
            store: (input: unknown) => unknown,
            document?: object,
        ) {
            const update = object<"account" | "id">(input);
            const scope = typeof input === "string" ? input : update?.account;
            if (typeof scope !== "string") throw new Error("无效的云端工作区");
            const check = accountCheck(document, scope);
            const owner = await boardDesktopAccount(execute, "App 工作区不可用").catch(
                check.failed,
            );
            check.requireAccess(scope, owner);
            if (typeof input === "string") return store(input);
            const id = typeof update?.id === "string" && cloudThreadId(scope, update.id);
            if (!document || !update || !id) throw new Error("云端会话缺少当前原生轮次证据");
            if (pendingWrite(scope, id)?.change.kind === "archive")
                throw new Error("云端会话归档待核对，请刷新后重试");
            return observations.commit(scope, id, document, update, store);
        },
        async confirmation(scope: unknown, revision: unknown, execute: Execute) {
            if (typeof scope !== "string" || typeof revision !== "number") return;
            const event = confirmations.get(revision);
            if (event?.scope !== scope) return;
            const owner = await checkedOwner(scope, execute);
            if (!allowed(accountKey(owner), scope)) return;
            return confirmations.get(revision) === event ? event.value : undefined;
        },
        async directory(scope: unknown, force: unknown, execute: Execute) {
            if (typeof scope !== "string" || typeof force !== "boolean")
                throw new Error("无效的云端目录请求");
            const owner = await checkedOwner(scope, execute);
            const account = accountKey(owner);
            const current = () => requireEnabled(account, scope);
            const app = {
                cloud: <Request extends CloudRequest>(command: Request) =>
                    desktop(
                        { ...command, ...owner, kind: "cloud" },
                        execute,
                        undefined,
                        command.action === "directory" ? command.checkpoint : undefined,
                    ) as Promise<CloudReplies[Request["action"]]>,
            };
            return refresh.read(
                scope,
                force,
                app,
                owner,
                current,
                async (result, assertCurrent) => {
                    await checkedOwner(scope, execute);
                    assertCurrent();
                    return projectDirectory(scope, result);
                },
            );
        },
        async catalogue(args: readonly unknown[], execute: Execute) {
            const [scope] = args;
            if (args.length > 1) throw new Error("云端目录缓存对窗口只读");
            if (typeof scope !== "string") throw new Error("无效的云端工作区");
            const account = accountKey(await checkedOwner(scope, execute));
            requireEnabled(account, scope);
            return catalogue.snapshot(scope);
        },
        async setWorkspace(input: unknown, execute: Execute) {
            if (!isRecord(input)) throw new Error("云端工作区设置无效");
            const { accountScope, enabled } = input;
            if (typeof accountScope !== "string" || typeof enabled !== "boolean")
                throw new Error("云端工作区设置无效");
            const owner = await checkedOwner(accountScope, execute);
            if (allowed(accountKey(owner), accountScope) !== enabled) {
                sync.stop(accountScope);
                refresh.retire(accountScope);
                observations.retire(accountScope);
            }
            saveCloudWorkspace(directory, accountScope, enabled);
            return { accountScope, enabled };
        },
    };
}
