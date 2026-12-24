import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ArchiveSettlement } from "../../../extensions/archive.js";
import { accountKey, cloudThreadId, isUuid } from "../../../extensions/desktop/identity.js";
import { boardDesktopAccount } from "../../../extensions/desktop/main.js";
import { createIndexGate } from "../../../extensions/history-index.js";
import type { BoardLedger, LedgerWrite } from "../../../extensions/ledger.js";
import type { ProjectJournal } from "../../../extensions/project-management-types.js";
import {
    createBoardLedgers,
    createBoardRecords,
    createCardCache,
    createProjectJournals,
    type RecordWrite,
} from "../../../extensions/records.js";
import { type BoardSettings, withCloudWorkspace } from "../../../extensions/settings.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { serviceHostIssue } from "../../../i18n/wire/serviceHost.js";
import { storageIssue } from "../../../i18n/wire/storage.js";
import {
    allowErrno,
    atomicWrite,
    withTemporaryDirectorySync,
    writePrivateFile,
} from "../../../installer/system-files.js";
import { createLegacyBoardRuntime } from "../../../migration/runtime.js";
import { hasRetiredMetadata, readCachedCard } from "../../../migration/session-placement.js";
import { isRecord, object } from "../../../object.js";
import { runBoardStorageWrite } from "./storage-worker.js";

function isFields<T extends object>(value: unknown): value is T {
    return isRecord(value);
}

function isRecordWrite(value: unknown): value is RecordWrite {
    return (
        isFields<RecordWrite>(value) &&
        typeof value.account === "string" &&
        typeof value.id === "string" &&
        Number.isSafeInteger(value.expected) &&
        typeof value.record?.note === "string" &&
        value.record.version === value.expected + 1
    );
}

function readJson(filePath: string): unknown {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
}

export const cloudWorkspaceScope = (account: string) =>
    createHash("sha256").update(account).digest("hex");

function cloudWorkspaceFile(directory: string, scope: string) {
    if (!/^[\da-f]{64}$/.test(scope)) throw new Error(cloudIssue.invalidWorkspace);
    return path.join(directory, "cloud-workspaces", `${scope}.json`);
}

export function saveCloudWorkspace(directory: string, scope: string, enabled: boolean) {
    atomicWrite(cloudWorkspaceFile(directory, scope), enabled);
}

function isLedger(value: unknown): value is BoardLedger {
    return (
        isFields<BoardLedger>(value) && Array.isArray(value.batches) && isFields(value.columnSorts)
    );
}

function isSettlement(value: unknown): value is ArchiveSettlement {
    if (!isFields<ArchiveSettlement>(value)) return false;
    if (value.kind === "restore") return typeof value.id === "string" && isUuid(value.attemptId);
    return (
        value.kind === "archive" &&
        isUuid(value.batchId) &&
        isRecord(value.pending) &&
        typeof value.pending.id === "string" &&
        (value.status === "newInput" || value.status === "rejected") &&
        typeof value.reason === "string"
    );
}

function byAccount(handle: (account: string, value?: unknown) => unknown) {
    return (account: unknown, value?: unknown) => {
        if (typeof account !== "string") throw new Error(storageIssue.ipc);
        return handle(account, value);
    };
}

function cardCache(file: string, error: string) {
    const cache = createCardCache<unknown>(file);
    return byAccount((account, cards): unknown => {
        if (cards === undefined) return cache.read(account).map(readCachedCard);
        if (!Array.isArray(cards) || cards.some(hasRetiredMetadata)) throw new Error(error);
        cache.save(account, cards);
        return undefined;
    });
}

function initializeBoardStorage(directory: string): void {
    const exists = () => fs.lstatSync(directory, { throwIfNoEntry: false }) !== undefined;
    if (exists()) return;
    const parent = path.dirname(directory);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    withTemporaryDirectorySync(path.join(parent, ".board-initializing-"), (staging) => {
        const staged = path.join(staging, "session-board");
        fs.mkdirSync(staged, { mode: 0o700 });
        const config = { taskState: "host" } satisfies Pick<BoardSettings, "taskState">;
        writePrivateFile(path.join(staged, "config.json"), JSON.stringify(config));
        if (!exists()) allowErrno(() => fs.renameSync(staged, directory), "EEXIST", "ENOTEMPTY");
    });
}

