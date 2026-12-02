import { join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { encodeTurnInput } from "../extensions/activity.js";
import { type SortPreference, supportsColumnSort } from "../extensions/column-sort.js";
import { accountKey, encodeCardId, hostId } from "../extensions/desktop/identity.js";
import { type BoardMode, migratedState } from "../extensions/placement.js";
import type { CardRecord } from "../extensions/records.js";
import { sha256 } from "../installer/file-hash.js";
import { databaseName } from "./database.js";
import { readRegular } from "./files.js";
import { type LegacyMigration, readLegacyMigration, verifyLegacyMigration } from "./legacy.js";

export type OldRow = Record<string, SQLOutputValue>;
const states = ["unknown", "in_progress", "review", "blocked", "to_archive", "completed"] as const;
type LegacyColumn = (typeof states)[number];

export interface LegacyAccountBinding {
    accountId: string;
    userId: string;
    hosts: Readonly<Record<string, string>>;
}

export type LegacyCardRecord = CardRecord & ReturnType<typeof representCard>;

interface LegacyTurn {
    id?: unknown;
    userItems?: unknown;
    hasFinal?: unknown;
}

export type LegacyPreferences = ReturnType<typeof readPreferences>;

export interface LegacyImportDatabase {
    sourceHostId: string;
    hostId: string;
    settings: Record<string, string>;
    projects: OldRow[];
    titleUpdates: OldRow[];
    archiveBatches: OldRow[];
    archiveItems: OldRow[];
}

export interface LegacyCardChange {
    changedAt: number;
    state: string | null;
    note: string;
    source: { database: string; sequence: number };
}

export interface MigratedBoard {
    migrationId: string;
    accountKey: string;
    preferences: LegacyPreferences;
    cards: Record<string, LegacyCardRecord>;
    changes: Record<string, LegacyCardChange[]>;
    columnSorts: Partial<Record<LegacyColumn, SortPreference>>;
    databases: LegacyImportDatabase[];
    unboundHostDirectories: string[];
}

type OldConfig = Record<string, unknown>;

interface Scope {
    sourceHostId: string;
    hostId: string;
}

function validInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function count(value: unknown): number {
    return validInteger(value) ? value : 0;
}

function positive(value: unknown): number | null {
    return validInteger(value) && value > 0 ? value : null;
}

function finite(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
    return typeof value === "string" ? value : null;
}

function state(value: unknown): LegacyColumn | null {
    return states.find((label) => label === value) ?? null;
}

function json(value: unknown): unknown {
    return typeof value === "string" ? JSON.parse(value) : null;
}

function turnKey(id: unknown, items: unknown): string | undefined {
    return typeof id === "string" &&
        id &&
        Array.isArray(items) &&
        items.every((item) => typeof item === "string")
        ? encodeTurnInput(id, items)
        : undefined;
}

function cardEvidence(row: OldRow, turn: LegacyTurn | null, selectionUsers: unknown) {
    const { selected_at, selection_turn } = row;
    const inputKey = turnKey(turn?.id, turn?.userItems);
    const selectedAt = finite(selected_at);
    const confirmedInputKey = turnKey(selection_turn, selectionUsers);
    return {
        ...(inputKey ? { inputKey } : {}),
        ...(confirmedInputKey ? { confirmedInputKey } : {}),
        ...(turn?.hasFinal === true && typeof turn.id === "string"
            ? { previewTurnId: turn.id }
            : {}),
        ...(selectedAt === null ? {} : { selectedAt }),
    };
}

function readPreferences(config: OldConfig) {
    const setting = (name: string) => config[name];
    const mode: BoardMode =
        setting("legacy_mode") === true
            ? "legacy"
            : setting("four_columns") === true
              ? "four"
              : "five";
    return {
        mode,
        syncTitles: setting("sync_titles") !== false,
        pageSize: positive(setting("page_size")) ?? 100,
        maxPages: positive(setting("max_pages")) ?? 100,
        historyPerPoll: positive(setting("history_per_poll")) ?? 20,
    };
}

const tables = [
    "sessions",
    "remote_sessions",
    "changes",
    "settings",
    "remote_projects",
    "title_updates",
    "archive_batches",
    "archive_batch_items",
] as const;
type OldTable = (typeof tables)[number];

type OldDatabase = ReturnType<typeof readLegacyTables>;

function readLegacyTables(database: DatabaseSync, relative: string) {
    function rows(table: OldTable): OldRow[] {
        const found = database
            .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
            .get(table);
        if (!found) return [];
        const select =
            table === "changes"
                ? "rowid AS source_sequence, * FROM changes ORDER BY rowid"
                : `* FROM ${table}`;
        return database.prepare(`SELECT ${select}`).all();
    }

    function changeHistory(): Map<string, LegacyCardChange[]> {
        const history = new Map<string, LegacyCardChange[]>();
        for (const row of rows("changes")) {
            const { thread_id, changed_at, note: rawNote, source_sequence, state } = row;
            const id = text(thread_id);
            const changedAt = finite(changed_at);
            const note = text(rawNote);
            if (!id || changedAt === null || note === null || !validInteger(source_sequence))
                continue;
            const changes = history.get(id) ?? [];
            changes.push({
                changedAt,
                state: text(state),
                note,
                source: { database: relative, sequence: source_sequence },
            });
            history.set(id, changes);
        }
        return history;
    }
    return { rows, changeHistory };
}

function representCard(scope: Scope, row: OldRow, threadId: string, remoteCache: boolean) {
    const column = (name: string) => row[name];
    const version = count(column("version"));
    const reason = text(column("automatic_reason"));
    const phaseKey = text(column("runtime_key"));
    const pendingPhaseKey = text(column("runtime_pending_key"));
    const turn = json(column("turn_json")) as LegacyTurn | null;
    const selectionUsers = json(column("selection_users"));
    const selection = state(column(remoteCache ? "state" : "selected_state"));
    const manual = remoteCache ? version > 0 : selection !== null;
    return {
        ...scope,
        ...cardEvidence(row, turn, selectionUsers),
        ...(reason ? { reason } : {}),
        ...(phaseKey ? { phaseKey } : {}),
        ...(pendingPhaseKey ? { pendingPhaseKey } : {}),
        threadId,
        displayTitle: text(column("title")) ?? "",
        cwd: text(column("cwd")) ?? "",
        updatedAt: count(column("updated_at")),
        note: text(column("note")) ?? "",
        version,
        inputVersion: count(column(remoteCache ? "input_version" : "input_revision")),
        manual,
        selectedState: manual ? selection : null,
        selectionTurn: text(column("selection_turn")),
        selectionUsers: Array.isArray(selectionUsers)
            ? selectionUsers.filter((item): item is string => typeof item === "string")
            : [],
        automaticState: state(column("automatic_state")),
        nativeState: state(column("native_state")),
        nativeSection: text(column("native_section") ?? column("native_revision")),
        runtimeKey: phaseKey,
        runtimePendingKey: pendingPhaseKey,
        followUp: column("needs_review") === 1,
        archived: column("archived") === 1,
        oldProjectId: text(column("project_id")),
    };
}

function scopeFor(
    bindings: LegacyAccountBinding["hosts"],
    sourceHostId: string,
): Scope | undefined {
    const target = Object.hasOwn(bindings, sourceHostId) ? bindings[sourceHostId] : undefined;
    return target ? { sourceHostId, hostId: target } : undefined;
}

function receiptedPath({ directory, receipt }: LegacyMigration, name: string) {
    return receipt.files.some((file) => file.name === name) ? join(directory, name) : undefined;
}

function remoteSidecar(migration: LegacyMigration, directory: string): string | undefined {
    const file = receiptedPath(migration, `remote-hosts/${directory}/source.json`);
    if (!file) return;
    try {
        const source = JSON.parse(readRegular(file).toString("utf8")) as { hostId?: unknown };
        const host = text(source?.hostId);
        if (host && sha256(host) === directory) return host;
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }
    return undefined;
}

function addCard(
    board: MigratedBoard,
    record: LegacyCardRecord,
    history: LegacyCardChange[] | undefined,
): void {
    const id = encodeCardId(record.hostId, record.threadId);
    board.cards[id] = record;
    if (!history?.length) return;
    const existing = board.changes[id];
    board.changes[id] = existing ? [...existing, ...history].sort(changeOrder) : history;
}

function changeOrder(left: LegacyCardChange, right: LegacyCardChange): number {
    const leftDatabase = left.source.database;
    const rightDatabase = right.source.database;
    if (leftDatabase === rightDatabase) return left.source.sequence - right.source.sequence;
    if (leftDatabase === databaseName) return -1;
    if (rightDatabase === databaseName) return 1;
    return leftDatabase.localeCompare(rightDatabase);
}

function readSettings(database: OldDatabase): Record<string, string> {
    return Object.fromEntries(
        database.rows("settings").flatMap(({ key: rawKey, value: rawValue }) => {
            const key = text(rawKey);
            const value = text(rawValue);
            return key === null || value === null ? [] : [[key, value]];
        }),
    );
}

function readSorts(settings: Record<string, string>): MigratedBoard["columnSorts"] {
    const entries = states.flatMap((label) => {
        const value = json(settings[`column_sort:${label}`]) as Partial<SortPreference> | null;
        return supportsColumnSort(value?.field, value?.direction) && validInteger(value?.version)
            ? [[label, value]]
            : [];
    });
    return Object.fromEntries(entries);
}

function readDatabase(
    migration: LegacyMigration,
    relative: string,
    action: (db: OldDatabase) => void,
): void {
    const file = receiptedPath(migration, relative);
    if (!file) return;
    const database = new DatabaseSync(file, { readOnly: true });
    try {
        database.exec("PRAGMA trusted_schema=OFF");
        action(readLegacyTables(database, relative));
    } finally {
        database.close();
    }
}

function readBoundDatabase(
    database: OldDatabase,
    scope: Scope,
    board: MigratedBoard,
    history = database.changeHistory(),
) {
    const settings = readSettings(database);
    const titleUpdates = database.rows("title_updates");
    const titleJobs = new Map(
        titleUpdates.flatMap((row) => {
            const { thread_id } = row;
            return typeof thread_id === "string" ? ([[thread_id, row]] as const) : [];
        }),
    );
    board.databases.push({
        ...scope,
        settings,
        projects: database.rows("remote_projects"),
        titleUpdates,
        archiveBatches: database.rows("archive_batches"),
        archiveItems: database.rows("archive_batch_items"),
    });
    for (const row of database.rows("sessions")) {
        const { id: rawId } = row;
        const id = text(rawId);
        if (!id) throw new Error("旧会话没有会话 ID");
        const record: LegacyCardRecord = representCard(scope, row, id, false);
        const { state: rawState, version, error: rawError }: OldRow = titleJobs.get(id) ?? {};
        const jobState = state(rawState);
        if (jobState && version === record.version) {
            const error = text(rawError);
            record.title = {
                state: migratedState(jobState),
                ...(error ? { error } : {}),
            };
        }
        addCard(board, record, history.get(id));
    }
    return settings;
}

function readRootDatabase(
    database: OldDatabase,
    { host_id }: OldConfig,
    binding: LegacyAccountBinding,
    board: MigratedBoard,
) {
    const scope = scopeFor(binding.hosts, text(host_id) ?? "local");
    const history = database.changeHistory();
    if (scope) board.columnSorts = readSorts(readBoundDatabase(database, scope, board, history));
    for (const row of database.rows("remote_sessions")) {
        const { host_id, thread_id, id: rawId } = row;
        const source = text(host_id);
        const id = text(thread_id);
        const remote = source && scopeFor(binding.hosts, source);
        if (!id || !remote) continue;
        const record = representCard(remote, row, id, true);
        addCard(board, record, history.get(text(rawId) ?? ""));
    }
}

export function assertBinding(binding: LegacyAccountBinding): void {
    if (!binding.accountId.trim() || !binding.userId.trim())
        throw new Error("迁移需要明确的 Codex 账号绑定");
    const destinations = new Set<string>();
    for (const [source, destination] of Object.entries(binding.hosts)) {
        if (
            !source.trim() ||
            !hostId(destination) ||
            destinations.has(destination) ||
            (source === "local") !== (destination === "local")
        ) {
            throw new Error("迁移主机绑定必须一对一，本机只允许绑定本机");
        }
        destinations.add(destination);
    }
}

export function readMigratedBoard(
    destination: string,
    binding: LegacyAccountBinding,
): MigratedBoard {
    assertBinding(binding);
    const migration = readLegacyMigration(destination);
    verifyLegacyMigration(migration);
    const config = JSON.parse(
        readRegular(join(migration.directory, "config.json")).toString("utf8"),
    ) as OldConfig;
    const board: MigratedBoard = {
        migrationId: migration.receipt.id,
        accountKey: accountKey(binding),
        preferences: readPreferences(config),
        cards: Object.create(null),
        changes: Object.create(null),
        columnSorts: {},
        databases: [],
        unboundHostDirectories: [],
    };
    readDatabase(migration, databaseName, (database) =>
        readRootDatabase(database, config, binding, board),
    );
    for (const directory of migration.receipt.remoteHosts) {
        const source = remoteSidecar(migration, directory);
        const scope = source && scopeFor(binding.hosts, source);
        if (!scope) {
            board.unboundHostDirectories.push(directory);
            continue;
        }
        readDatabase(migration, `remote-hosts/${directory}/${databaseName}`, (database) => {
            readBoundDatabase(database, scope, board);
        });
    }
    return board;
}
