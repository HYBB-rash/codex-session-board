import * as fs from "node:fs";
import * as path from "node:path";
import type { BoardLedger } from "../../extensions/archive.js";
import type { ProjectJournal } from "../../extensions/project-management-types.js";
import {
    createBoardLedgers,
    createBoardRecords,
    createCardCache,
    createProjectJournals,
    type PhaseIntent,
    type RecordWrite,
    startTitleEpoch,
    type TitleResolution,
} from "../../extensions/records.js";
import { createLegacyBoardRuntime } from "../../migration/runtime.js";

function isFields<T extends object>(value: unknown): value is T {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return isFields<Record<string, unknown>>(value);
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

export function boardStorageChannels(directory: string) {
    const records = createBoardRecords(path.join(directory, "records.json"));
    const ledgers = createBoardLedgers(path.join(directory, "ledger.json"));
    const projects = createProjectJournals(path.join(directory, "project-journal.json"));
    const titleEpochFile = path.join(directory, "title-activation.json");
    const legacy = createLegacyBoardRuntime(directory);
    const importedCards = (account: string) => legacy.forAccount(account)?.board.cards;

    function ledger(account: string, value?: unknown): unknown {
        const imported = legacy.forAccount(account)?.ledger;
        if (value === undefined) return ledgers.load(account, imported);
        if (
            !isFields<BoardLedger>(value) ||
            !Array.isArray(value.batches) ||
            !isRecord(value.columnSorts)
        )
            throw new Error("Invalid board ledger");
        ledgers.save(account, value, imported);
        return null;
    }

    function config(account: string): unknown {
        const file = path.join(directory, "config.json");
        return legacy.settings(account, fs.existsSync(file) ? readJson(file) : undefined);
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

    function titleEpoch(account: string): number {
        return startTitleEpoch(titleEpochFile, account, legacy.titleEpoch(account));
    }

    function phaseIntent(value: unknown): unknown {
        if (!isRevision<PhaseIntent>(value) || typeof value.phaseKey !== "string")
            throw new Error("Invalid board phase intent");
        return records.preparePhase(value, importedCards(value.account));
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

    const shared = {
        "task-cache": cardCache(path.join(directory, "task-cache.json"), "Invalid task cache"),
        "board-ledger": byAccount(ledger),
        "board-config": byAccount(config),
        "board-title-epoch": byAccount(titleEpoch),
        "board-phase-intent": phaseIntent,
        "board-records": record,
        "board-title-result": titleResult,
    };
    return {
        official: shared,
        desktop: {
            ...shared,
            "todo-cache": cardCache(path.join(directory, "todo-cache.json"), "Invalid TODO cache"),
            "board-project-journal": byAccount(projectJournal),
        },
    };
}
