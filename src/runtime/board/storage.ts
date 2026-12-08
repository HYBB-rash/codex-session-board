import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { BoardLedger, LedgerWrite } from "../../extensions/ledger.js";
import type { ProjectJournal } from "../../extensions/project-management-types.js";
import {
    atomicWrite,
    createBoardLedgers,
    createBoardRecords,
    createCardCache,
    createProjectJournals,
    type RecordWrite,
    type TitleResolution,
} from "../../extensions/records.js";
import { withCloudWorkspace } from "../../extensions/settings.js";
import { createLegacyBoardRuntime } from "../../migration/runtime.js";
import { isRecord } from "../../object.js";

function isFields<T extends object>(value: unknown): value is T {
    return isRecord(value);
}

function isRevision<T extends Pick<RecordWrite, "account" | "id" | "expected">>(
    value: unknown,
): value is T {
    return (
        isFields<T>(value) &&
        typeof value.account === "string" &&
        typeof value.id === "string" &&
        Number.isSafeInteger(value.expected)
    );
}

function readJson(filePath: string): unknown {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
}

export const cloudWorkspaceScope = (account: string) =>
    createHash("sha256").update(account).digest("hex");

function cloudWorkspaceFile(directory: string, scope: string) {
    if (!/^[\da-f]{64}$/.test(scope)) throw new Error("无效的云端工作区");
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

function byAccount(handle: (account: string, value?: unknown) => unknown) {
    return (account: unknown, value?: unknown) => {
        if (typeof account !== "string") throw new Error("enhancer IPC rejected");
        return handle(account, value);
    };
}

function cardCache(file: string, error: string) {
    const cache = createCardCache<unknown>(file);
    return byAccount((account, cards): unknown => {
        if (cards === undefined) return cache.read(account);
        if (!Array.isArray(cards)) throw new Error(error);
        cache.save(account, cards);
        return undefined;
    });
}

export function boardStorageChannels(
    directory: string,
    surface: "desktop" | "official",
    cloudRecordsChanged?: () => void,
) {
    const projectStorage = surface === "desktop" || process.platform === "linux";
    const records = createBoardRecords(path.join(directory, "records.json"));
    const cloudRecords = createBoardRecords(path.join(directory, "cloud-records.json"));
    const ledgers = createBoardLedgers(path.join(directory, "ledger.json"));
    const projects = createProjectJournals(path.join(directory, "project-journal.json"));
    const legacy = createLegacyBoardRuntime(directory);
    const importedCards = (account: string) => legacy.forAccount(account)?.board.cards;

    function ledger(account: string, value?: unknown): unknown {
        const imported = () => legacy.forAccount(account)?.ledger;
        if (value === undefined) return ledgers.load(account, imported());
        if (!isFields<LedgerWrite>(value) || !isLedger(value.expected) || !isLedger(value.next))
            throw new Error("Invalid board ledger");
        if (require.main !== module && !process.getBuiltinModule("node:sqlite"))
            return JSON.parse(
                execFileSync(process.execPath, ["--experimental-sqlite", __filename, directory], {
                    input: JSON.stringify([account, value]),
                    encoding: "utf8",
                    maxBuffer: Infinity,
                    windowsHide: true,
                    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
                }),
            ) as unknown;
        return ledgers.save(account, value, imported);
    }

    function config(account: string): unknown {
        const file = path.join(directory, "config.json");
        const settings = legacy.settings(account, fs.existsSync(file) ? readJson(file) : undefined);
        const configured =
            surface === "official" && process.platform === "darwin"
                ? { taskSidebar: true, recentResults: true, ...settings }
                : settings;
        const scope = cloudWorkspaceScope(account);
        const preference = cloudWorkspaceFile(directory, scope);
        if (!fs.existsSync(preference)) return configured;
        const enabled = readJson(preference);
        if (typeof enabled !== "boolean") throw new Error("云端工作区配置无效");
        return withCloudWorkspace(configured, scope, enabled);
    }

    function projectJournal(account: string, value?: unknown): ProjectJournal | null {
        if (value === undefined) return projects.load(account);
        if (
            !isFields<ProjectJournal>(value) ||
            !Number.isSafeInteger(value.revision) ||
            !Array.isArray(value.bindings) ||
            !Array.isArray(value.intents)
        )
            throw new Error("Invalid board project journal");
        projects.save(account, value);
        return null;
    }

    function record(value: unknown): unknown {
        if (typeof value === "string") return legacy.loadRecords(value, records);
        if (
            !isRevision<RecordWrite>(value) ||
            typeof value.record?.note !== "string" ||
            value.record.version !== value.expected + 1
        )
            throw new Error("Invalid board record");
        records.write(value, importedCards(value.account));
        return null;
    }

    function titleResult(value: unknown): unknown {
        if (
            !isRevision<TitleResolution>(value) ||
            (value.failure !== undefined && typeof value.failure !== "string")
        )
            throw new Error("Invalid board title result");
        return records.settleTitle(value, importedCards(value.account));
    }

    function cloudRecord(value: unknown): unknown {
        if (typeof value === "string" && /^[\da-f]{64}$/.test(value))
            return cloudRecords.account(value);
        if (
            !isRevision<RecordWrite>(value) ||
            !/^[\da-f]{64}$/.test(value.account) ||
            typeof value.record?.note !== "string" ||
            value.record.version !== value.expected + 1
        )
            throw new Error("Invalid cloud board record");
        cloudRecords.write(value);
        cloudRecordsChanged?.();
        return null;
    }

    const channels = {
        "task-cache": cardCache(path.join(directory, "task-cache.json"), "Invalid task cache"),
        "board-ledger": byAccount(ledger),
        "board-config": byAccount(config),
        "board-records": record,
        "board-title-result": titleResult,
        "todo-cache": cardCache(path.join(directory, "todo-cache.json"), "Invalid TODO cache"),
        ...(projectStorage && {
            "board-project-journal": byAccount(projectJournal),
        }),
        "cloud-board-records": cloudRecord,
    };
    return new Map(Object.entries(channels).map(([name, run]) => [`codex-enhancer:${name}`, run]));
}

if (require.main === module) {
    const [account, update] = JSON.parse(fs.readFileSync(0, "utf8")) as [string, LedgerWrite];
    const channels = boardStorageChannels(process.argv[2] as string, "official");
    const ledger = channels.get("codex-enhancer:board-ledger");
    process.stdout.write(JSON.stringify(ledger?.(account, update)));
}
