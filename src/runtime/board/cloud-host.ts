import {
    type CloudConversation,
    type CloudDirectoryCheckpoint,
    type CloudHistoryWindow,
    type CloudProject,
    retainCloudArchiveConfirmation,
} from "../../extensions/cloud-directory.js";
import type { CloudReplies, CloudRequest } from "../../extensions/desktop/cloud.js";
import type { CloudProjectTargets } from "../../extensions/desktop/cloud-project-actions.js";
import { accountKey, type ThreadId } from "../../extensions/desktop/identity.js";
import { boardDesktopRequest } from "../../extensions/desktop/main.js";
import { readSettings } from "../../extensions/settings.js";
import { isRecord, object } from "../../object.js";
import { cloudWriteJournal, type PendingCloudWrite } from "./authority/cloud-write-journal.js";
import { cloudWorkspaceScope, saveCloudWorkspace } from "./authority/storage.js";
import { createCloudCatalogRefresh } from "./cloud-catalog-refresh.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";
import type { CloudConfirmation } from "./cloud-confirmation.js";

type Execute = (script: string) => Promise<unknown>;

export function createCloudHost(
    directory: string,
    loadSettings: (account: string) => unknown,
    notify?: (revision: number) => void,
) {
    const journal = cloudWriteJournal(directory);
    const catalogue = cloudCatalogueStore(directory);
    const refresh = createCloudCatalogRefresh((scope) => catalogue.snapshot(scope));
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

    function pendingWrite(scope: string, id: ThreadId, receipt?: string) {
        return journal
            .pending(scope)
            .find((entry) => entry.id === id && (!receipt || entry.receipt === receipt));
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
                    if (!pendingWrite(scope, id, write.receipt)) return;
                    const confirmedRow = saveConfirmed(scope, write, row);
                    if (confirmedRow && journal.settle(scope, write))
                        confirmed(scope, confirmedRow);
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
        const context = await boardDesktopRequest(execute, { kind: "context" });
        if (!isRecord(context)) throw new Error("App 工作区不可用");
        const { accountId, userId } = context;
        if (typeof accountId !== "string" || typeof userId !== "string")
            throw new Error("App 工作区不可用");
        const owner = { accountId, userId };
        if (cloudWorkspaceScope(accountKey(owner)) !== scope) throw new Error("App 工作区已变更");
        return owner;
    }

    function requireEnabled(account: string, scope: string) {
        if (!allowed(account, scope)) throw new Error("此工作区的云端看板已停用");
    }

    async function desktop(
        command: unknown,
        execute: Execute,
        sender?: object,
        checkpoint?: CloudDirectoryCheckpoint,
    ) {
        return boardDesktopRequest(execute, command, {
            checkpoint,
            async change(change, send) {
                const scope = cloudWorkspaceScope(accountKey(change));
                refresh.invalidate(scope);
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
                    case "history": {
                        const page = await refresh.history(
                            scope,
                            () => send() as Promise<CloudHistoryWindow>,
                            current,
                            verify,
                            cloud,
                        );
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
                    case "read": {
                        const apply = readProjection(scope, cloud.id, cloud.observe);
                        const read = () => send() as Promise<CloudConversation>;
                        const result = await (cloud.observe && sender
                            ? refresh.observeDetail(scope, cloud.id, sender, read, current, verify)
                            : refresh.detail(scope, read, current));
                        try {
                            apply?.(result);
                        } catch {}
                        return catalogue.includeArchiveConfirmation(scope)(result);
                    }
                    default:
                        return send();
                }
            },
        });
    }

    return {
        desktop,
        async pending(scope: unknown, execute: Execute): Promise<PendingCloudWrite[]> {
            if (typeof scope !== "string") throw new Error("无效的云端工作区");
            const owner = await checkedOwner(scope, execute);
            requireEnabled(accountKey(owner), scope);
            return journal.pending(scope).map(({ receipt: _receipt, ...write }) => write);
        },
        async records(input: unknown, execute: Execute, store: (input: unknown) => unknown) {
            const scope = typeof input === "string" ? input : object<"account">(input)?.account;
            if (typeof scope !== "string") throw new Error("无效的云端工作区");
            const owner = await checkedOwner(scope, execute);
            requireEnabled(accountKey(owner), scope);
            return store(input);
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
            current();
            const result = await refresh.read(scope, force, app, owner, current);
            await checkedOwner(scope, execute);
            current();
            const { resume: _resume, ...catalog } = result.catalog;
            return {
                ...result,
                catalog: {
                    ...catalog,
                    conversations: catalog.conversations.map(
                        catalogue.includeArchiveConfirmation(scope),
                    ),
                },
            };
        },
        async catalogue(scope: unknown, input: unknown, execute: Execute) {
            if (typeof scope !== "string") throw new Error("无效的云端工作区");
            const account = accountKey(await checkedOwner(scope, execute));
            if (!allowed(account, scope)) throw new Error("此工作区的云端看板已停用");
            return catalogue.snapshot(scope, input);
        },
        async setWorkspace(input: unknown, execute: Execute) {
            if (!isRecord(input)) throw new Error("云端工作区设置无效");
            const { accountScope, enabled } = input;
            if (typeof accountScope !== "string" || typeof enabled !== "boolean")
                throw new Error("云端工作区设置无效");
            const owner = await checkedOwner(accountScope, execute);
            if (allowed(accountKey(owner), accountScope) !== enabled) refresh.retire(accountScope);
            saveCloudWorkspace(directory, accountScope, enabled);
            return { accountScope, enabled };
        },
    };
}
