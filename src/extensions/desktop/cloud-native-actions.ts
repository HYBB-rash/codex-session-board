import { errorText } from "../../error-text.js";
import type { CloudConversation } from "../cloud-directory.js";
import { waitingForClient } from "./cloud-client-data.js";
import { requireCloudPage } from "./cloud-composer.js";
import {
    type CloudWrite,
    type CloudWriteResult,
    matchesCloudChange,
    nativeProjectOnly,
    rejectedByApp,
    supportedCloudChange,
    validateCloudChange,
} from "./cloud-mutation.js";
import type { DesktopAccount, ThreadId } from "./identity.js";
import { requireSidebarArchive } from "./sidebar-archive.js";
import type { DesktopScope } from "./world.js";

export const nativeCloudMarkers = [
    '"chatgpt-archived-conversations"',
    "Nw:()=>",
    "tx:()=>",
    "iG:()=>",
    '"archived"',
    '"undone"',
    '"/conversation/id/{conversation_id}/rename"',
];

interface NativeTarget {
    scope: DesktopScope;
    conversationId: ThreadId;
}
interface NativeActions {
    Nw?(
        input: NativeTarget & {
            title: string;
            previousTitle: string;
            expectedIdentity: DesktopAccount;
            assertRequestCurrent(): void;
        },
    ): Promise<void>;
    tx?(input: NativeTarget & { optimistic: false }): { promise: Promise<unknown> };
    iG?(input: NativeTarget): Promise<void>;
}

function nativeAction(
    actions: NativeActions,
    scope: DesktopScope,
    command: CloudWrite & DesktopAccount,
    before: CloudConversation,
    current: () => void,
) {
    const { change, id: conversationId, accountId, userId } = command;
    const target = { scope, conversationId };
    if (change.kind === "rename" && actions.Nw) {
        const rename = actions.Nw;
        return async () => {
            await rename({
                ...target,
                previousTitle: before.title,
                title: change.title,
                expectedIdentity: { accountId, userId },
                assertRequestCurrent: current,
            });
            return "read" as const;
        };
    }
    if (change.kind === "archive" && change.archived && actions.tx) {
        const archive = actions.tx;
        return async () => {
            const { promise } = archive({ ...target, optimistic: false });
            const result = await promise;
            if (result === "undone") return "undone" as const;
            if (result !== "archived") throw new Error("归档结果待核对");
            return "archived" as const;
        };
    }
    if (change.kind === "archive" && !change.archived && actions.iG) {
        const restore = actions.iG;
        return async () => {
            await restore(target);
            return "read" as const;
        };
    }
    throw new Error("客户端未提供此会话操作");
}

export async function changeWithClient(
    command: CloudWrite & DesktopAccount,
    scope: DesktopScope,
    resolve: (markers: string[]) => NativeActions,
    read: () => Promise<CloudConversation>,
    current: () => void,
): Promise<CloudWriteResult> {
    let handedOff = false;
    const check = () => {
        current();
        if (command.sidebarArchive !== undefined) requireSidebarArchive(command);
        else requireCloudPage(command.boardRoute, command.generation);
    };
    try {
        const { change } = command;
        if (!supportedCloudChange(change)) throw new Error(nativeProjectOnly);
        check();
        const before = await read();
        check();
        if (matchesCloudChange(change, before)) return { status: "confirmed", row: before };
        if (change.kind === "archive" && change.archived && !change.turn)
            throw new Error(waitingForClient);
        const message = validateCloudChange(change, before);
        if (message) return { status: "rejected", message, row: before };
        const apply = nativeAction(resolve(nativeCloudMarkers), scope, command, before, check);
        check();
        handedOff = true;
        const result = await apply();
        check();
        if (result === "undone") return { status: "rejected", message: "客户端已撤销归档" };
        if (result === "archived")
            return { status: "confirmed", row: { ...before, archived: true } };
        const row = await read();
        check();
        return matchesCloudChange(change, row)
            ? { status: "confirmed", row }
            : { status: "pending" };
    } catch (error) {
        if (handedOff && !rejectedByApp(error)) return { status: "pending" };
        return { status: "rejected", message: errorText(error) };
    }
}
