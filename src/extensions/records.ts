import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { allowErrno, atomicWrite, withRecordLock } from "../installer/system-files.js";
import { readCardRecord } from "../migration/session-placement.js";
import { emptyRecord, isExecutionPhase } from "./activity.js";
import { type ArchiveSettlement, settleArchiveOperation } from "./archive.js";
import { cloudTime, validCloudRetry } from "./cloud-activity.js";
import {
    type CloudConversation,
    cloudPhaseConflict,
    isCloudPhaseConflict,
} from "./cloud-directory.js";
import { validRequests } from "./cloud-requests.js";
import { writableCloudOrigin } from "./desktop/cloud-mutation.js";
import { encodeCloudCardId, isThreadId, isUuid } from "./desktop/identity.js";
import type { DraftRecord } from "./drafts.js";
import { type BoardLedger, emptyLedger, type LedgerReceipt, type LedgerWrite } from "./ledger.js";
import {
    type CloudLifecycleWrite,
    decideCloudWrite,
    recordCloudHandoff,
    sameLifecycle,
} from "./lifecycle.js";
import { type BoardState, labels } from "./placement.js";
import { isPriority } from "./priority-types.js";
import type { ProjectJournal } from "./project-management-types.js";
import { isCloudState } from "./session-intent.js";
import type { CardRecord } from "./session-record.js";

export type { CardRecord } from "./session-record.js";

interface RecordRevision {
    account: string;
    id: string;
    expected: number;
}

export interface RecordWrite extends RecordRevision {
    record: CardRecord;
    change?: RecordChange;
    lifecycle?: CloudLifecycleWrite;
}

export type CloudRecordWrite = RecordWrite & { evidence?: string | undefined };

export type RecordChange =
    | { kind: "manual"; state: BoardState | null }
    | { kind: "automatic"; state: BoardState };

type SavedChange = RecordChange & {
    changedAt: number;
    note: string;
    version: number;
};

interface StoredCardRecord extends CardRecord {
    changes?: SavedChange[];
}

function ownRow<Row>(rows: Record<string, Row>, id: string): Row | undefined {
    return Object.hasOwn(rows, id) ? rows[id] : undefined;
}

function readRecord<T>(file: string): Record<string, T> {
    const contents = allowErrno(() => readFileSync(file, "utf8"), "ENOENT");
    return contents ? (JSON.parse(contents.value) as Record<string, T>) : {};
}

export function createCardCache<Entry>(file: string) {
    return {
        read(account: string) {
            return readRecord<Entry[]>(file)[account] ?? [];
        },
        save(account: string, cards: Entry[]) {
            const previous = readRecord<Entry[]>(file);
            if (isDeepStrictEqual(previous[account], cards)) return;
            atomicWrite(file, { ...previous, [account]: cards });
        },
    };
}

export function createProjectJournals(file: string) {
    return {
        load(account: string): ProjectJournal {
            return (
                readRecord<ProjectJournal>(file)[account] ?? {
                    revision: 0,
                    bindings: [],
                    intents: [],
                }
            );
        },
        save(account: string, journal: ProjectJournal): void {
            withRecordLock(file, () => {
                const previous = readRecord<ProjectJournal>(file);
                if (journal.revision !== (previous[account]?.revision ?? 0) + 1)
                    throw new Error("项目操作已由另一窗口更新，请重新核对");
                atomicWrite(file, { ...previous, [account]: journal });
            });
        },
    };
}

function mergeDrafts(imported: DraftRecord[] = [], saved: DraftRecord[] = []): DraftRecord[] {
    return [...new Map([...imported, ...saved].map((draft) => [draftKey(draft), draft])).values()];
}

function validLifecycle({
    execution,
    decision,
    cloudChoice,
    inputKey,
    cloudInputAt,
    cloudHandoffTurn,
    cloudRetry,
    cloudRequests,
    cloudPhaseInvalidated,
    cloudPhaseConflict,
    selectedAt,
    manual,
}: CardRecord): boolean {
    return (
        (execution === undefined || isExecutionPhase(execution)) &&
        (cloudInputAt === undefined ||
            (typeof inputKey === "string" &&
                typeof cloudInputAt === "number" &&
                cloudTime(cloudInputAt) !== null)) &&
        (cloudRetry === undefined ||
            (execution?.turnId === inputKey && validCloudRetry(cloudRetry, inputKey))) &&
        (cloudHandoffTurn === undefined || isUuid(cloudHandoffTurn)) &&
        (cloudRequests === undefined ||
            (execution?.terminal === false && validRequests(cloudRequests))) &&
        (cloudPhaseInvalidated === undefined || cloudPhaseInvalidated === true) &&
        (cloudPhaseConflict === undefined ||
            (cloudPhaseInvalidated === true && isCloudPhaseConflict(cloudPhaseConflict))) &&
        (decision === undefined || decision === "defer") &&
        (cloudChoice === undefined ||
            (manual === true &&
                isCloudState(cloudChoice) &&
                typeof selectedAt === "number" &&
                Number.isFinite(selectedAt) &&
                selectedAt > 0))
    );
}

