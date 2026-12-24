import type { CloudActivity } from "../../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    invalidatesCloudTerminal,
    retainCloudArchiveConfirmation,
} from "../../../extensions/cloud-directory.js";
import type {
    CloudCommand,
    CloudReplies,
    CloudRequest,
} from "../../../extensions/desktop/cloud.js";
import type { HistoryBatch, HistoryCommand } from "../../../extensions/desktop/cloud-history.js";
import {
    accountKey,
    cloudThreadId,
    type DesktopAccount,
    encodeCloudCardId,
    type ThreadId,
} from "../../../extensions/desktop/identity.js";
import { boardDesktopAccount, boardDesktopRequest } from "../../../extensions/desktop/main.js";
import { desktopWorldSource } from "../../../extensions/desktop/world-source.js";
import { readSettings } from "../../../extensions/settings.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { isRecord, object } from "../../../object.js";
import { createCloudCatalogRefresh } from "../cloud-catalog-refresh.js";
import type { CloudConfirmation } from "../cloud-confirmation.js";
import { createArchiveReadbacks } from "./cloud-archive-readback.js";
import { reconcileArchiveHistory } from "./cloud-archive-sync.js";
import { blockerReads, checkedBlocker } from "./cloud-blockers.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";
import { createHistorySync } from "./cloud-history-sync.js";
import { createCloudRecordEvidence } from "./cloud-record-evidence.js";
import { cloudWriteJournal, type PendingCloudWrite } from "./cloud-write-journal.js";
import { type JournalWrite, matchesArchiveIdentity } from "./cloud-write-store.js";
import { cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

type Execute = (script: string) => Promise<unknown>;

export function createCloudHost(
    directory: string,
    loadSettings: (account: string) => unknown,
    notify: ((revision: number) => void) | undefined,
    observe: (scope: string, rows: CloudConversation[]) => unknown,
    records: (scope: string) => unknown,
    clientStartedAt?: number,
) {
    const blockers = blockerReads(directory);
    const journal = cloudWriteJournal(directory, Date.now, clientStartedAt);
    const catalogue = cloudCatalogueStore(directory);
    const refresh = createCloudCatalogRefresh();
    const readback = createArchiveReadbacks(
        journal,
        catalogue,
        refresh,
        confirmed,
        clientStartedAt,
    );
    const observations = createCloudRecordEvidence();
    const sync = createHistorySync(directory, catalogue);
    const allowed = (account: string, scope: string) =>
        readSettings(loadSettings(account)).cloudSessionScopes?.includes(scope) === true;
    const confirmations = new Map<
        number,
        { scope: string; value: CloudConfirmation; receipt?: string | undefined }
    >();
    let revision = 0;

    function retireConfirmation(scope: string, id: ThreadId) {
        for (const [previous, event] of confirmations)
            if (event.scope === scope && event.value.row.id === id) confirmations.delete(previous);
    }
    function confirmed(scope: string, row: CloudConversation, receipt?: string) {
        refresh.invalidate(scope);
        retireConfirmation(scope, row.id);
        if (confirmations.size >= 64) {
            const oldest = confirmations.keys().next();
            if (!oldest.done) confirmations.delete(oldest.value);
        }
        const value = { revision: ++revision, row };
        confirmations.set(value.revision, { scope, value, receipt });
        if (!notify) return;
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

    function confirmedArchive(scope: string, id: ThreadId, receipt: string) {
        return [...confirmations.values()].some(
            ({ scope: saved, value, receipt: key }) =>
                saved === scope && key === receipt && value.row.id === id && value.row.archived,
        );
    }

    function settleRead(scope: string, write: JournalWrite, row: CloudConversation, undo?: string) {
        const { id, change, receipt } = write;
        if (change.kind === "archive" && !matchesArchiveIdentity(write, row)) return;
        if (
            undo &&
            (undo !== receipt ||
                change.kind !== "archive" ||
                !change.archived ||
                row.archived ||
                row.nativeReadOnly)
        )
            return;
        const target = undo
            ? { kind: "archive" as const, archived: false, updatedAt: row.updatedAt ?? 0 }
            : change;
        const saved = journal.settle(scope, write, () =>
            saveConfirmed(scope, { id, change: target }, row),
        );
        if (saved) confirmed(scope, saved, receipt);
        return saved;
    }

    function readProjection(
        scope: string,
        { id, observe, archiveVisit }: Extract<CloudRequest, { action: "read" }>,
    ) {
        try {
            const write = pendingWrite(scope, id);
            if (write)
                return (row: CloudConversation, undo?: string) => {
                    if (undo && (!archiveVisit || write.archive?.generation !== archiveVisit))
                        return;
                    return settleRead(scope, write, row, undo);
                };
            const applyObservation = observe && catalogue.observe(scope, id);
            if (applyObservation)
                return (row: CloudConversation, undo?: string) => {
                    if (pendingWrite(scope, id) || (undo && !confirmedArchive(scope, id, undo)))
                        return;
                    const saved = applyObservation(row);
                    if (undo && saved) confirmed(scope, saved);
                    return saved;
                };
        } catch {}
        return undefined;
    }

    async function checkedOwner(scope: string, execute: Execute) {
        const owner = await boardDesktopAccount(execute, cloudIssue.workspaceMissing);
        if (cloudWorkspaceScope(accountKey(owner)) !== scope)
            throw new Error(cloudIssue.workspaceChanged);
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
                    throw new Error(cloudIssue.workspaceChanged);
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
        if (!allowed(account, scope)) throw new Error(cloudIssue.disabled);
    }

    function checkArchiveRead(
        cloud: Extract<CloudRequest, { action: "read" }>,
        row: CloudConversation,
        undoReceipt?: string,
    ) {
        if (
            row.id !== cloud.id ||
            row.storedOnly ||
            (cloud.expectedOrigin !== undefined && row.origin !== cloud.expectedOrigin)
        )
            throw Error(cloudIssue.rowChanged);
        if (cloud.observe && (!undoReceipt || row.archived || row.nativeReadOnly))
            throw Error(cloudIssue.undoUnconfirmed);
    }

    function projectRead(
        cloud: Extract<CloudRequest, { action: "read" }>,
        row: CloudConversation,
        apply: ReturnType<typeof readProjection>,
        undoReceipt?: string,
    ) {
        if (!cloud.archiveVisit) {
            try {
                apply?.(row);
            } catch {}
            return;
        }
        checkArchiveRead(cloud, row, undoReceipt);
        const saved = apply?.(row, undoReceipt);
        if (cloud.observe && !saved) throw Error(cloudIssue.undoUnconfirmed);
    }

    async function readConversation(
        scope: string,
        cloud: Extract<CloudCommand, { action: "read" }>,
        read: () => Promise<CloudConversation>,
        current: () => void,
        verify: () => Promise<unknown>,
        execute: Execute,
        sender?: object,
    ) {
        const proof = sender && observations.begin(scope, cloud.id, sender);
        const visit = sender && observations.visit(scope, sender);
        const apply = readProjection(scope, cloud);
        const shared = cloud.observe && !cloud.archiveVisit && sender;
        const write =
            cloud.archiveVisit && !cloud.observe ? pendingWrite(scope, cloud.id) : undefined;
        function checkVisit() {
            current();
            if (sender && visit && !observations.currentVisit(scope, sender, visit))
                throw Error(cloudIssue.accessChanged);
        }
        try {
            const reply: CloudConversation & { undoReceipt?: string } = await (shared
                ? refresh.observeDetail(scope, cloud.id, shared, read, current, verify)
                : refresh.detail(scope, read, current));
            const { undoReceipt, ...result } = reply;
            checkVisit();
            projectRead(cloud, result, apply, undoReceipt);
            const row = catalogue.includeArchiveConfirmation(scope)(result);
            return proof ? proof.detail(row, cloud.evidence) : row;
        } finally {
            if (write?.change.kind === "archive" && visit)
                void readback(scope, cloud, write.receipt, execute, checkVisit).catch(() => {});
        }
    }

    function storedIdentity(scope: string, id: ThreadId) {
        const stored = catalogue.snapshot(scope);
        if (stored?.withdrawn?.includes(id)) throw new Error(cloudIssue.withdrawn);
        if (stored?.conflicts?.includes(id)) throw new Error(cloudIssue.identityPending);
        return stored?.conversations.find((row) => row.id === id);
    }

    function requireActiveIdentity(scope: string, id: ThreadId, update: unknown) {
        const identity = storedIdentity(scope, id);
        if (identity?.archived) throw new Error(cloudIssue.archived);
        const origin = object<"cloudOrigin">(object<"record">(update)?.record)?.cloudOrigin;
        if (identity && origin !== undefined && identity.origin !== origin)
            throw new Error(cloudIssue.sessionOrigin);
        if (pendingWrite(scope, id)?.change.kind === "archive")
            throw new Error(cloudIssue.archivePending);
    }

    function saved(command: CloudCommand) {
        if (command.action !== "read" && command.action !== "open" && command.action !== "change")
            return;
        if (command.expectedOrigin === undefined) return;
        const scope = cloudWorkspaceScope(accountKey(command));
        requireEnabled(accountKey(command), scope);
        const row = storedIdentity(scope, command.id);
        if (!row) return;
        if (row.origin !== command.expectedOrigin) throw new Error(cloudIssue.clientOrigin);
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
            ...(directory.withdrawn && { withdrawn: directory.withdrawn }),
        });
        const stored = catalogue.snapshot(scope);
        if (!stored) return directory;
        return joinDirectory(directory, stored);
    }

    function sameSummaryTime(current: CloudConversation, stored: CloudConversation) {
        if (current.updatedAt === stored.updatedAt) return true;
        return (
            !stored.archived &&
            stored.updatedAt !== null &&
            current.updatedAt !== null &&
            Math.trunc(stored.updatedAt * 1000) / 1000 === current.updatedAt &&
            stored.title === current.title &&
            stored.projectId === current.projectId &&
            stored.nativeReadOnly === current.nativeReadOnly
        );
    }

    function joinDirectory(
        directory: CloudReplies["client-directory"],
        stored: NonNullable<ReturnType<typeof catalogue.snapshot>>,
    ) {
        const live = new Map(directory.conversations.map((row) => [row.id, row]));
        const rows = new Map(live);
        for (const id of stored.withdrawn ?? []) rows.delete(id);
        for (const item of stored.conversations) {
            const current = live.get(item.id);
            const matches =
                current &&
                item.origin === current.origin &&
                current.archived === item.archived &&
                sameSummaryTime(current, item);
            const selected: CloudConversation = matches
                ? { ...item, ...current }
                : { ...item, storedOnly: true };
            if (matches && item.titleMissing && !current.titleMissing) delete selected.titleMissing;
            rows.set(item.id, selected);
        }
        const conflicts = [...new Set([...directory.conflicts, ...(stored.conflicts ?? [])])];
        return {
            ...directory,
            conflicts,
            conversations: [...rows.values()],
            projects: stored.projects,
            ...(stored.withdrawn && { withdrawn: stored.withdrawn }),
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
        for (const read of blockers.pending(scope)) await read;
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
            const updates = rows.filter(
                (row) => (row.recordEvidence || invalidatesCloudTerminal(row)) && !skip.has(row.id),
            );
            if (updates.length) observe(scope, updates);
        }
        return {
            ...directory,
            conversations: rows.map(catalogue.includeArchiveConfirmation(scope)),
        };
    }

    async function readBlocker(
        scope: string,
        id: ThreadId,
        document: object,
        send: () => Promise<unknown>,
        current: () => void,
    ) {
        const visit = observations.visit(scope, document);
        const result = await send();
        current();
        if (!observations.currentVisit(scope, document, visit)) return;
        const row = checkedBlocker(storedIdentity(scope, id), result);
        if (!row) return;
        const proof = observations.begin(scope, id, document);
        const recordEvidence = proof.loaded(row.activity, row.origin)?.recordEvidence;
        observe(scope, [{ ...row, recordEvidence }]);
    }
    function archiveIssue(scope: string, owner: DesktopAccount, id: ThreadId, version?: number) {
        if (!allowed(accountKey(owner), scope)) return cloudIssue.disabled;
        const record = object<"version" | "cloudRecordInvalid">(
            object(records(scope))?.[encodeCloudCardId(scope, id)],
        );
        if (record?.cloudRecordInvalid || version !== (record?.version ?? 0))
            return cloudIssue.archiveRecheck;
        return;
    }
    async function desktop(command: unknown, execute: Execute, sender?: object) {
        if (sender && object<"kind">(command)?.kind === "context") {
            const check = accountCheck(sender);
            const context = await boardDesktopRequest(execute, command).catch(check.failed);
            check.observeContext(context);
            return context;
        }
        return boardDesktopRequest(execute, command, {
            saved,
            async change(change, send) {
                const scope = cloudWorkspaceScope(accountKey(change));
                if (change.change.kind === "archive" && change.change.archived) {
                    for (const read of blockers.pending(scope, change.id)) await read;
                    const message = archiveIssue(
                        scope,
                        change,
                        change.id,
                        change.change.turn?.version,
                    );
                    if (message) return { status: "rejected", message };
                }
                refresh.invalidate(scope);
                observations.invalidate(scope, change.id);
                return journal.dispatch(
                    change,
                    allowed,
                    (action, receipt) => {
                        retireConfirmation(scope, change.id);
                        return send(action, receipt);
                    },
                    (result, original, receipt) => {
                        const row = saveConfirmed(
                            scope,
                            { id: change.id, change: original },
                            result.row,
                        );
                        if (!row) return;
                        const revision = confirmed(scope, row, receipt);
                        return {
                            ...result,
                            row: retainCloudArchiveConfirmation(result.row, row.archiveConfirmedAt),
                            ...(revision !== undefined && { revision }),
                        };
                    },
                );
            },
            async read(cloud, send) {
                const account = accountKey(cloud);
                const scope = cloudWorkspaceScope(account);
                const current = () => requireEnabled(account, scope);
                const verify = () => checkedOwner(scope, execute);
                current();
                switch (cloud.action) {
                    case "observed-blocker":
                        if (!sender) throw new Error(cloudIssue.windowMissing);
                        return blockers.track(
                            scope,
                            cloud.id,
                            readBlocker(scope, cloud.id, sender, send, current),
                        );
                    case "client-directory":
                        return readClientDirectory(scope, sender, send, current, cloud.batch);
                    case "archive-transcript":
                        return refresh.detail(scope, send, current);
                    case "read":
                        return readConversation(
                            scope,
                            cloud,
                            () => send() as Promise<CloudConversation>,
                            current,
                            verify,
                            execute,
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
            throw new Error(cloudIssue.invalidSync);
        const check = accountCheck(document, scope);
        const owner = await checkedOwner(scope, execute).catch(check.failed);
        check.requireAccess(scope, owner);
        const visit = observations.visit(scope, document);
        const send = (command: HistoryCommand) =>
            execute(desktopWorldSource({ kind: "cloud", ...owner, ...command }));
        if (mode === "stop") sync.stop(scope);
        else {
            const merged =
                mode === "start"
                    ? reconcileArchiveHistory(scope, journal, catalogue, clientStartedAt, confirmed)
                    : undefined;
            const result = sync.run(scope, mode, {
                ...(merged && { merged }),
                current() {
                    if (!observations.currentVisit(scope, document, visit))
                        throw new Error(cloudIssue.accessChanged);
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
            if (typeof scope !== "string") throw new Error(cloudIssue.invalidWorkspace);
            const owner = await checkedOwner(scope, execute);
            requireEnabled(accountKey(owner), scope);
            return journal
                .pending(scope)
                .map(
                    ({ receipt: _receipt, writer: _writer, archive: _archive, ...write }) => write,
                );
        },
        async records(
            input: unknown,
            execute: Execute,
            store: (input: unknown) => unknown,
            document?: object,
        ) {
            const update = object<"account" | "id">(input);
            const scope = typeof input === "string" ? input : update?.account;
            if (typeof scope !== "string") throw new Error(cloudIssue.invalidWorkspace);
            const check = accountCheck(document, scope);
            const owner = await boardDesktopAccount(execute, cloudIssue.workspaceMissing).catch(
                check.failed,
            );
            for (const read of blockers.pending(scope)) await read;
            check.requireAccess(scope, owner);
            if (typeof input === "string") return store(input);
            const id = typeof update?.id === "string" && cloudThreadId(scope, update.id);
            if (!document || !update || !id) throw new Error(cloudIssue.turnEvidence);
            requireActiveIdentity(scope, id, update);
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
        async setWorkspace(input: unknown, execute: Execute) {
            if (!isRecord(input)) throw new Error(cloudIssue.workspaceSettings);
            const { accountScope, enabled } = input;
            if (typeof accountScope !== "string" || typeof enabled !== "boolean")
                throw new Error(cloudIssue.workspaceSettings);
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
