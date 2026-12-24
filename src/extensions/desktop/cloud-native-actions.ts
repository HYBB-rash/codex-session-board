import { errorText } from "../../error-text.js";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import type { CloudConversation } from "../cloud-directory.js";
import {
    type ArchiveModule,
    clientArchive,
    readArchiveFact,
    trackArchive,
} from "./cloud-archive.js";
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
interface NativeActions extends ArchiveModule {
    Nw?(
        input: NativeTarget & {
            title: string;
            previousTitle: string;
            expectedIdentity: DesktopAccount;
            assertRequestCurrent(): void;
        },
    ): Promise<void>;
    iG?(input: NativeTarget): Promise<void>;
}

function nativeAction(
    resolve: (markers: string[]) => NativeActions,
    scope: DesktopScope,
    command: CloudWrite & DesktopAccount,
    before: CloudConversation,
    current: () => void,
    fact?: Awaited<ReturnType<typeof readArchiveFact>>,
) {
    const { change, id: conversationId, accountId, userId } = command;
    const target = { scope, conversationId };
    const actions = resolve(nativeCloudMarkers);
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
    if (change.kind === "archive" && change.archived)
        return clientArchive(scope, resolve, actions, command, before, fact);
    if (change.kind === "archive" && !change.archived && actions.iG) {
        const restore = actions.iG;
        return async () => {
            const attempt = trackArchive(command, before);
            await restore(target).catch((error: unknown) => {
                if (attempt && rejectedByApp(error)) attempt.status = "finished";
                throw error;
            });
            if (attempt) attempt.status = "finished";
            return "read" as const;
        };
    }
    throw new Error(cloudIssue.operationUnsupported);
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
        if (before.id !== command.id) throw new Error(cloudIssue.identityChanged);
        const fact = requiresReadback(change.kind, before)
            ? await readArchiveFact(resolve, command, before, check)
            : undefined;
        const observed = fact?.row ?? before;
        if (matchesCloudChange(change, observed)) return { status: "confirmed", row: observed };
        if (fact?.row.nativeReadOnly) throw new Error(cloudIssue.nativeReadOnly);
        const message = validateCloudChange(change, before);
        if (message) return { status: "rejected", message, row: before };
        const apply = nativeAction(resolve, scope, command, before, check, fact);
        check();
        handedOff = true;
        const result = await apply();
        check();
        return await reconcile(result, before).catch(() => ({ status: "pending" as const }));
    } catch (error) {
        if (handedOff && !rejectedByApp(error)) return { status: "pending" };
        if (rejectedByApp(error)) return { status: "rejected", message: cloudIssue.accessDenied };
        return { status: "rejected", message: errorText(error) };
    }
    async function reconcile(
        result: Awaited<ReturnType<ReturnType<typeof nativeAction>>>,
        before: CloudConversation,
    ): Promise<CloudWriteResult> {
        const { change } = command;
        if (result === "readback") {
            const { row } = await readArchiveFact(resolve, command, before, check);
            return row.archived
                ? { status: "confirmed", row }
                : { status: "rejected", message: cloudIssue.archiveDenied, row };
        }
        if (result === "pending") return { status: "pending" };
        if (result === "undone") return { status: "rejected", message: cloudIssue.archiveUndone };
        if (result === "archived")
            return { status: "confirmed", row: { ...before, archived: true } };
        let row = await read();
        check();
        if (requiresReadback(change.kind, row))
            row = (await readArchiveFact(resolve, command, before, check)).row;
        return matchesCloudChange(change, row)
            ? { status: "confirmed", row }
            : { status: "pending" };
    }
}

function requiresReadback(kind: CloudWrite["change"]["kind"], row: CloudConversation) {
    return kind === "archive" && row.storedOnly;
}