function validRecordChange(value: unknown, record: CardRecord): boolean {
    if (value === undefined) return true;
    if (!value || typeof value !== "object" || !("state" in value) || !("kind" in value))
        return false;
    const { kind, state } = value;
    const column = typeof state === "string" && Object.hasOwn(labels, state);
    if (kind === "manual") return record.manual === true && (column || state === null);
    return (
        kind === "automatic" &&
        record.manual === false &&
        column &&
        typeof record.reason === "string"
    );
}

function savedChange(change: RecordChange, record: CardRecord): SavedChange {
    const metadata = { changedAt: Date.now() / 1000, version: record.version };
    const { kind, state } = change;
    return kind === "manual"
        ? { ...metadata, kind, state, note: record.note }
        : { ...metadata, kind, state, note: record.reason ?? "" };
}

function draftKey({ project, requestId }: DraftRecord): string {
    return JSON.stringify([project, requestId]);
}

function archiveLedgerSettings({
    archiveMoves,
    archiveMigrationEnabled,
    archiveRestores,
}: BoardLedger) {
    return {
        ...(archiveMoves && { archiveMoves }),
        ...(archiveMigrationEnabled !== undefined && { archiveMigrationEnabled }),
        ...(archiveRestores && { archiveRestores }),
    };
}

function changedRows<Row>(rows: Row[], imported: Row[], key: (row: Row) => string) {
    const originals = new Map(imported.map((row) => [key(row), row]));
    return rows.filter((row) => !isDeepStrictEqual(originals.get(key(row)), row));
}

function changedLedger(ledger: BoardLedger, seed: BoardLedger): BoardLedger {
    return {
        batches: changedRows(ledger.batches, seed.batches, (batch) => batch.id),
        columnSorts: Object.fromEntries(
            Object.entries(ledger.columnSorts).filter(
                ([state, sort]) => !isDeepStrictEqual(seed.columnSorts[state], sort),
            ),
        ),
        ...(ledger.recentReplyColumns && { recentReplyColumns: ledger.recentReplyColumns }),
        ...(ledger.pendingDrafts && {
            pendingDrafts: changedRows(ledger.pendingDrafts, seed.pendingDrafts ?? [], draftKey),
        }),
        ...archiveLedgerSettings(ledger),
    };
}

function columns<T>(values: Record<string, T>, active: boolean) {
    return Object.fromEntries(
        Object.entries(values).filter(([key]) => Object.hasOwn(labels, key) === active),
    );
}

function activeLedger(ledger: BoardLedger): BoardLedger {
    return {
        ...ledger,
        columnSorts: columns(ledger.columnSorts, true),
        ...(ledger.recentReplyColumns && {
            recentReplyColumns: columns(ledger.recentReplyColumns, true),
        }),
    };
}

function keepArchivedPreferences(next: BoardLedger, saved?: BoardLedger): BoardLedger {
    if (!saved) return next;
    const legacy = columns(saved.recentReplyColumns ?? {}, false);
    return {
        ...next,
        columnSorts: { ...columns(saved.columnSorts, false), ...next.columnSorts },
        ...(Object.keys(legacy).length && {
            recentReplyColumns: { ...legacy, ...next.recentReplyColumns },
        }),
    };
}

function applyLedgerWrite({ expected, next }: LedgerWrite, current: BoardLedger) {
    if ([expected, next].some((ledger) => !isDeepStrictEqual(ledger, activeLedger(ledger))))
        return undefined;
    const { columnSorts: oldSorts, recentReplyColumns: oldReplyColumns, ...oldRecovery } = expected;
    const { columnSorts: newSorts, recentReplyColumns: newReplyColumns, ...newRecovery } = next;
    const { columnSorts, recentReplyColumns, ...recovery } = current;
    const writesSorts =
        !isDeepStrictEqual(oldSorts, newSorts) ||
        !isDeepStrictEqual(oldReplyColumns, newReplyColumns);
    const writesRecovery = !isDeepStrictEqual(oldRecovery, newRecovery);
    if (
        writesSorts &&
        (!isDeepStrictEqual(oldSorts, columnSorts) ||
            !isDeepStrictEqual(oldReplyColumns, recentReplyColumns))
    )
        return undefined;
    if ((writesRecovery || !writesSorts) && !isDeepStrictEqual(oldRecovery, recovery))
        return undefined;
    const replyColumns = writesSorts ? newReplyColumns : recentReplyColumns;
    return {
        ...(writesRecovery ? newRecovery : recovery),
        columnSorts: writesSorts ? newSorts : columnSorts,
        ...(replyColumns && { recentReplyColumns: replyColumns }),
    };
}

