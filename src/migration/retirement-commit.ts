import { linkSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
    allowErrno,
    atomicWrite,
    syncPath,
    withRecordLock,
    withTemporaryDirectorySync,
    writePrivateFile,
} from "../installer/system-files.js";
import { inspect } from "./files.js";
import { type Archive, verifyArchive } from "./retirement-archive.js";
import { hash, privateDirectory, readJson, readOwned, safeDirectory } from "./retirement-files.js";
import { type PriorityGuard, priorityGuardFile, readPriorityBlocks } from "./retirement-guard.js";
import { type PriorityChange, type PriorityPlan, priorityPlan } from "./retirement-plan.js";

const stale = () => new Error("核对期间来源、权限或存储已变化，请保留原件并重新核对");

function checkOrigin(archive: Archive, plan: PriorityPlan, load: () => unknown) {
    if (hash(JSON.stringify(load())) !== plan.evidence) throw stale();
    const { home } = archive.plan;
    for (const kind of ["todos", "priorities", "tasks"] as const) {
        const folder = `enhancer-${kind}-v1-${plan.scope}`;
        const path = join(home, folder);
        if (!plan.stores[kind]) {
            if (inspect(path)) throw stale();
            continue;
        }
        privateDirectory(path);
        const tracked = (name: string) =>
            name === "identity" ||
            kind === "todos" ||
            (kind === "priorities" && name.startsWith("todo."));
        const files = archive.members.filter(
            ({ path }) => path.startsWith(`${folder}/`) && tracked(path.slice(folder.length + 1)),
        );
        if (readdirSync(path).filter(tracked).length !== files.length) throw stale();
        for (const file of files)
            if (hash(readOwned(join(home, file.path))) !== file.sha256) throw stale();
    }
}

function publish(path: string, folder: string, name: string, body: object) {
    withTemporaryDirectorySync(join(path, ".migration-"), (stage) => {
        const temp = join(stage, "write");
        writePrivateFile(temp, JSON.stringify(body));
        allowErrno(() => linkSync(temp, join(folder, name)), "EEXIST");
        unlinkSync(temp);
        syncPath(folder);
    });
}

function current(directory: string, key: string) {
    const names = readdirSync(directory).filter((name) => name.startsWith(`${key}.`));
    if (!names.length) return null;
    const versions = names
        .map((name) => Number(name.slice(key.length + 1, -5)))
        .sort((a, b) => a - b);
    if (versions.some((version, index) => version !== index + 1)) throw stale();
    const version = names.length;
    const path = join(directory, `${key}.${version}.json`);
    return { version, sha256: hash(readOwned(path)) };
}

function settle(home: string, directory: string, change: PriorityChange, check: () => void) {
    const { decision, previous, legacy, action, operation } = change;
    const { thread } = decision;
    if (!thread || action === "conflict" || action === "pending") return { status: action };
    const key = `session.${thread}`;
    const before = current(directory, key);
    const expected = previous?.version ?? 0;
    const matches = (before?.version ?? 0) === expected && before?.sha256 === previous?.sha256;
    if (action !== "copy") return { status: matches ? action : "conflict", observed: before };
    if (!legacy || !Number.isSafeInteger(expected + 1)) throw stale();
    const body = { version: expected + 1, operation, value: legacy.value };
    const name = `${key}.${body.version}.json`;
    if (matches) {
        check();
        publish(home, directory, name, body);
    }
    const observed = current(directory, key);
    if (
        observed?.version !== body.version ||
        !isDeepStrictEqual(readJson(join(directory, name)), body)
    )
        return { status: "conflict", observed };
    check();
    return { status: "copied", observed };
}

function guardFor(
    archive: Archive,
    plan: PriorityPlan,
    priorities: string,
    blocked: string[],
): PriorityGuard {
    const storeId = plan.stores.priorities;
    if (!storeId) throw stale();
    const path = join(priorities, priorityGuardFile);
    if (inspect(path)) {
        const marker = readJson(path) as PriorityGuard;
        const previous = readPriorityBlocks(marker, plan.scope, storeId);
        const saved = archive.members.find(
            (file) => file.path === `enhancer-priorities-v1-${plan.scope}/${priorityGuardFile}`,
        );
        if (marker.digest !== plan.digest && saved?.sha256 !== hash(readOwned(path))) throw stale();
        const known = new Set(plan.changes.map(({ decision }) => decision.thread));
        for (const thread of previous) if (!known.has(thread)) blocked.push(thread);
    }
    return {
        schema: 1,
        digest: plan.digest,
        storeId,
        scope: plan.scope,
        blocked: [...new Set(blocked)].sort(),
    };
}

function execute(archive: Archive, directory: string, plan: PriorityPlan, load: () => unknown) {
    const { home } = archive.plan;
    const priorities = join(home, `enhancer-priorities-v1-${plan.scope}`);
    const check = () => checkOrigin(archive, plan, load);
    check();
    if (plan.stores.priorities) guardFor(archive, plan, priorities, []);
    const rows = plan.changes.map((change) => {
        const result = plan.stores.priorities
            ? settle(home, priorities, change, check)
            : { status: change.action };
        return { ...change, ...result };
    });
    const blocked = rows.flatMap((row) =>
        row.decision.thread && (row.status === "conflict" || row.status === "pending")
            ? [row.decision.thread]
            : [],
    );
    function recheck() {
        check();
        for (const row of rows) {
            if (!("observed" in row) || row.status === "conflict") continue;
            if (
                !isDeepStrictEqual(
                    current(priorities, `session.${row.decision.thread}`),
                    row.observed,
                )
            )
                throw stale();
        }
    }
    recheck();
    const marker = plan.stores.priorities ? guardFor(archive, plan, priorities, blocked) : null;
    const { changes: _changes, ...basis } = plan;
    const receipt = { ...basis, rows, marker };
    const name = `priority-${plan.scope}-${hash(JSON.stringify(receipt))}.json`;
    publish(directory, directory, name, receipt);
    if (!isDeepStrictEqual(receipt, readJson(join(directory, name)))) throw stale();
    if (marker) {
        recheck();
        const file = join(priorities, priorityGuardFile);
        if (!inspect(file) || !isDeepStrictEqual(readJson(file), marker)) atomicWrite(file, marker);
        syncPath(priorities);
        if (!isDeepStrictEqual(readJson(file), marker)) throw stale();
    }
    recheck();
    return { receipt, name };
}

export function applyPriorities(directory: string, load: () => unknown, token: string) {
    const archive = verifyArchive(directory);
    if (join(archive.plan.archive, archive.digest) !== directory) throw stale();
    const plan = priorityPlan(archive, load());
    if (plan.token !== token) throw stale();
    safeDirectory(archive.plan.home);
    const lock = join(directory, "migration");
    inspect(`${lock}.lock.sqlite`);
    return withRecordLock(lock, () => execute(archive, directory, plan, load));
}
