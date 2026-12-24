import { createHash, randomUUID } from "node:crypto";
import {
    type CloudChange,
    type CloudWrite,
    type CloudWriteResult,
    cloudWriteRetryDelayMs,
    concurrentCloudWrite,
    nativeProjectOnly,
    sameCloudWriteTarget,
    supportedCloudChange,
} from "../../../extensions/desktop/cloud-mutation.js";
import {
    accountKey,
    type DesktopAccount,
    type ThreadId,
} from "../../../extensions/desktop/identity.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { cloudWriteOwner, cloudWriterActive } from "./cloud-write-owner.js";
import { cloudWriteStore, type JournalWrite } from "./cloud-write-store.js";

export type { PendingCloudWrite } from "./cloud-write-store.js";

type ConfirmedWrite = Extract<CloudWriteResult, { status: "confirmed" }>;

export function cloudWriteJournal(directory: string, clock = Date.now, clientStartedAt?: number) {
    const records = cloudWriteStore(directory);
    const launch = clientStartedAt && { clientStartedAt };
    const scopeFor = (account: DesktopAccount) =>
        createHash("sha256").update(accountKey(account)).digest("hex");

    function find(scope: string, id: ThreadId) {
        return records.read(scope).find((row) => row.id === id) ?? null;
    }

    function finish(scope: string, write: JournalWrite, complete: boolean) {
        const { writer: _writer, ...pending } = write;
        records.replace(scope, write.id, write, complete ? null : pending);
    }

    function settle<T>(scope: string, observed: JournalWrite, persist: () => T | undefined) {
        if (!supportedCloudChange(observed.change)) return;
        const row = find(scope, observed.id);
        if (row?.receipt !== observed.receipt || cloudWriterActive(row.writer)) return;
        const owned = { ...row, writer: cloudWriteOwner() };
        if (!records.replace(scope, row.id, row, owned)) return;
        let saved: T | undefined;
        try {
            saved = persist();
            return saved;
        } finally {
            finish(scope, owned, saved !== undefined);
        }
    }

    return {
        async dispatch(
            command: DesktopAccount & CloudWrite & { expectedOrigin?: string | null },
            allowed: (account: string, scope: string) => boolean,
            send: (change: CloudChange, receipt: string) => Promise<unknown>,
            persist: (
                result: ConfirmedWrite,
                change: CloudChange,
                receipt: string,
            ) => ConfirmedWrite | undefined,
        ): Promise<CloudWriteResult> {
            const scope = scopeFor(command);
            const { id, change } = command;
            if (!supportedCloudChange(change))
                return { status: "rejected", message: nativeProjectOnly };
            if (!allowed(accountKey(command), scope))
                return { status: "rejected", message: cloudIssue.disabled };
            const pending = find(scope, id);
            if (pending && !canRetry(command, pending, clock()))
                return concurrentCloudWrite(change, pending.change);
            const write = {
                id,
                change: pending?.change ?? change,
                receipt: randomUUID(),
                ...(change.kind === "archive" &&
                    command.expectedOrigin !== undefined && {
                        archive: {
                            origin: command.expectedOrigin,
                            generation: command.generation,
                            ...launch,
                        },
                    }),
                retryAt: clock() + cloudWriteRetryDelayMs,
                writer: cloudWriteOwner(),
            };
            if (!records.replace(scope, id, pending, write))
                return concurrentCloudWrite(change, find(scope, id)?.change);
            let outcome: CloudWriteResult = { status: "pending" };
            try {
                const result = (await send(write.change, write.receipt)) as CloudWriteResult;
                outcome =
                    result.status === "confirmed"
                        ? (persist(result, write.change, write.receipt) ?? { status: "pending" })
                        : result;
                return outcome;
            } finally {
                finish(scope, write, outcome.status !== "pending");
            }
        },
        pending: records.read,
        settle,
    };
}

function canRetry(command: CloudWrite, pending: JournalWrite, now: number) {
    return (
        pending.change.kind !== "archive" &&
        command.retryPending &&
        now >= (pending.retryAt ?? 0) &&
        sameCloudWriteTarget(command.change, pending.change) &&
        !cloudWriterActive(pending.writer)
    );
}
