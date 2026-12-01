import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { hostId } from "../extensions/desktop/connection.js";
import type { CardRecord } from "../extensions/records.js";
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

export interface LegacyCardRecord extends CardRecord {
    sourceHostId: string;
    hostId: string;
    threadId: string;
    displayTitle: string;
    cwd: string;
    updatedAt: number;
    followUp: boolean;
    archived: boolean;
    selectedState: LegacyColumn | null;
    selectionTurn: string | null;
    selectionUsers: string[];
    runtimeKey: string | null;
    runtimePendingKey: string | null;
    automaticState: LegacyColumn | null;
    nativeState: LegacyColumn | null;
    nativeSection: string | null;
    oldProjectId: string | null;
}

interface LegacyTurn {
    id?: unknown;
    userItems?: unknown;
    hasFinal?: unknown;
}

interface ColumnSort {
    field: "updated_at";
    direction: "asc" | "desc";
    version: number;
}

export interface LegacyPreferences {
    mode: "four" | "five" | "legacy";
    syncTitles: boolean;
    nativeSections: boolean;
    pollSeconds: number;
    runtimePollSeconds: number;
    pageSize: number;
    maxPages: number;
    historyPerPoll: number;
}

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
    columnSorts: Partial<Record<LegacyColumn, ColumnSort>>;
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

function userItems(value: unknown): string[] {
    const items = json(value);
    return Array.isArray(items)
        ? items.filter((item): item is string => typeof item === "string")
        : [];
}

function turnKey(id: unknown, items: unknown): string | undefined {
    return typeof id === "string" &&
        id &&
        Array.isArray(items) &&
        items.every((item) => typeof item === "string")
        ? JSON.stringify([id, [...items].sort()])
        : undefined;
}

function cardEvidence(
    row: OldRow,
): Pick<CardRecord, "inputKey" | "confirmedInputKey" | "previewTurnId" | "selectedAt"> {
    const { turn_json, selected_at, selection_turn, selection_users } = row;
    const turn = json(turn_json) as LegacyTurn | null;
    const inputKey = turnKey(turn?.id, turn?.userItems);
    const selectedAt = finite(selected_at);
    const confirmedInputKey = turnKey(selection_turn, json(selection_users));
    return {
        ...(inputKey ? { inputKey } : {}),
        ...(confirmedInputKey ? { confirmedInputKey } : {}),
        ...(turn?.hasFinal === true && typeof turn.id === "string"
            ? { previewTurnId: turn.id }
            : {}),
        ...(selectedAt === null ? {} : { selectedAt }),
    };
}

function readPreferences({
    legacy_mode,
    four_columns,
    native_sections,
    sync_titles,
    poll_seconds,
    runtime_poll_seconds,
    page_size,
    max_pages,
    history_per_poll,
}: OldConfig): LegacyPreferences {
    return {
        mode: legacy_mode === true ? "legacy" : four_columns === true ? "four" : "five",
        nativeSections: native_sections === true,
        syncTitles: sync_titles !== false,
        pollSeconds: positive(poll_seconds) ?? 30,
        runtimePollSeconds: positive(runtime_poll_seconds) ?? 2,
        pageSize: positive(page_size) ?? 100,
        maxPages: positive(max_pages) ?? 100,
        historyPerPoll: positive(history_per_poll) ?? 20,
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

function savedPlacement(row: OldRow, remoteCache: boolean, version: number) {
    const {
        state: cacheState,
        selected_state,
        selection_turn,
        selection_users,
        automatic_state,
        native_state,
        native_section,
        native_revision,
    } = row;
    const selection = state(remoteCache ? cacheState : selected_state);
    const manual = remoteCache ? version > 0 : selection !== null;
    return {
        manual,
        selectedState: manual ? selection : null,
        selectionTurn: text(selection_turn),
        selectionUsers: userItems(selection_users),
        automaticState: state(automatic_state),
        nativeState: state(native_state),
        nativeSection: text(native_section ?? native_revision),
    };
}

function representCard(
    scope: Scope,
    row: OldRow,
    threadId: string,
    remoteCache: boolean,
): LegacyCardRecord {
    const {
        version: rawVersion,
        automatic_reason,
        runtime_key,
        runtime_pending_key,
        title,
        cwd,
        updated_at,
        note,
        input_version,
        input_revision,
        needs_review,
        archived,
        project_id,
    } = row;
    const version = count(rawVersion);
    const reason = text(automatic_reason);
    const phaseKey = text(runtime_key);
    const pendingPhaseKey = text(runtime_pending_key);
    return {
        ...scope,
        ...cardEvidence(row),
        ...(reason ? { reason } : {}),
        ...(phaseKey ? { phaseKey } : {}),
        ...(pendingPhaseKey ? { pendingPhaseKey } : {}),
        threadId,
        displayTitle: text(title) ?? "",
        cwd: text(cwd) ?? "",
        updatedAt: count(updated_at),
        note: text(note) ?? "",
        version,
        inputVersion: count(remoteCache ? input_version : input_revision),
        ...savedPlacement(row, remoteCache, version),
        runtimeKey: phaseKey,
        runtimePendingKey: pendingPhaseKey,
        followUp: needs_review === 1,
        archived: archived === 1,
        oldProjectId: text(project_id),
    };
}

function scopeFor(
    bindings: LegacyAccountBinding["hosts"],
    sourceHostId: string,
): Scope | undefined {
    const target = Object.hasOwn(bindings, sourceHostId) ? bindings[sourceHostId] : undefined;
    return target ? { sourceHostId, hostId: target } : undefined;
}

function remoteSidecar(migration: LegacyMigration, directory: string): string | undefined {
    const file = `remote-hosts/${directory}/source.json`;
    if (!migration.receipt.files.some(({ name }) => name === file)) return undefined;
    try {
        const source = JSON.parse(
            readRegular(join(migration.directory, file)).toString("utf8"),
        ) as { hostId?: unknown };
        const host = text(source?.hostId);
        if (host && createHash("sha256").update(host).digest("hex") === directory) return host;
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }
    return undefined;
}

function oldCardId(record: LegacyCardRecord): string {
    return record.hostId === "local"
        ? record.threadId
        : JSON.stringify([record.hostId, record.threadId]);
}

function addCard(
    board: MigratedBoard,
    record: LegacyCardRecord,
    history: LegacyCardChange[] | undefined,
): void {
    const id = oldCardId(record);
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
        const value = json(settings[`column_sort:${label}`]) as Partial<ColumnSort> | null;
        return value?.field === "updated_at" &&
            (value.direction === "asc" || value.direction === "desc") &&
            validInteger(value.version)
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
    if (!migration.receipt.files.some(({ name }) => name === relative)) return;
    const database = new DatabaseSync(join(migration.directory, relative), { readOnly: true });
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
        const record = representCard(scope, row, id, false);
        const { state: rawState, version, error: rawError }: OldRow = titleJobs.get(id) ?? {};
        const jobState = state(rawState);
        if (jobState && version === record.version) {
            const error = text(rawError);
            record.title = {
                state: jobState === "to_archive" ? "review" : jobState,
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
        accountKey: JSON.stringify([binding.accountId, binding.userId]),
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
