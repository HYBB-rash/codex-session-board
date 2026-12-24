import { createRequire } from "node:module";
import { join } from "node:path";
import { accountKey, hostId, isThreadId, localHostId } from "../extensions/desktop/identity.js";
import type { BoardLedger } from "../extensions/ledger.js";
import { migratedState } from "../extensions/placement.js";
import type { CardRecord } from "../extensions/session-record.js";
import { type BoardSettings, readSettings } from "../extensions/settings.js";
import { migrationIssue } from "../i18n/wire/migration.js";
import { readRegular, regularFile } from "./files.js";
import { projectLedger } from "./ledger.js";
import type { LegacyAccountBinding, MigratedBoard } from "./projection.js";

const requireHere = createRequire(__filename);

export type LegacyCachedCard = ReturnType<typeof projectCachedCards>[number];
export type LoadedBoardRecords = ReturnType<
    ReturnType<typeof createLegacyBoardRuntime>["loadRecords"]
>;

interface Import {
    board: MigratedBoard;
    ledger: BoardLedger;
    cachedCards: LegacyCachedCard[];
}

interface CachedImport extends Import {
    identity: string;
}

function bindingOf(contents: string): LegacyAccountBinding {
    const binding = JSON.parse(contents) as Partial<LegacyAccountBinding> | null;
    if (
        !binding ||
        typeof binding.accountId !== "string" ||
        !binding.accountId.trim() ||
        typeof binding.userId !== "string" ||
        !binding.userId.trim() ||
        !binding.hosts ||
        typeof binding.hosts !== "object" ||
        Array.isArray(binding.hosts) ||
        Object.values(binding.hosts).some((host) => typeof host !== "string")
    ) {
        throw new Error(migrationIssue.binding);
    }
    return {
        accountId: binding.accountId,
        userId: binding.userId,
        hosts: binding.hosts,
    };
}

function projectCachedCards(board: MigratedBoard) {
    return Object.values(board.cards).flatMap((record) => {
        const host = hostId(record.hostId);
        if (!host || host === localHostId || !isThreadId(record.threadId)) return [];
        const previousState = record.nativeState ?? record.selectedState ?? record.automaticState;
        return [
            {
                hostId: host,
                threadId: record.threadId,
                title: record.displayTitle,
                cwd: record.cwd,
                updatedAt: record.updatedAt,
                state: migratedState(previousState),
                ...(previousState === "to_archive" && { legacyArchivePlacement: true }),
                archived: record.archived,
                followUp: record.followUp,
            },
        ];
    });
}

function historicalSettings(preferences: MigratedBoard["preferences"] | undefined) {
    if (!preferences) return;
    const { mode: _mode, ...settings } = preferences;
    return settings;
}

export function createLegacyBoardRuntime(directory: string) {
    let cached: CachedImport | undefined;

    function forAccount(account: string): Import | undefined {
        const bindingFile = join(directory, "legacy-binding.json");
        if (!regularFile(bindingFile)) return undefined;
        const bytes = readRegular(bindingFile).toString("utf8");
        const binding = bindingOf(bytes);
        if (account !== accountKey(binding)) return undefined;
        const destination = join(directory, "legacy-migration");
        const receipt = join(destination, "snapshot", "migration.json");
        if (!regularFile(receipt)) return undefined;
        const identity = JSON.stringify([bytes, readRegular(receipt).toString("utf8")]);
        if (cached?.identity === identity) return cached;
        const { readMigratedBoard } = requireHere(
            "./projection.js",
        ) as typeof import("./projection.js");
        const board = readMigratedBoard(destination, binding);
        cached = {
            identity,
            board,
            ledger: projectLedger(board, binding),
            cachedCards: projectCachedCards(board),
        };
        return cached;
    }

    function loadRecords(
        account: string,
        readAccount: (
            account: string,
            imported?: Record<string, CardRecord>,
        ) => Record<string, CardRecord>,
    ) {
        const imported = forAccount(account);
        return {
            records: readAccount(account, imported?.board.cards),
            legacyCachedCards: imported?.cachedCards ?? [],
        };
    }

    function settings(account: string | undefined, config: unknown): BoardSettings {
        return readSettings(config, () =>
            account ? historicalSettings(forAccount(account)?.board.preferences) : undefined,
        );
    }

    return { forAccount, loadRecords, settings };
}
