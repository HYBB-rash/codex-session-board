import { join } from "node:path";
import { hostId, isUuid } from "../extensions/desktop/identity.js";
import { retirementIssue } from "../i18n/command/retirement.js";
import { object } from "../object.js";
import {
    boardHints,
    inventory,
    journalName,
    type Member,
    type Plan,
    readJson,
    readOwned,
} from "./retirement-files.js";
import { checkArchivedMarker } from "./retirement-guard.js";

interface Revision {
    path: string;
    sha256: string;
    version: number;
    operation: string;
}
export interface Dispatch {
    threadId: string;
    messageId: string;
    cwd: string;
    turnId?: string;
}
export interface Source extends Revision {
    id: string;
    revision: number;
    phase:
        | "draft"
        | "retry"
        | "preparing"
        | "sending"
        | "checking"
        | "placing"
        | "complete"
        | "deleted";
    hostId: string;
    projectId: string | null;
    text: string;
    attachments: string[];
    dispatch?: Dispatch;
    worktreeRoot?: string;
    worktreeCheckout?: unknown;
    run?: string;
}
export interface ScopeIndex {
    scope: string;
    stores: Partial<Record<"tasks" | "todos" | "priorities", string>>;
    records: Source[];
    priorities: (Revision & { key: string; value: "high" | "medium" | "low" | null })[];
    tasks: (Revision & { thread: string })[];
    problems: string[];
    orphanBlobs: string[];
}

function check(valid: unknown): asserts valid {
    if (!valid) throw retirementIssue("corrupt");
}

function attachmentName(value: unknown, members: Map<string, Member>, prefix: string) {
    const attachment = object<"digest" | "byteLength" | "name">(value);
    check(typeof attachment?.name === "string" && typeof attachment.digest === "string");
    const safe = attachment.name.replace(/[^.\p{L}\p{N} _-]/gu, "_").slice(0, 48) || "附件";
    const path = `${prefix}/blob-${attachment.digest}-${safe}`;
    const file = members.get(path);
    check(file && file.sha256 === attachment.digest && file.bytes === attachment.byteLength);
    return path;
}

function dispatch(
    data: unknown,
): Pick<Source, "phase" | "dispatch" | "run" | "worktreeRoot" | "worktreeCheckout"> {
    const phase = object<
        | "kind"
        | "deleted"
        | "cwd"
        | "threadId"
        | "messageId"
        | "turnId"
        | "worktreeRoot"
        | "worktreeCheckout"
        | "operation"
    >(data);
    check(phase);
    const {
        kind,
        deleted,
        cwd,
        threadId,
        messageId,
        turnId,
        worktreeRoot,
        worktreeCheckout,
        operation,
    } = phase;
    const worktree = {
        ...(typeof worktreeRoot === "string" && { worktreeRoot, worktreeCheckout }),
    };
    if (deleted === true && kind === "complete" && threadId === "") return { phase: "deleted" };
    check(deleted === undefined);
    if (kind === "draft" || kind === "retry") return { phase: kind, ...worktree };
    check(
        typeof cwd === "string" &&
            cwd.startsWith("/") &&
            typeof operation === "string" &&
            isUuid(operation.replace(/^\d+\./, "")),
    );
    const attempt = { ...worktree, run: operation };
    if (kind === "preparing") return { phase: kind, ...attempt };
    check(isUuid(threadId) && isUuid(messageId));
    const sent = { threadId, messageId, cwd };
    if (kind === "sending" || kind === "checking")
        return { phase: kind, dispatch: sent, ...attempt };
    check(
        (kind === "placing" || kind === "complete") && typeof turnId === "string" && turnId.trim(),
    );
    return { phase: kind, dispatch: { ...sent, turnId }, ...attempt };
}

function source(
    raw: unknown,
    id: string,
    version: number,
    store: string,
    members: Map<string, Member>,
    folder: string,
) {
    const row = object<"id" | "sequence" | "revision" | "target" | "input" | "phase">(raw);
    check(row?.id === id && row.sequence === version);
    const target = object<"hostId" | "projectId" | "storeId">(row.target);
    const input = object<"text" | "attachments">(row.input);
    check(
        typeof row.revision === "number" && Number.isSafeInteger(row.revision) && row.revision > 0,
    );
    check(target?.storeId === store && typeof target.hostId === "string" && hostId(target.hostId));
    check(target.projectId === null || typeof target.projectId === "string");
    check(typeof input?.text === "string" && Array.isArray(input.attachments));
    return {
        id,
        revision: row.revision,
        hostId: target.hostId,
        projectId: target.projectId,
        text: input.text,
        attachments: input.attachments.map((item) => attachmentName(item, members, folder)),
        ...dispatch(row.phase),
    };
}