export function boardStorageChannels(
    directory: string,
    surface: "desktop" | "official",
    cloudRecordsChanged?: () => void,
) {
    initializeBoardStorage(directory);
    const records = createBoardRecords(path.join(directory, "records.json"));
    const cloudRecords = createBoardRecords(path.join(directory, "cloud-records.json"), true);
    const ledgers = createBoardLedgers(path.join(directory, "ledger.json"));
    const projects = createProjectJournals(path.join(directory, "project-journal.json"));
    const legacy = createLegacyBoardRuntime(directory);

    function withSqlite(channel: string, args: unknown[], run: () => unknown): unknown {
        return runBoardStorageWrite([__filename, directory, surface], [channel, args], run);
    }

    function ledger(account: string, value?: unknown): unknown {
        const imported = () => legacy.forAccount(account)?.ledger;
        if (value === undefined) return ledgers.load(account, imported());
        if (!isFields<LedgerWrite>(value) || !isLedger(value.expected) || !isLedger(value.next))
            throw new Error(storageIssue.ledger);
        return withSqlite("board-ledger", [account, value], () =>
            ledgers.save(account, value, imported),
        );
    }

    function settleLedger(account: string, value: unknown): unknown {
        if (!isSettlement(value)) throw new Error(storageIssue.settlement);
        return withSqlite("board-ledger-settlement", [account, value], () => {
            ledgers.settle(account, value, () => legacy.forAccount(account)?.ledger);
            return null;
        });
    }

    function config(account: string): unknown {
        const file = path.join(directory, "config.json");
        const settings = legacy.settings(account, fs.existsSync(file) ? readJson(file) : undefined);
        const configured =
            surface === "official" && process.platform === "darwin"
                ? { recentResults: true, ...settings }
                : settings;
        const scope = cloudWorkspaceScope(account);
        const preference = cloudWorkspaceFile(directory, scope);
        if (!fs.existsSync(preference)) return configured;
        const enabled = readJson(preference);
        if (typeof enabled !== "boolean") throw new Error(storageIssue.workspace);
        return withCloudWorkspace(configured, scope, enabled);
    }

    function projectJournal(account: string, value?: unknown): unknown {
        if (value === undefined) return projects.load(account);
        if (
            !isFields<ProjectJournal>(value) ||
            !Number.isSafeInteger(value.revision) ||
            !Array.isArray(value.bindings) ||
            !Array.isArray(value.intents)
        )
            throw new Error(storageIssue.journal);
        return withSqlite("board-project-journal", [account, value], () => {
            projects.save(account, value);
            return null;
        });
    }

    function record(value: unknown): unknown {
        if (typeof value === "string") return legacy.loadRecords(value, records.account);
        throw new Error(storageIssue.legacy);
    }

    function saveObservations(value: unknown[]) {
        const [scope, observations] = value;
        if (
            typeof scope !== "string" ||
            !/^[\da-f]{64}$/.test(scope) ||
            !Array.isArray(observations)
        )
            throw Error(storageIssue.observations);
        const count = withSqlite("cloud-board-records", [value], () =>
            cloudRecords.observeBatch(scope, observations),
        );
        if (count) cloudRecordsChanged?.();
        return count;
    }

    function cloudRecord(value: unknown): unknown {
        if (Array.isArray(value)) return saveObservations(value);
        if (typeof value === "string" && /^[\da-f]{64}$/.test(value)) {
            const records = cloudRecords.account(value);
            for (const id of Object.keys(records)) {
                if (!cloudThreadId(value, id)) delete records[id];
            }
            return records;
        }
        if (
            !isRecordWrite(value) ||
            !/^[\da-f]{64}$/.test(value.account) ||
            !cloudThreadId(value.account, value.id)
        )
            throw new Error(storageIssue.cloudRecord);
        withSqlite("cloud-board-records", [value], () => {
            cloudRecords.write(value);
            return null;
        });
        cloudRecordsChanged?.();
        return null;
    }

    const channels = {
        "history-index": byAccount(createIndexGate()),
        "task-cache": cardCache(path.join(directory, "task-cache.json"), storageIssue.cache),
        "board-ledger": byAccount(ledger),
        "board-ledger-settlement": byAccount(settleLedger),
        "board-config": byAccount(config),
        "board-records": record,
        "board-project-journal": byAccount(projectJournal),
        "cloud-board-records": cloudRecord,
    };
    return new Map(Object.entries(channels).map(([name, run]) => [`codex-enhancer:${name}`, run]));
}

type Execute = (script: string) => Promise<unknown>;

export function boardStorageForWindow(
    storage: ReturnType<typeof boardStorageChannels>,
    cloudRecords: (
        input: unknown,
        execute: Execute,
        store: (input: unknown) => unknown,
        document?: object,
    ) => Promise<unknown>,
) {
    return new Map(
        [...storage].map(([channel, store]) => [
            channel,
            async (execute: Execute, first: unknown, second?: unknown, document?: object) => {
                if (channel === "codex-enhancer:cloud-board-records")
                    return cloudRecords(first, execute, store, document);
                if (channel !== "codex-enhancer:board-ledger-settlement") {
                    const owner = await boardDesktopAccount(execute, storageIssue.account);
                    const account =
                        typeof first === "string" ? first : object<"account">(first)?.account;
                    if (accountKey(owner) !== account) throw new Error(serviceHostIssue.account);
                }
                return store(first, second);
            },
        ]),
    );
}

if (require.main === module) {
    const [channel, [first, second]] = JSON.parse(fs.readFileSync(0, "utf8")) as [
        string,
        [unknown, unknown?],
    ];
    const surface = process.argv[3] === "desktop" ? "desktop" : "official";
    const channels = boardStorageChannels(process.argv[2] as string, surface);
    const run = channels.get(`codex-enhancer:${channel}`);
    if (!run || !process.getBuiltinModule("node:sqlite")) throw new Error(storageIssue.worker);
    process.stdout.write(JSON.stringify(run(first, second)));
}
