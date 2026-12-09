import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { allowErrno, atomicWrite } from "../installer/system-files.js";
import { readCardRecord } from "../migration/session-placement.js";
import { isExecutionPhase, type Phase, settleCardTitle } from "./activity.js";
import type { DraftRecord } from "./drafts.js";
import { type BoardLedger, emptyLedger, type LedgerReceipt, type LedgerWrite } from "./ledger.js";
import { type BoardState, labels } from "./placement.js";
import type { Priority } from "./priority-types.js";
import type { ProjectJournal } from "./project-management-types.js";

export interface CardRecord {
    legacyPlacement?: BoardState | null;
    execution?: Phase;
    decision?: "defer";
    note: string;
    version: number;
    inputVersion: number;
    inputKey?: string;
    confirmedInputKey?: string;
    manual?: boolean;
    priority?: Priority;
    manualTurnId?: string;
    phaseKey?: string;
    cloudPhaseAt?: number;
    pendingPhaseKey?: string;
    previewTurnId?: string;
    selectedAt?: number;
    reason?: string;
    deferred?: { sectionVersion: string; reason: string };
    title?: { state?: BoardState | null; error?: string };
}

interface RecordRevision {
    account: string;
    id: string;
    expected: number;
}

export interface RecordWrite extends RecordRevision {
    record: CardRecord;
    change?: RecordChange;
}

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

export interface TitleResolution extends RecordRevision {
    failure?: string;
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
            const previous = readRecord<ProjectJournal>(file);
            if (journal.revision !== (previous[account]?.revision ?? 0) + 1)
                throw new Error("项目操作已由另一窗口更新，请重新核对");
            atomicWrite(file, { ...previous, [account]: journal });
        },
    };
}

function mergeDrafts(imported: DraftRecord[] = [], saved: DraftRecord[] = []): DraftRecord[] {
    return [...new Map([...imported, ...saved].map((draft) => [draftKey(draft), draft])).values()];
}

function validLifecycle({ execution, decision }: CardRecord): boolean {
    return (
        (execution === undefined || isExecutionPhase(execution)) &&
        (decision === undefined || decision === "defer")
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

function applyLedgerWrite({ expected, next }: LedgerWrite, current: BoardLedger) {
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

function withRecordLock<T>(file: string, update: () => T): T {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const lock = `${file}.lock.sqlite`;
    allowErrno(() => closeSync(openSync(lock, "wx", 0o600)), "EEXIST");
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const database = new sqlite.DatabaseSync(lock);
    try {
        database.exec("PRAGMA busy_timeout = 1000; BEGIN IMMEDIATE");
        return update();
    } finally {
        database.close();
    }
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
        return effectiveLedger(readRecord<BoardLedger>(file)[account], imported);
    }

    function save(
        account: string,
        update: LedgerWrite,
        seed?: () => BoardLedger | undefined,
    ): LedgerReceipt {
        return withRecordLock(file, () => {
            const imported = seed?.() ?? emptyLedger();
            const accounts = readRecord<BoardLedger>(file);
            const current = effectiveLedger(accounts[account], imported);
            const next = applyLedgerWrite(update, current);
            if (!next) return { committed: false, ledger: current };
            atomicWrite(file, { ...accounts, [account]: changedLedger(next, imported) });
            return { committed: true, ledger: load(account, imported) };
        });
    }

    return { load, save };
}

export type BoardRecords = ReturnType<typeof createBoardRecords>;

function storeCard(record: CardRecord, previous?: StoredCardRecord, event?: RecordChange) {
    const { changes: _changes, ...card } = record as StoredCardRecord;
    const changes = previous?.changes ?? [];
    if (event) return { ...card, changes: [...changes, savedChange(event, card)] };
    return changes.length ? { ...card, changes } : card;
}

function validManagedCommit(previous: CardRecord | undefined, record: CardRecord) {
    const old = previous && readCardRecord(previous);
    if (record.title?.state !== undefined) return false;
    if (old?.execution && !record.execution) return false;
    if (
        record.legacyPlacement !== old?.legacyPlacement &&
        (record.legacyPlacement !== undefined || !record.execution)
    )
        return false;
    if (record.legacyPlacement !== undefined && record.manual !== old?.manual) return false;
    if (record.decision === "defer" && record.execution?.state !== "review")
        return (
            old?.decision === record.decision && isDeepStrictEqual(old.execution, record.execution)
        );
    return true;
}

function validCompatibilityCommit(previous: CardRecord | undefined, record: CardRecord) {
    const old = previous && readCardRecord(previous);
    return (
        (record.legacyPlacement === undefined || record.legacyPlacement === old?.legacyPlacement) &&
        record.decision === old?.decision &&
        isDeepStrictEqual(record.execution, old?.execution) &&
        (record.title === undefined || isDeepStrictEqual(record.title, old?.title))
    );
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
        const cards = Object.entries(saved ?? {}).map(([id, { changes: _changes, ...record }]) => [
            id,
            readCardRecord(record),
        ]);
        return { ...imported, ...Object.fromEntries(cards) };
    }

    function write(update: RecordWrite, imported: Record<string, CardRecord> = {}): void {
        if (Object.hasOwn(update.record, "state")) throw new Error("无效的会话生命周期提交");
        if (!validRecordChange(update.change, update.record) || !validLifecycle(update.record))
            throw new Error("无效的看板变更记录");
        const apply = (previous: CardRecord | undefined) => {
            const valid = managed
                ? update.change === undefined && validManagedCommit(previous, update.record)
                : validCompatibilityCommit(previous, update.record);
            if (!valid) throw new Error("无效的会话生命周期提交");
            return update.record;
        };
        if (!change(update, imported, apply, update.change))
            throw new Error("卡片已更新，请刷新后重试");
    }

    function settleTitle(
        update: TitleResolution,
        imported: Record<string, CardRecord> = {},
    ): boolean {
        return change(update, imported, (current) => settleCardTitle(current, update.failure));
    }

    function change(
        { account, id, expected }: RecordRevision,
        imported: Record<string, CardRecord>,
        apply: (current: CardRecord | undefined) => CardRecord | undefined,
        event?: RecordChange,
    ): boolean {
        return withRecordLock(file, () => {
            const accounts = read();
            const rows = ownRow(accounts, account) ?? {};
            const saved = ownRow(rows, id);
            const current = saved ?? ownRow(imported, id);
            if ((current?.version ?? 0) !== expected) return false;
            const record = apply(current);
            if (!record) return false;
            const stored = storeCard(record, saved, event);
            atomicWrite(file, { ...accounts, [account]: { ...rows, [id]: stored } });
            return true;
        });
    }
    return { account, write, settleTitle };
}
