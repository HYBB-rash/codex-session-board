import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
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

const usage = `node dist/migration/retirement.js
    inspect PLAN
    backup PLAN
    seal PLAN
    verify ARCHIVE
    restore ARCHIVE NEW_DIRECTORY
    preview ARCHIVE EVIDENCE [NEW_PRIVATE_PREVIEW_FILE]
    retire-columns ARCHIVE DIGEST`;

function retiredColumns(data: unknown) {
    const rows = object(data);
    if (!rows) throw new Error("无法读取列偏好");
    for (const entry of Object.values(rows)) {
        const ledger = object<"columnSorts" | "recentReplyColumns">(entry);
        if (!ledger) throw new Error("无法读取账号账本");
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
        throw new Error("请重新核对账本与旧端状态");
    const next = retiredColumns(readJson(join(directory, "contents/snapshot", path)));
    const ledger = join(plan.board, "ledger.json");
    safeDirectory(plan.board);
    inspect(`${ledger}.lock.sqlite`);
    return withRecordLock(ledger, () => {
        if (!isDeepStrictEqual(readJson(ledger), next)) {
            if (hash(readOwned(ledger)) !== original.sha256) throw new Error("旧账本已经更新");
            atomicWrite(ledger, next);
            syncPath(dirname(ledger));
        }
        if (!isDeepStrictEqual(readJson(ledger), next)) throw new Error("列偏好读回与预期不符");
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
    if (!path || args.length > 4) throw new Error(usage);
    const source = resolve(path);
    if (command === "preview" && second)
        return preview(source, resolve(second), third ? resolve(third) : undefined);
    if (command === "retire-columns" && second && args.length === 3)
        return retireColumns(source, second);
    if (command === "restore" && second && args.length === 3)
        return restore(source, resolve(second));
    if (args.length !== 2) throw new Error(usage);
    return single(command, source);
}

function single(command: string | undefined, source: string) {
    if (command === "inspect") return inspectInstallation(readJson(source));
    if (command === "backup") return summary(backup(readJson(source)).result, "inspected");
    if (command === "seal") return summary(seal(readJson(source)).result, "verified");
    if (command === "verify") return summary(verifyArchive(source), "verified");
    throw new Error(usage);
}

function run(args: string[]) {
    if (args[0] === "--help") return console.log(usage);
    try {
        const result = retirement(args);
        console.log(JSON.stringify(result, null, 2));
        if ("counts" in result && (result.counts.pending || result.counts.conflict))
            process.exitCode = 2;
        if ("clients" in result && (result.clients.length || result.problems)) process.exitCode = 2;
    } catch (error) {
        const message =
            error instanceof Error && error.message === usage
                ? usage
                : "核对失败，请保留原始记录并检查范围、权限、摘要、目录与来源版本。";
        console.error(message);
        process.exitCode = 1;
    }
}

if (require.main === module) run(process.argv.slice(2));
