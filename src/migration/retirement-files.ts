import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { hostId, isSshHost, localHostId } from "../extensions/desktop/identity.js";
import { retirementIssue } from "../i18n/command/retirement.js";
import { writePrivateFile } from "../installer/system-files.js";
import { object } from "../object.js";
import { inspect, readRegular } from "./files.js";

export interface Plan {
    home: string;
    board?: string;
    hostId: string;
    archive: string;
    disconnected?: string[];
    writersStopped?: boolean;
    draftsExported?: boolean;
}
export interface Member {
    path: string;
    bytes: number;
    sha256: string;
}
export const journalName = /^enhancer-(todos|priorities|tasks)-v1-([\da-f]{64})$/;
const preferences = ["config.json", "ledger.json", "task-cache.json", "todo-cache.json"];
export const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

export function safeDirectory(path: string, create = false) {
    if (!isAbsolute(path) || resolve(path) !== path) throw retirementIssue("absolute");
    const parent = dirname(path);
    if (parent !== path) safeDirectory(parent);
    if (create && !inspect(path)) mkdirSync(path, { mode: 0o700 });
    if (!inspect(path)?.isDirectory()) throw retirementIssue("directory");
}

export function readOwned(path: string) {
    safeDirectory(dirname(path));
    const entry = inspect(path);
    if (entry?.nlink !== 1 || (process.getuid && entry.uid !== process.getuid()))
        throw retirementIssue("missing");
    return readRegular(path);
}

export function privateDirectory(path: string, create = false) {
    safeDirectory(path, create);
    const stat = inspect(path);
    if (!stat || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
        throw retirementIssue("privateDirectory");
}

export function readJson(path: string): unknown {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readOwned(path)));
}

function knownHost(host: unknown) {
    return typeof host === "string" && hostId(host);
}

function separateArchive(home: string, archive: string, board?: string) {
    for (const path of [home, archive, ...(board === undefined ? [] : [board])]) {
        if (!isAbsolute(path) || resolve(path) !== path || path === dirname(path))
            throw retirementIssue("complete");
    }
    for (const path of [home, ...(board === undefined ? [] : [board])]) {
        if (archive === path || archive.startsWith(path + sep) || path.startsWith(archive + sep))
            throw retirementIssue("detached");
    }
}

export function parsePlan(data: unknown): Plan {
    const value = object<keyof Plan>(data);
    const owner = knownHost(value?.hostId);
    if (!value || !owner || (owner !== localHostId && !isSshHost(owner)))
        throw retirementIssue("target");
    const { home, board, archive, writersStopped, draftsExported } = value;
    const disconnected = value.disconnected ?? [];
    if (
        typeof home !== "string" ||
        typeof archive !== "string" ||
        (board !== undefined && typeof board !== "string") ||
        !Array.isArray(disconnected) ||
        !disconnected.every(knownHost) ||
        disconnected.includes(owner)
    )
        throw retirementIssue("scope");
    separateArchive(home, archive, board);
    return {
        home,
        archive,
        hostId: owner,
        disconnected: [...new Set<string>(disconnected)].sort(),
        writersStopped: writersStopped === true,
        draftsExported: draftsExported === true,
        ...(board !== undefined && { board }),
    };
}

function sourceJournals(home: string) {
    safeDirectory(home);
    const names = readdirSync(home).filter((name) =>
        /^enhancer-(?:todos|priorities|tasks)-v1-/.test(name),
    );
    for (const name of names) {
        if (!journalName.test(name)) throw retirementIssue("unknown");
        safeDirectory(join(home, name));
    }
    return names.sort();
}

export function inventory(plan: Plan, copyTo?: string, temporary = false) {
    const members: Member[] = [];
    const journals = sourceJournals(plan.home);
    const include = (root: string, folder: string, name: string) => {
        const path = `${folder}/${name}`;
        if (name.includes("\\") || name.includes("\ufffd")) throw retirementIssue("name");
        const contents = readOwned(join(root, name));
        members.push({ path, bytes: contents.byteLength, sha256: hash(contents) });
        if (!copyTo) return;
        if (temporary) writeFileSync(join(copyTo, path), contents, { flag: "wx", mode: 0o600 });
        else writePrivateFile(join(copyTo, path), contents);
    };
    for (const name of journals) {
        const path = join(plan.home, name);
        if (copyTo) mkdirSync(join(copyTo, name), { mode: 0o700 });
        for (const file of readdirSync(path).sort()) include(path, name, file);
    }
    if (plan.board) {
        safeDirectory(plan.board);
        if (copyTo) mkdirSync(join(copyTo, "session-board"), { mode: 0o700 });
        for (const name of preferences)
            if (inspect(join(plan.board, name))) include(plan.board, "session-board", name);
    }
    return { journals, members };
}

export interface CacheHint {
    scope: string;
    hostId: string;
    status: string;
    thread?: string;
    id?: string;
    storeId?: string;
}

function cacheHint(raw: unknown, scope: string, isTodo: boolean): CacheHint | undefined {
    const row = object<"card" | "pendingThread" | "hostId" | "id" | "accountScope">(raw);
    const card = object<"id" | "accountScope" | "storeId" | "status" | "hostId">(
        isTodo ? row?.card : row,
    );
    const owner = knownHost(card?.hostId);
    if (!card || !owner || card.accountScope !== scope) return;
    const thread = isTodo ? row?.pendingThread : card.id;
    return {
        scope,
        hostId: owner,
        status: typeof card.status === "string" ? card.status : "session",
        ...(typeof thread === "string" && { thread }),
        ...(isTodo && typeof card.id === "string" && { id: card.id }),
        ...(typeof card.storeId === "string" && { storeId: card.storeId }),
    };
}

export function boardHints(plan: Plan) {
    const hints: CacheHint[] = [];
    const scopes = new Set<string>();
    const offline = new Set(plan.disconnected);
    const problems = new Set<string>();
    const retiredPreferences: string[] = [];
    function readLedger(scope: string, entry: unknown) {
        const ledger = object<"columnSorts" | "recentReplyColumns">(entry);
        if (!ledger) problems.add("ledger.json");
        if (
            object<"todo">(ledger?.columnSorts)?.todo !== undefined ||
            object<"todo">(ledger?.recentReplyColumns)?.todo !== undefined
        )
            retiredPreferences.push(scope);
    }
    function readAccount(file: string, scope: string, entry: unknown) {
        if (file === "ledger.json") return readLedger(scope, entry);
        if (!Array.isArray(entry)) return void problems.add(file);
        for (const row of entry) {
            const hint = cacheHint(row, scope, file === "todo-cache.json");
            if (!hint) problems.add(file);
            else {
                hints.push(hint);
                if (hint.hostId !== plan.hostId) offline.add(hint.hostId);
            }
        }
    }
    function readPreference(file: string, board: string) {
        const path = join(board, file);
        if (!inspect(path)) return;
        try {
            const data = object(readJson(path));
            if (!data) throw new Error();
            if (file === "config.json") return;
            for (const [account, entry] of Object.entries(data)) {
                const scope = hash(account);
                scopes.add(scope);
                readAccount(file, scope, entry);
            }
        } catch {
            problems.add(file);
        }
    }
    if (plan.board) for (const file of preferences) readPreference(file, plan.board);
    return {
        scopes: [...scopes],
        disconnected: [...offline].sort(),
        hints,
        problems: [...problems],
        retiredPreferences,
    };
}