export function createBoardLedgers(file: string) {
    function effectiveLedger(saved: BoardLedger | undefined, imported: BoardLedger): BoardLedger {
        if (!saved) return imported;
        const originals = new Map(imported.batches.map((batch) => [batch.id, batch]));
        for (const batch of saved.batches) {
            const items = new Map(originals.get(batch.id)?.items.map((item) => [item.id, item]));
            for (const item of batch.items) items.set(item.id, item);
            originals.set(batch.id, { ...batch, items: [...items.values()] });
        }
        return {
            batches: [...originals.values()].sort(
                (left, right) => right.createdAt - left.createdAt,
            ),
            columnSorts: { ...imported.columnSorts, ...saved.columnSorts },
            ...(saved.recentReplyColumns && { recentReplyColumns: saved.recentReplyColumns }),
            ...archiveLedgerSettings(saved),
            ...((imported.pendingDrafts || saved.pendingDrafts) && {
                pendingDrafts: mergeDrafts(imported.pendingDrafts, saved.pendingDrafts),
            }),
        };
    }

    function load(account: string, imported = emptyLedger()) {
        return activeLedger(effectiveLedger(readRecord<BoardLedger>(file)[account], imported));
    }

    function commit(
        account: string,
        seed: (() => BoardLedger | undefined) | undefined,
        apply: (current: BoardLedger) => BoardLedger | undefined,
    ): LedgerReceipt {
        return withRecordLock(file, () => {
            const imported = seed?.() ?? emptyLedger();
            const accounts = readRecord<BoardLedger>(file);
            const current = activeLedger(effectiveLedger(accounts[account], imported));
            const next = apply(current);
            if (!next) return { committed: false, ledger: current };
            if (next === current) return { committed: true, ledger: current };
            atomicWrite(file, {
                ...accounts,
                [account]: keepArchivedPreferences(
                    changedLedger(next, imported),
                    accounts[account],
                ),
            });
            return { committed: true, ledger: load(account, imported) };
        });
    }

    return {
        load,
        save: (account: string, update: LedgerWrite, seed?: () => BoardLedger | undefined) =>
            commit(account, seed, (current) => applyLedgerWrite(update, current)),
        settle(
            account: string,
            settlement: ArchiveSettlement,
            seed?: () => BoardLedger | undefined,
        ) {
            commit(account, seed, (current) => settleArchiveOperation(current, settlement));
        },
    };
}

function storeCard(record: CardRecord, previous?: StoredCardRecord, event?: RecordChange) {
    const { changes: _changes, ...card } = record as StoredCardRecord;
    const changes = previous?.changes ?? [];
    if (event) return { ...card, changes: [...changes, savedChange(event, card)] };
    return changes.length ? { ...card, changes } : card;
}

function validManagedOrigin(record: CardRecord, previous?: CardRecord) {
    return (
        record.cloudOrigin !== undefined &&
        writableCloudOrigin(record.cloudOrigin) &&
        (!previous || previous.cloudOrigin === record.cloudOrigin)
    );
}

function validManagedCommit(
    previous: CardRecord | undefined,
    { record, lifecycle, id }: RecordWrite,
) {
    const old = previous === undefined ? emptyRecord : checkedCloudRecord(previous);
    if (
        old.cloudRecordInvalid ||
        record.cloudRecordInvalid ||
        (record.priority !== undefined && !isPriority(record.priority))
    )
        return false;
    if (
        record.version !== old.version + 1 ||
        typeof record.note !== "string" ||
        [...record.note].length > 2000
    )
        return false;
    if (!validManagedOrigin(record, previous)) return false;
    if (
        lifecycle?.kind === "observe" &&
        (record.note !== old.note || record.priority !== old.priority)
    )
        return false;
    const projected = decideCloudWrite(old, id, lifecycle);
    if (lifecycle?.kind === "edit-defer-reason")
        return isDeepStrictEqual({ ...projected, version: record.version }, record);
    return (
        sameLifecycle(projected, record) &&
        projected.inputVersion === record.inputVersion &&
        projected.inputKey === record.inputKey
    );
}

function validCompatibilityCommit(previous: CardRecord | undefined, record: CardRecord) {
    const old = previous ? readCardRecord(previous) : { ...emptyRecord };
    if (record.manual === undefined) delete old.manual;
    else old.manual = record.manual;
    if (record.deferred === undefined) delete old.deferred;
    return sameLifecycle(old, record);
}

