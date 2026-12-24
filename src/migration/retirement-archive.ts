import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { retirementIssue } from "../i18n/command/retirement.js";
import {
    syncPath,
    withTemporaryDirectorySync,
    writePrivateFile,
} from "../installer/system-files.js";
import { object } from "../object.js";
import { assertAbsent, inspect } from "./files.js";
import {
    hash,
    inventory,
    type Plan,
    parsePlan,
    privateDirectory,
    readJson,
    readOwned,
    safeDirectory,
} from "./retirement-files.js";
import { indexInstallation, type ScopeIndex } from "./retirement-index.js";

const format = 1;
const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const payload = "contents";
const snapshot = "snapshot";

function same(actual: unknown, expected: unknown) {
    if (!isDeepStrictEqual(actual, expected)) throw retirementIssue("changed");
}

function redirected(plan: Plan, path: string) {
    return { ...plan, home: path, ...(plan.board && { board: join(path, "session-board") }) };
}

function manifest(plan: Plan, source = inventory(plan), from = plan) {
    const index = indexInstallation(from, source);
    const claims = { format, plan, ...source, indexSha256: hash(pretty(index)) };
    const digest = hash(JSON.stringify(claims));
    return { ...claims, digest, index };
}

export type Archive = ReturnType<typeof manifest>;

function accountSummary(account: ScopeIndex, status: ArchiveStatus, preferences: boolean) {
    const latest = new Map(account.records.map((row) => [row.id, row]));
    const empty =
        latest.size === 0 &&
        !preferences &&
        !account.priorities.some(({ key }) => key.startsWith("todo.")) &&
        !account.orphanBlobs.length;
    return {
        status: archiveState(status, empty, account.problems.length),
        scope: account.scope.slice(0, 12),
        records: latest.size,
        revisions: account.records.length,
        priorities: account.priorities.length,
        tasks: account.tasks.length,
        problems: account.problems.length,
        orphanBlobs: account.orphanBlobs.length,
        pending: [...latest.values()].filter(
            (row) => row.phase !== "draft" && row.phase !== "deleted",
        ).length,
    };
}

export type ArchiveStatus = "inspected" | "sealed" | "verified";
function archiveState(status: ArchiveStatus, empty: boolean, problems: number) {
    if (problems) return "needs-review";
    if (empty) return "verified-empty";
    return status === "inspected" ? "needs-review" : status;
}

export function summary(result: Archive, status: ArchiveStatus) {
    const { members, index, digest, plan } = result;
    const backup = !plan.writersStopped || !plan.draftsExported;
    if (backup) status = "inspected";
    const accounts = index.accounts.map((account) =>
        accountSummary(account, status, index.board.retiredPreferences.includes(account.scope)),
    );
    const problems =
        index.board.problems.length + accounts.reduce((n, item) => n + item.problems, 0);
    const clients = index.board.disconnected.map((host) => ({
        client: hash(host).slice(0, 12),
        status: "pending-connection",
    }));
    const empty = !members.length && !result.journals.length;
    const current = archiveState(status, empty, problems);
    return {
        digest,
        ...(backup && { cutover: false }),
        status: current,
        clients,
        accounts,
        problems,
        files: members.length,
        bytes: members.reduce((total, entry) => total + entry.bytes, 0),
        blobs: members.filter((entry) => entry.path.includes("/blob-")).length,
        cached: index.board.hints.length,
        preferences: index.board.retiredPreferences.length,
    };
}

export function inspectInstallation(raw: unknown) {
    const plan = parsePlan(raw);
    const result = manifest(plan);
    same(inventory(plan), { members: result.members, journals: result.journals });
    return summary(result, "inspected");
}

function verifySnapshot(expected: Archive, path: string) {
    const copy = redirected(expected.plan, path);
    const observed = inventory(copy);
    same(observed, { members: expected.members, journals: expected.journals });
    same(indexInstallation(copy, observed), expected.index);
    const folders = [...expected.journals];
    if (expected.plan.board) folders.push("session-board");
    same(readdirSync(path).sort(), folders.sort());
    for (const folder of folders) {
        const wanted = expected.members
            .filter(({ path }) => path.startsWith(`${folder}/`))
            .map(({ path }) => basename(path));
        same(readdirSync(join(path, folder)).sort(), wanted.sort());
    }
}

export function verifyArchive(directory: string) {
    privateDirectory(directory);
    const root = join(directory, payload);
    privateDirectory(root);
    same(
        hash(readOwned(join(root, "manifest.json"))),
        readOwned(join(root, "manifest.sha256")).toString("utf8"),
    );
    const receipt = object<"plan" | "claims" | "digest" | "summary">(
        readJson(join(root, "manifest.json")),
    );
    const plan = parsePlan(receipt?.plan);
    const path = join(root, snapshot);
    const source = inventory(redirected(plan, path));
    const index = indexInstallation(redirected(plan, path), source);
    const claims = { format, plan, ...source, indexSha256: hash(pretty(index)) };
    const digest = hash(JSON.stringify(claims));
    same(digest, basename(directory));
    same(digest, receipt?.digest);
    same(claims, receipt?.claims);
    same(claims.indexSha256, hash(readOwned(join(root, "index.json"))));
    const result = { ...claims, index, digest };
    same(summary(result, "sealed"), receipt?.summary);
    verifySnapshot(result, path);
    return result;
}

