import { isDeepStrictEqual } from "node:util";
import { encodeCardId, isUuid } from "../extensions/desktop/identity.js";
import { retirementIssue } from "../i18n/command/retirement.js";
import { object } from "../object.js";
import type { Archive } from "./retirement-archive.js";
import { type CacheHint, hash } from "./retirement-files.js";
import type { Dispatch, ScopeIndex, Source } from "./retirement-index.js";

interface Readback {
    id: string;
    projectId: string | null;
    cwd: string;
    ephemeral: false;
    pages: unknown[];
}

function readback(value: unknown) {
    const row = object<keyof Readback>(value);
    if (
        !row ||
        !isUuid(row.id) ||
        row.ephemeral !== false ||
        typeof row.cwd !== "string" ||
        !Array.isArray(row.pages)
    )
        return;
    if (row.projectId !== null && typeof row.projectId !== "string") return;
    return { id: row.id, cwd: row.cwd, projectId: row.projectId, pages: row.pages };
}

function countMessage(items: unknown[], messageId: string) {
    let count = 0;
    for (const raw of items) {
        const item = object<"type" | "clientId">(raw);
        if (typeof item?.type !== "string") return;
        if (item.type === "userMessage" && item.clientId === messageId) count++;
    }
    return count;
}

function readTurns(data: unknown[], messageId: string, turns: Set<string>, matches: string[]) {
    for (const raw of data) {
        const turn = object<"id" | "items" | "itemsView">(raw);
        if (
            !turn ||
            typeof turn.id !== "string" ||
            !turn.id.trim() ||
            turns.has(turn.id) ||
            !Array.isArray(turn.items)
        )
            return false;
        if (turn.itemsView !== undefined && turn.itemsView !== "full") return false;
        turns.add(turn.id);
        const count = countMessage(turn.items, messageId);
        if (count === undefined || count > 1) return false;
        if (count === 1) matches.push(turn.id);
    }
    return true;
}

function confirmedTurn(pages: unknown[], { messageId, turnId }: Dispatch) {
    const cursors = new Set<string | null>();
    const turns = new Set<string>();
    const matches: string[] = [];
    let cursor: string | null = null;
    for (const raw of pages) {
        const page = object<"itemsView" | "cursor" | "nextCursor" | "data">(raw);
        if (
            page?.itemsView !== "full" ||
            page.cursor !== cursor ||
            cursors.has(cursor) ||
            !Array.isArray(page.data)
        )
            return;
        cursors.add(cursor);
        if (!readTurns(page.data, messageId, turns, matches)) return;
        if (page.nextCursor !== null && (typeof page.nextCursor !== "string" || !page.nextCursor))
            return;
        cursor = page.nextCursor;
    }
    if (cursor !== null || matches.length !== 1 || (turnId && matches[0] !== turnId)) return;
    return matches[0];
}

function matchSession(source: Source, dispatch: Dispatch, threads: unknown[]) {
    const matches = threads.filter((record) => object<"id">(record)?.id === dispatch.threadId);
    if (matches.length !== 1) return;
    const thread = readback(matches[0]);
    if (!thread || thread.cwd !== dispatch.cwd || thread.projectId !== source.projectId) return;
    return confirmedTurn(thread.pages, dispatch);
}

function verifiedScope(archive: Archive, raw: unknown) {
    const evidence = object<
        | "digest"
        | "hostId"
        | "scope"
        | "stores"
        | "epoch"
        | "threads"
        | "writersStopped"
        | "draftsExported"
    >(raw);
    const account = archive.index.accounts.find((row) => row.scope === evidence?.scope);
    if (
        evidence?.digest !== archive.digest ||
        evidence.hostId !== archive.plan.hostId ||
        !account ||
        !isDeepStrictEqual(evidence.stores, account.stores) ||
        typeof evidence.epoch !== "string" ||
        !evidence.epoch.trim() ||
        !Array.isArray(evidence.threads) ||
        evidence.writersStopped !== true ||
        evidence.draftsExported !== true ||
        !archive.plan.writersStopped ||
        !archive.plan.draftsExported
    )
        throw retirementIssue("evidence");
    if (account.problems.length || archive.index.board.problems.length)
        throw retirementIssue("damaged");
    return { account, threads: evidence.threads, epoch: evidence.epoch };
}

function conflictingHint(
    account: ScopeIndex,
    source: Source,
    dispatch: Dispatch,
    hints: CacheHint[],
) {
    const key = encodeCardId(source.hostId, dispatch.threadId);
    return hints.some((hint) => {
        if (hint.hostId !== source.hostId || hint.scope !== account.scope || !hint.id) return false;
        if (hint.id !== source.id) return hint.thread === key;
        return (
            hint.storeId !== account.stores.todos ||
            (hint.thread !== undefined && hint.thread !== key)
        );
    });
}

function ambiguous(account: ScopeIndex, source: Source, dispatch: Dispatch) {
    return account.records.some((candidate) => {
        if (!candidate.dispatch) return false;
        if (candidate.id !== source.id)
            return (
                candidate.dispatch.threadId === dispatch.threadId ||
                candidate.dispatch.messageId === dispatch.messageId
            );
        if (
            candidate.dispatch.threadId !== dispatch.threadId ||
            candidate.dispatch.messageId !== dispatch.messageId
        )
            return true;
        return !!candidate.dispatch.turnId && candidate.dispatch.turnId !== dispatch.turnId;
    });
}

export function reconcile(archive: Archive, raw: unknown) {
    const { account, threads, epoch } = verifiedScope(archive, raw);
    const latest = new Map(account.records.map((row) => [row.id, row]));
    const decisions = [...latest.values()].map((row) => {
        const { id, phase, sha256, version, dispatch } = row;
        const source = { id, phase, sha256, version };
        if (!dispatch) {
            const pending = phase === "preparing" || phase === "retry";
            return { source, outcome: pending ? ("pending" as const) : ("archived" as const) };
        }
        const thread = dispatch.threadId;
        if (
            row.hostId !== archive.plan.hostId ||
            ambiguous(account, row, dispatch) ||
            conflictingHint(account, row, dispatch, archive.index.board.hints)
        )
            return { source, thread, outcome: "conflict" as const };
        const turn = matchSession(row, dispatch, threads);
        if (!turn) return { source, thread, outcome: "pending" as const };
        return { source, thread, turn, outcome: "confirmed" as const };
    });
    return {
        digest: archive.digest,
        hostId: archive.plan.hostId,
        scope: account.scope,
        epoch,
        evidence: hash(JSON.stringify(raw)),
        decisions,
    };
}
