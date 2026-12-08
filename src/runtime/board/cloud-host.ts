import { accountKey } from "../../extensions/desktop/identity.js";
import { boardDesktopRequest } from "../../extensions/desktop/main.js";
import { readSettings } from "../../extensions/settings.js";
import { isRecord } from "../../object.js";
import { cloudWriteJournal } from "./cloud-write-journal.js";
import { cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

type Execute = (script: string) => Promise<unknown>;

export function createCloudHost(directory: string, loadSettings: (account: string) => unknown) {
    const journal = cloudWriteJournal(directory);
    const allowed = (account: string, scope: string) =>
        readSettings(loadSettings(account)).cloudSessionScopes?.includes(scope) === true;

    return {
        desktop(command: unknown, execute: Execute) {
            return boardDesktopRequest(
                execute,
                command,
                (change, send) => journal.dispatch(change, allowed, send),
                (cloud) => {
                    const account = accountKey(cloud);
                    return allowed(account, cloudWorkspaceScope(account));
                },
            );
        },
        pending: journal.pending,
        async setWorkspace(input: unknown, execute: Execute) {
            if (!isRecord(input)) throw new Error("云端工作区设置无效");
            const { accountScope, enabled } = input;
            if (typeof accountScope !== "string" || typeof enabled !== "boolean")
                throw new Error("云端工作区设置无效");
            const context = await boardDesktopRequest(execute, { kind: "context" });
            if (!isRecord(context)) throw new Error("App 工作区不可用");
            const { accountId, userId } = context;
            if (
                typeof accountId !== "string" ||
                typeof userId !== "string" ||
                cloudWorkspaceScope(accountKey({ accountId, userId })) !== accountScope
            )
                throw new Error("App 工作区已变更");
            saveCloudWorkspace(directory, accountScope, enabled);
            return { accountScope, enabled };
        },
    };
}