function revisionName(name: string, priority: boolean) {
    const match = /^(?:(todo|session)\.)?([a-f\d-]{36})\.([1-9]\d*)\.json$/.exec(name);
    const version = Number(match?.[3]);
    const id = match?.[2];
    check(isUuid(id) && !!match?.[1] === priority && Number.isSafeInteger(version));
    return { id, version, key: priority ? `${match?.[1]}.${id}` : id };
}

function decodeFile(
    data: unknown,
    file: Member,
    name: string,
    kind: keyof ScopeIndex["stores"],
    scope: ScopeIndex,
    folder: string,
    members: Map<string, Member>,
) {
    const store = scope.stores[kind];
    check(store);
    if (kind === "priorities" && name === "migration-v1.json") {
        checkArchivedMarker(data, scope.scope, store);
        return;
    }
    const row = object<"operation" | "record" | "value" | "version" | "schemaVersion" | "session">(
        data,
    );
    check(isUuid(row?.operation));
    const { id, version, key } = revisionName(name, kind === "priorities");
    const revision = { path: file.path, sha256: file.sha256, version, operation: row.operation };
    if (kind === "priorities") {
        const { value } = row;
        check(row.version === version);
        check(value === null || value === "high" || value === "medium" || value === "low");
        scope.priorities.push({ ...revision, key, value });
    } else if (kind === "tasks") {
        const record = row.schemaVersion === 2 ? row.session : row.record;
        check(
            (row.schemaVersion === undefined && row.session === undefined) ||
                (row.schemaVersion === 2 && row.record === undefined),
        );
        check(object<"version">(record)?.version === version);
        scope.tasks.push({ ...revision, thread: id });
    } else {
        scope.records.push({ ...revision, ...source(data, id, version, store, members, folder) });
    }
}

function checkChain(scope: ScopeIndex, rows: Revision[]) {
    const previous = new Map<string, number>();
    for (const row of rows.sort((a, b) => a.version - b.version)) {
        const id = row.path.replace(/\.\d+\.json$/, "");
        if ((previous.get(id) ?? 0) + 1 !== row.version) scope.problems.push(row.path);
        previous.set(id, row.version);
    }
}

function metadata(scope: ScopeIndex, kind: string, file: Member, name: string) {
    if (name === "identity") return true;
    if (kind === "tasks" && /^[a-f\d-]{36}\.\d+\.archive(?:\.settled)?$/.test(name)) return true;
    if (kind === "todos" && name.startsWith("blob-")) {
        if (!name.startsWith(`blob-${file.sha256}-`)) scope.problems.push(file.path);
        scope.orphanBlobs.push(file.path);
        return true;
    }
    return false;
}

function loadJournal(plan: Plan, folder: string, scope: ScopeIndex, members: Map<string, Member>) {
    const kind = journalName.exec(folder)?.[1];
    check(kind === "todos" || kind === "tasks" || kind === "priorities");
    const path = join(plan.home, folder);
    const identity = `${folder}/identity`;
    const store = members.has(identity) ? readOwned(join(path, "identity")).toString("utf8") : null;
    if (isUuid(store)) scope.stores[kind] = store;
    else scope.problems.push(identity);
    for (const file of members.values()) {
        if (!file.path.startsWith(`${folder}/`)) continue;
        const name = file.path.slice(folder.length + 1);
        if (metadata(scope, kind, file, name)) continue;
        try {
            decodeFile(readJson(join(path, name)), file, name, kind, scope, folder, members);
        } catch {
            scope.problems.push(file.path);
        }
    }
}

function scopeIndex(plan: Plan, scope: string, journals: string[], members: Map<string, Member>) {
    const index: ScopeIndex = {
        scope,
        stores: {},
        records: [],
        tasks: [],
        priorities: [],
        problems: [],
        orphanBlobs: [],
    };
    for (const folder of journals)
        if (folder.endsWith(`-${scope}`)) loadJournal(plan, folder, index, members);
    const used = new Set(index.records.flatMap(({ attachments }) => attachments));
    index.orphanBlobs = index.orphanBlobs.filter((path) => !used.has(path));
    for (const rows of [index.priorities, index.records, index.tasks]) checkChain(index, rows);
    return index;
}

export function indexInstallation(plan: Plan, data = inventory(plan)) {
    const board = boardHints(plan);
    const members = new Map(data.members.map((m) => [m.path, m]));
    const scopes = new Set([...board.scopes, ...data.journals.map((path) => path.slice(-64))]);
    const accounts = [...scopes]
        .sort()
        .map((scope) => scopeIndex(plan, scope, data.journals, members));
    for (const hint of board.hints) {
        if (!hint.id || hint.hostId !== plan.hostId) continue;
        const account = accounts.find((row) => row.scope === hint.scope);
        if (
            !account ||
            account.stores.todos !== hint.storeId ||
            !account.records.some((row) => row.id === hint.id)
        )
            account?.problems.push("session-board/todo-cache.json");
    }
    return { board, accounts };
}
