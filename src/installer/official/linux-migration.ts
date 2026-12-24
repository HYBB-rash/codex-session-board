import { copyFileSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { linuxIssue } from "../../i18n/command/linux.js";
import { digest, directory, readRegular, regularFile } from "../../migration/files.js";
import { readLegacyMigration, verifyLegacyMigration } from "../../migration/legacy.js";
import { inPlaceUserDirectory } from "../paths.js";
import { withTemporaryDirectorySync } from "../system-files.js";

const durableFiles = [
    "config.json",
    "records.json",
    "ledger.json",
    "project-journal.json",
    "title-activation.json",
    "legacy-binding.json",
];

function copyValidated(from: string, to: string) {
    const bytes = readRegular(from);
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw linuxIssue("dataInvalid", { file: from });
    copyFileSync(from, to);
    if (!readRegular(to).equals(bytes)) throw linuxIssue("dataChanged", { file: from });
}

function copySnapshot(from: string, to: string) {
    if (!directory(from)) return;
    mkdirSync(to, { mode: 0o700 });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
        const source = join(from, entry.name);
        const target = join(to, entry.name);
        if (entry.isDirectory()) {
            copySnapshot(source, target);
        } else {
            const before = digest(source);
            copyFileSync(source, target);
            if (digest(target) !== before) throw linuxIssue("snapshotChanged", { file: source });
        }
    }
}

export function migrateLinuxBoard(state: string, old = inPlaceUserDirectory()): void {
    const source = join(old, "session-board");
    const target = join(state, "session-board");
    if (!directory(source)) return;
    if (directory(target) && readdirSync(target).length > 0) throw linuxIssue("migrationOccupied");
    withTemporaryDirectorySync(join(state, ".migrating-"), (staging) => {
        const staged = join(staging, "session-board");
        mkdirSync(staged, { mode: 0o700 });
        for (const name of durableFiles) {
            const from = join(source, name);
            if (regularFile(from)) copyValidated(from, join(staged, name));
        }
        const legacy = join(source, "legacy-migration");
        if (directory(legacy) && directory(join(legacy, "snapshot"))) {
            const destination = join(staged, "legacy-migration");
            mkdirSync(destination, { mode: 0o700 });
            copySnapshot(join(legacy, "snapshot"), join(destination, "snapshot"));
            verifyLegacyMigration(readLegacyMigration(destination));
        }
        renameSync(staged, target);
    });
}