function copyChecked(expected: Archive, from: Plan, to: string) {
    mkdirSync(to, { mode: 0o700 });
    const copy = inventory(from, to);
    same(copy, { members: expected.members, journals: expected.journals });
    verifySnapshot(expected, to);
    for (const directory of expected.journals) syncPath(join(to, directory));
    if (expected.plan.board) syncPath(join(to, "session-board"));
    syncPath(to);
}

function prepare(expected: Archive, stage: string, from: Plan) {
    const { index, digest, ...claims } = expected;
    const { plan } = claims;
    const path = join(stage, snapshot);
    copyChecked(expected, from, path);
    withTemporaryDirectorySync(join(plan.archive, ".drill-"), (root) =>
        copyChecked(expected, redirected(plan, path), join(root, snapshot)),
    );
    const receipt = {
        plan,
        claims,
        digest,
        createdAt: new Date().toISOString(),
        build: object<"version">(
            JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf8")),
        )?.version,
        summary: summary(expected, "sealed"),
    };
    writePrivateFile(join(stage, "index.json"), pretty(index));
    writePrivateFile(join(stage, "manifest.json"), pretty(receipt));
    writePrivateFile(join(stage, "manifest.sha256"), hash(pretty(receipt)));
    same(manifestOf(plan, from), expected);
    syncPath(stage);
}

function manifestOf(plan: Plan, from: Plan) {
    return manifest(plan, inventory(from), from);
}

function publish(plan: Plan, from = plan) {
    const result = manifestOf(plan, from);
    const directory = join(plan.archive, result.digest);
    if (!inspect(directory))
        withTemporaryDirectorySync(join(plan.archive, ".seal-"), (stage) => {
            prepare(result, stage, from);
            mkdirSync(directory, { mode: 0o700 });
            renameSync(stage, join(directory, payload));
            syncPath(directory);
            syncPath(plan.archive);
        });
    const verified = verifyArchive(directory);
    same(verified, result);
    same(manifestOf(plan, from), verified);
    return { directory, result: verified };
}

export function seal(raw: unknown) {
    const plan = parsePlan(raw);
    if (!plan.draftsExported || !plan.writersStopped) throw retirementIssue("seal");
    return preserve(plan);
}

export function backup(raw: unknown) {
    return preserve({ ...parsePlan(raw), draftsExported: false, writersStopped: false });
}

function preserve(plan: Plan) {
    safeDirectory(plan.home);
    if (plan.board) safeDirectory(plan.board);
    privateDirectory(plan.archive, true);
    try {
        if (plan.writersStopped && plan.draftsExported) return publish(plan);
        return withTemporaryDirectorySync(join(plan.archive, ".capture-"), (root) => {
            const initial = inventory(plan);
            same(inventory(plan, root, true), initial);
            same(inventory(plan), initial);
            const copy = redirected(plan, root);
            same(inventory(copy), initial);
            return publish(plan, copy);
        });
    } catch (error) {
        const failure = {
            format,
            host: hash(plan.hostId),
            at: new Date().toISOString(),
            status: "needs-review",
        };
        writePrivateFile(join(plan.archive, `failed-${randomUUID()}.json`), pretty(failure));
        throw error;
    }
}

export function checkDetachedOutput(directory: string, plan: Plan, destination: string) {
    if (resolve(destination) !== destination) throw retirementIssue("invalid");
    safeDirectory(dirname(destination));
    for (const path of [directory, plan.home, plan.board]) {
        if (!path) continue;
        const offset = relative(path, destination);
        if (!isAbsolute(offset) && offset !== ".." && !offset.startsWith(`..${sep}`))
            throw retirementIssue("separate");
    }
    assertAbsent(destination);
}

export function restore(directory: string, destination: string) {
    const result = verifyArchive(directory);
    checkDetachedOutput(directory, result.plan, destination);
    const parent = dirname(destination);
    withTemporaryDirectorySync(join(parent, ".restore-"), (stage) => {
        const path = join(stage, snapshot);
        copyChecked(result, redirected(result.plan, join(directory, payload, snapshot)), path);
        mkdirSync(destination, { mode: 0o700 });
        renameSync(path, join(destination, snapshot));
        syncPath(destination);
        syncPath(parent);
    });
    verifySnapshot(result, join(destination, snapshot));
    return summary(result, "verified");
}
