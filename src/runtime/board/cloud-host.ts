import { accountKey } from "../../extensions/desktop/identity.js";
import { boardDesktopRequest } from "../../extensions/desktop/main.js";
import { readSettings } from "../../extensions/settings.js";
import { isRecord } from "../../object.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";
import { cloudWriteJournal } from "./cloud-write-journal.js";
import { cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

type Execute = (script: string) => Promise<unknown>;

export function createCloudHost(directory: string, loadSettings: (account: string) => unknown) {
    const journal = cloudWriteJournal(directory);
    const catalogue = cloudCatalogueStore(directory);
    const allowed = (account: string, scope: string) =>
        readSettings(loadSettings(account)).cloudSessionScopes?.includes(scope) === true;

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
        desktop(command: unknown, execute: Execute) {
            return boardDesktopRequest(
                execute,
                command,
                async (change, send) => {
                    const result = await journal.dispatch(change, allowed, send);
                    if (result.status === "confirmed") {
                        try {
                            const scope = cloudWorkspaceScope(accountKey(change));
                            catalogue.confirm(scope, change.id, result.row);
                        } catch {
                            return result;
                        }
                    }
                    return result;
                },
                (cloud) => {
                    const account = accountKey(cloud);
                    return allowed(account, cloudWorkspaceScope(account));
                },
            );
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
