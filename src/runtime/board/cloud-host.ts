import { accountKey, type ThreadId } from "../../extensions/desktop/identity.js";
import { boardDesktopRequest } from "../../extensions/desktop/main.js";
import { readSettings } from "../../extensions/settings.js";
import { isRecord } from "../../object.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";
import { cloudWriteJournal, type PendingCloudWrite } from "./cloud-write-journal.js";
import { cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

type Execute = (script: string) => Promise<unknown>;

export function createCloudHost(directory: string, loadSettings: (account: string) => unknown) {
    const journal = cloudWriteJournal(directory);
    const catalogue = cloudCatalogueStore(directory);
    const allowed = (account: string, scope: string) =>
        readSettings(loadSettings(account)).cloudSessionScopes?.includes(scope) === true;

    function pendingWrite(scope: string, id: ThreadId, receipt?: string) {
        try {
            return journal
                .pending(scope)
                ?.find((entry) => entry.id === id && (!receipt || entry.receipt === receipt));
        } catch {
            return undefined;
        }
    }

    function saveConfirmed(
        scope: string,
        write: Pick<PendingCloudWrite, "id" | "change">,
        row: unknown,
    ) {
        try {
            catalogue.confirm(scope, write.id, row, write.change);
        } catch {}
    }

    async function checkedAccount(scope: string, execute: Execute) {
        const context = await boardDesktopRequest(execute, { kind: "context" });
        if (!isRecord(context)) throw new Error("App 工作区不可用");
        const { accountId, userId } = context;
        if (typeof accountId !== "string" || typeof userId !== "string")
            throw new Error("App 工作区不可用");
        const account = accountKey({ accountId, userId });
        if (cloudWorkspaceScope(account) !== scope) throw new Error("App 工作区已变更");
        return account;
    }

    return {
        async desktop(command: unknown, execute: Execute) {
            const request: { readback?: { scope: string; write: PendingCloudWrite } } = {};
            const result = await boardDesktopRequest(
                execute,
                command,
                async (change, send) => {
                    const result = await journal.dispatch(change, allowed, send);
                    if (result.status === "confirmed")
                        saveConfirmed(cloudWorkspaceScope(accountKey(change)), change, result.row);
                    return result;
                },
                (cloud) => {
                    const account = accountKey(cloud);
                    const scope = cloudWorkspaceScope(account);
                    if (!allowed(account, scope)) return false;
                    if (cloud.action === "read") {
                        const write = pendingWrite(scope, cloud.id);
                        if (write) request.readback = { scope, write };
                    }
                    return true;
                },
            );
            const readback = request.readback;
            if (readback && pendingWrite(readback.scope, readback.write.id, readback.write.receipt))
                saveConfirmed(readback.scope, readback.write, result);
            return result;
        },
        pending: journal.pending,
        async catalogue(scope: unknown, input: unknown, execute: Execute) {
            if (typeof scope !== "string") throw new Error("无效的云端工作区");
            const account = await checkedAccount(scope, execute);
            if (!allowed(account, scope)) throw new Error("此工作区的云端看板已停用");
            return catalogue.snapshot(scope, input);
        },
        async setWorkspace(input: unknown, execute: Execute) {
            if (!isRecord(input)) throw new Error("云端工作区设置无效");
            const { accountScope, enabled } = input;
            if (typeof accountScope !== "string" || typeof enabled !== "boolean")
                throw new Error("云端工作区设置无效");
            await checkedAccount(accountScope, execute);
            saveCloudWorkspace(directory, accountScope, enabled);
            return { accountScope, enabled };
        },
    };
}