function checkedCloudRecord(raw: StoredCardRecord): CardRecord {
    try {
        const { changes: _changes, ...record } = raw;
        if (
            validLifecycle(record) &&
            !record.cloudRecordInvalid &&
            Number.isSafeInteger(record.version) &&
            record.version >= 0 &&
            Number.isSafeInteger(record.inputVersion) &&
            record.inputVersion >= 0 &&
            typeof record.note === "string" &&
            (record.priority === undefined || isPriority(record.priority)) &&
            (record.cloudOrigin === undefined || writableCloudOrigin(record.cloudOrigin))
        )
            return readCardRecord(record);
    } catch {}
    return { ...emptyRecord, cloudRecordInvalid: true };
}

export function createBoardRecords(file: string, managed = false) {
    function read(): Record<string, Record<string, StoredCardRecord>> {
        return readRecord<Record<string, StoredCardRecord>>(file);
    }

    function account(
        key: string,
        imported: Record<string, CardRecord> = {},
    ): Record<string, CardRecord> {
        const accounts = read();
        const saved = ownRow(accounts, key);
        const cards = Object.entries(saved ?? {}).map(([id, raw]) => {
            if (managed) return [id, checkedCloudRecord(raw)];
            const { changes: _changes, ...record } = raw;
            return [id, readCardRecord(record)];
        });
        return { ...imported, ...Object.fromEntries(cards) };
    }

    function write(update: RecordWrite, imported: Record<string, CardRecord> = {}): void {
        const { account, id, expected, record, change, lifecycle } = update;
        if (Object.hasOwn(record, "state") || Object.hasOwn(record, "title"))
            throw new Error("无效的会话生命周期提交");
        if (!validRecordChange(change, record) || !validLifecycle(record))
            throw new Error("无效的看板变更记录");
        withRecordLock(file, () => {
            const accounts = read();
            const rows = ownRow(accounts, account) ?? {};
            const saved = ownRow(rows, id);
            const current = saved ?? ownRow(imported, id);
            if ((current?.version ?? 0) !== expected) throw new Error("卡片已更新，请刷新后重试");
            const valid = managed
                ? change === undefined && validManagedCommit(current, update)
                : lifecycle === undefined && validCompatibilityCommit(current, record);
            if (!valid) throw new Error("无效的会话生命周期提交");
            const stored = storeCard(record, saved, change);
            atomicWrite(file, { ...accounts, [account]: { ...rows, [id]: stored } });
        });
    }
    function observeBatch(scope: string, observations: CloudConversation[]) {
        if (!managed) throw new Error("无效的观察账本");
        return withRecordLock(file, () => {
            const accounts = read();
            const rows = ownRow(accounts, scope) ?? {};
            let changed = 0;
            for (const row of observations) if (mergeObservedRecord(scope, rows, row)) changed++;
            if (changed) atomicWrite(file, { ...accounts, [scope]: rows });
            return changed;
        });
    }
    return { account, write, observeBatch };
}

function mergeObservedRecord(
    scope: string,
    rows: Record<string, StoredCardRecord>,
    row: CloudConversation,
) {
    const { id, origin, archived } = row;
    if (!isThreadId(id) || !writableCloudOrigin(origin) || archived) return false;
    const key = encodeCloudCardId(scope, id);
    const saved = ownRow(rows, key);
    const before = saved === undefined ? emptyRecord : checkedCloudRecord(saved);
    if (before.cloudRecordInvalid) return false;
    if (saved !== undefined && before.cloudOrigin !== origin) return false;
    const next = observedRecord(before, key, row);
    if (!next) return false;
    rows[key] = storeCard({ ...next, cloudOrigin: origin }, saved);
    return true;
}

function observedRecord(before: CardRecord, key: string, row: CloudConversation) {
    const conflict = cloudPhaseConflict(row);
    if (conflict === "handoff" && row.activity?.handoff)
        return recordCloudHandoff(before, row.activity, row.recordEvidence?.since);
    if (conflict) {
        if (!before.execution?.terminal || before.cloudPhaseInvalidated) return;
        return {
            ...before,
            cloudPhaseInvalidated: true as const,
            cloudPhaseConflict: conflict,
            version: before.version + 1,
        };
    }
    const { recordEvidence, activity } = row;
    if (!recordEvidence || !activity?.phase) return;
    const next = decideCloudWrite(before, key, {
        kind: "observe",
        activity,
        since: recordEvidence.since,
    });
    if (next !== before) return { ...next, cloudObservedAt: recordEvidence.at };
    return;
}
