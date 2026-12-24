import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { initializeCommandLocale } from "../i18n/command/locale.js";
import { retirementIssue, retirementText } from "../i18n/command/retirement.js";
import {
    atomicWrite,
    syncPath,
    withRecordLock,
    writePrivateFile,
} from "../installer/system-files.js";
import { object } from "../object.js";
import { inspect } from "./files.js";
import {
    backup,
    checkDetachedOutput,
    inspectInstallation,
    restore,
    seal,
    summary,
    verifyArchive,
} from "./retirement-archive.js";
import { reconcile } from "./retirement-evidence.js";
import { hash, readJson, readOwned, safeDirectory } from "./retirement-files.js";

const commands = `node dist/migration/retirement.js
    inspect PLAN
    backup PLAN
    seal PLAN
    verify ARCHIVE
    restore ARCHIVE NEW_DIRECTORY
    preview ARCHIVE EVIDENCE [NEW_PRIVATE_PREVIEW_FILE]
    retire-columns ARCHIVE DIGEST`;

function retiredColumns(data: unknown) {
    const rows = object(data);
    if (!rows) throw retirementIssue("columns");
    for (const entry of Object.values(rows)) {
        const ledger = object<"columnSorts" | "recentReplyColumns">(entry);
        if (!ledger) throw retirementIssue("account");
        for (const preferences of [ledger.columnSorts, ledger.recentReplyColumns]) {
            const values = object<"todo">(preferences);
            if (values && Object.hasOwn(values, "todo")) Reflect.deleteProperty(values, "todo");
        }
    }
    return rows;
}

function retireColumns(directory: string, digest: string) {
    const { plan, index, members, digest: actual } = verifyArchive(directory);
    const path = "session-board/ledger.json";
    const original = members.find((entry) => entry.path === path);
    if (
        !original ||
        !plan.board ||
        digest !== actual ||
        !plan.writersStopped ||
        !plan.draftsExported ||
        index.board.problems.length ||
        directory !== join(plan.archive, digest)
    )
        throw retirementIssue("ledger");
    const next = retiredColumns(readJson(join(directory, "contents/snapshot", path)));
    const ledger = join(plan.board, "ledger.json");
    safeDirectory(plan.board);
    inspect(`${ledger}.lock.sqlite`);
    return withRecordLock(ledger, () => {
        if (!isDeepStrictEqual(readJson(ledger), next)) {
            if (hash(readOwned(ledger)) !== original.sha256) throw retirementIssue("legacy");
            atomicWrite(ledger, next);
            syncPath(dirname(ledger));
        }
        if (!isDeepStrictEqual(readJson(ledger), next)) throw retirementIssue("mismatch");
        return {
            digest,
            retired: index.board.retiredPreferences.length,
            previous: original.sha256,
            current: hash(readOwned(ledger)),
        };
    });
}

function preview(directory: string, evidence: string, output?: string) {
    const archive = verifyArchive(directory);
    const report = reconcile(archive, readJson(evidence));
    if (output) {
        checkDetachedOutput(directory, archive.plan, output);
        writePrivateFile(output, `${JSON.stringify(report, null, 2)}\n`);
    }
    const counts = { archived: 0, pending: 0, conflict: 0, confirmed: 0 };
    for (const { outcome } of report.decisions) counts[outcome]++;
    return { digest: report.digest, counts };
}

export function retirement(args: string[]) {
    const [command, path, second, third] = args;
    if (!path || args.length > 4) throw retirementIssue("usage", { commands });
    const source = resolve(path);
    if (command === "preview" && second)
        return preview(source, resolve(second), third ? resolve(third) : undefined);
    if (command === "retire-columns" && second && args.length === 3)
        return retireColumns(source, second);
    if (command === "restore" && second && args.length === 3)
        return restore(source, resolve(second));
    if (args.length !== 2) throw retirementIssue("usage", { commands });
    return single(command, source);
}

function single(command: string | undefined, source: string) {
    if (command === "inspect") return inspectInstallation(readJson(source));
    if (command === "backup") return summary(backup(readJson(source)).result, "inspected");
    if (command === "seal") return summary(seal(readJson(source)).result, "verified");
    if (command === "verify") return summary(verifyArchive(source), "verified");
    throw retirementIssue("usage", { commands });
}

function run(args: string[]) {
    initializeCommandLocale();
    if (args[0] === "--help") return console.log(retirementText("usage", { commands }));
    try {
        const result = retirement(args);
        console.log(JSON.stringify(result, null, 2));
        if ("counts" in result && (result.counts.pending || result.counts.conflict))
            process.exitCode = 2;
        if ("clients" in result && (result.clients.length || result.problems)) process.exitCode = 2;
    } catch (error) {
        const message =
            error instanceof Error && "issue" in error && error.issue === "usage"
                ? retirementText("usage", { commands })
                : retirementText("failed");
        console.error(message);
        process.exitCode = 1;
    }
}

if (require.main === module) run(process.argv.slice(2));
