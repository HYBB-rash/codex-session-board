import { errorText } from "../error-text.js";
import { archiveIssue } from "../i18n/wire/archive.js";
import { withInFlight } from "../runtime/requests.js";
import {
    type BoardLedger,
    type createLedgerTransactions,
    isExpiredLedgerReceipt,
} from "./ledger.js";
import { type BoardState, type CardRevision, sameCardRevision } from "./placement.js";

export interface ArchiveTarget extends CardRevision {
    id: string;
    title: string;
    updatedAt?: number;
    turnId?: string | null;
    inputKey?: string | null;
    state?: BoardState | null;
}

export const archiveStates = [
    "awaiting",
    "pending",
    "archived",
    "verified",
    "undone",
    "newInput",
    "rejected",
] as const;
export type ArchiveState = (typeof archiveStates)[number];
const taskCheckFailures = [
    "checking-route",
    "unsupported",
    "missing-store",
    "connection-changed",
    "scope-changed",
    "reading-record",
    "record-unavailable",
] as const;
export type TaskCheckFailure = (typeof taskCheckFailures)[number];

export type ArchiveItem = ArchiveTarget & {
    taskCheck?: TaskCheckFailure;
    status: ArchiveState;
    message?: string;
    checkedAt?: number;
    archivedAt?: number;
};

export interface ArchiveBatch {
    id: string;
    createdAt: number;
    finishedAt: number | null;
    items: ArchiveItem[];
    single?: true;
}

export interface ArchiveMove {
    from: string;
    to: string;
    before: string;
    after?: string;
    observed?: string;
    rolledBack?: true;
}

export type ArchiveRestore = { state: BoardState | null } & (
    | { sent?: undefined; attemptId?: undefined; preservePlacement?: undefined }
    | { sent: true; attemptId?: string; preservePlacement?: true }
);

interface ArchivePorts {
    ledger: ReturnType<typeof createLedgerTransactions>;
    isArchived(id: string): Promise<boolean>;
}

type VerifyUndo = () => Promise<boolean>;

interface ArchiveSubmission {
    verify(item: ArchiveItem): Promise<void>;
    write(item: ArchiveItem): Promise<void | VerifyUndo>;
    rejectExpired(rejection: ArchiveRejection): Promise<void>;
}

export interface ArchiveRejection {
    batchId: string;
    pending: ArchiveItem;
    status: "newInput" | "rejected";
    reason: string;
}

export type ArchiveSettlement =
    | ({ kind: "archive" } & ArchiveRejection)
    | { kind: "restore"; id: string; attemptId: string };

export class ArchivePreconditionError extends Error {
    constructor(
        message: string,
        readonly taskCheck?: TaskCheckFailure,
    ) {
        super(message);
    }
}

export function archivePrecondition(error: unknown) {
    if (error instanceof ArchivePreconditionError) return error;
    const reason =
        error instanceof Error && "taskCheck" in error
            ? taskCheckFailures.find((value) => value === error.taskCheck)
            : undefined;
    if (!reason) return new ArchivePreconditionError(errorText(error));
    const message =
        reason === "checking-route" || reason === "reading-record"
            ? archiveIssue.syncing
            : reason === "unsupported"
              ? archiveIssue.unsupported
              : archiveIssue.unverified;
    return new ArchivePreconditionError(message, reason);
}

export class NewInputError extends ArchivePreconditionError {}

export class ArchiveReadUnavailable extends Error {}

function replaceBatch(ledger: BoardLedger, batch: ArchiveBatch): BoardLedger {
    return { ...ledger, batches: ledger.batches.map((row) => (row.id === batch.id ? batch : row)) };
}

function archiveItemStatus(
    current: ArchiveItem,
    status: ArchiveState,
    checkedAt: number,
    message?: string,
) {
    const next = { ...current, status, ...(message ? { message } : {}) };
    if (current.status === "pending" || status !== "pending") next.checkedAt = checkedAt;
    if (!message) delete next.message;
    return next;
}

function rejectedStatus(error: unknown): "newInput" | "rejected" {
    return error instanceof NewInputError ? "newInput" : "rejected";
}

const confirmedArchive = ({ status }: ArchiveItem) =>
    status === "archived" || status === "verified";

export function settleArchiveRejection(
    ledger: BoardLedger,
    { batchId, pending, status, reason }: ArchiveRejection,
): BoardLedger {
    const batch = ledger.batches.find(({ id }) => id === batchId);
    const item = batch?.items[0];
    if (
        !batch?.single ||
        batch.items.length !== 1 ||
        batch.finishedAt !== null ||
        item?.status !== "pending" ||
        item.archivedAt !== undefined ||
        item.checkedAt !== pending.checkedAt ||
        item.message !== pending.message ||
        !sameArchiveTarget(pending, item)
    )
        return ledger;
    const checkedAt = Date.now() / 1000;
    return replaceBatch(ledger, {
        ...batch,
        finishedAt: checkedAt,
        items: [archiveItemStatus(item, status, checkedAt, reason)],
    });
}

export function settleArchiveOperation(
    ledger: BoardLedger,
    settlement: ArchiveSettlement,
): BoardLedger {
    if (settlement.kind === "archive") return settleArchiveRejection(ledger, settlement);
    const { id, attemptId } = settlement;
    const restore = ledger.archiveRestores?.[id];
    if (restore?.sent !== true || restore.attemptId !== attemptId) return ledger;
    const archiveRestores = { ...ledger.archiveRestores };
    if (restore.preservePlacement) archiveRestores[id] = { state: restore.state };
    else delete archiveRestores[id];
    return { ...ledger, archiveRestores };
}

export function archiveHistory(batches: ArchiveBatch[]) {
    const history = new Map<string, ArchiveItem>();
    for (const { items } of batches)
        for (const item of items)
            if (!history.has(item.id) && confirmedArchive(item)) history.set(item.id, item);
    return history;
}

export function createArchive(ports: ArchivePorts) {
    const submitted = new Set<string>();
    const { change, replace, captureScope } = ports.ledger;

    function batches(): ArchiveBatch[] {
        return ports.ledger.read().batches;
    }

    function requireBatch(id: string): ArchiveBatch {
        const batch = batches().find((entry) => entry.id === id);
        if (!batch) throw new Error(archiveIssue.batchMissing);
        return batch;
    }

    function register(id: string, candidate: ArchiveTarget): Promise<ArchiveBatch> {
        if (!/^[\da-f-]{36}$/i.test(id)) throw new Error(archiveIssue.batchInvalid);
        return change((old) => {
            const previous = old.batches.find((entry) => entry.id === id);
            if (previous && !previous.single) throw new Error(archiveIssue.idUsed);
            const registered = previous?.items[0];
            if (previous) {
                if (previous.items.length !== 1 || !sameArchiveTarget(candidate, registered))
                    throw new Error(archiveIssue.fixed);
                return { next: old, result: previous };
            }
            const batch: ArchiveBatch = {
                id,
                createdAt: Date.now() / 1000,
                finishedAt: null,
                items: [{ ...candidate, status: "awaiting" }],
                single: true,
            };
            return { next: { ...old, batches: [batch, ...old.batches] }, result: batch };
        });
    }

    function set(
        id: string,
        item: ArchiveItem,
        from: "awaiting" | "pending",
        status: ArchiveState,
        message?: string,
        detail: Pick<ArchiveItem, "archivedAt" | "taskCheck"> = {},
    ): Promise<{ item: ArchiveItem; changed: boolean }> {
        return change<{ item: ArchiveItem; changed: boolean }>((old) => {
            const batch = requireBatch(id);
            const current = batch.items.find((row) => row.id === item.id);
            if (!current) throw new Error(archiveIssue.differentBatch);
            if (current.status !== from || (from === "awaiting" && batch.finishedAt !== null))
                return { next: old, result: { item: current, changed: false } };
            const next = archiveItemStatus(current, status, Date.now() / 1000, message);
            if (detail.taskCheck) next.taskCheck = detail.taskCheck;
            if (detail.archivedAt !== undefined) next.archivedAt = detail.archivedAt;
            const updated = {
                ...batch,
                items: batch.items.map((row) => (row.id === item.id ? next : row)),
            };
            return {
                next: replaceBatch(old, updated),
                result: { item: next, changed: true },
            };
        });
    }

    function matchingItem(matches: (item: ArchiveItem) => boolean) {
        for (const { items } of batches()) {
            const match = items.find(matches);
            if (match) return match;
        }
        return undefined;
    }

    const pendingItem = (id: string) =>
        matchingItem((item) => item.id === id && item.status === "pending");

    function reconcile(ids: ReadonlySet<string>) {
        const applies = (item: ArchiveItem) =>
            item.status === "pending" && ids.has(item.id) && !submitted.has(item.id);
        if (!batches().some(({ items }) => items.some(applies))) return Promise.resolve();
        return replace((old) => ({
            ...old,
            batches: old.batches.map((batch) => ({
                ...batch,
                items: batch.items.map((item) =>
                    applies(item) ? archiveItemStatus(item, "verified", Date.now() / 1000) : item,
                ),
            })),
        }));
    }

    async function readArchived(item: ArchiveItem, requireScope: () => void) {
        try {
            return await ports.isArchived(item.id);
        } finally {
            requireScope();
        }
    }

    async function check(id: string): Promise<ArchiveBatch> {
        const requireScope = captureScope();
        for (const item of requireBatch(id).items) {
            if (item.status !== "pending" || submitted.has(item.id)) continue;
            const archived = await readArchived(item, requireScope).catch((error: unknown) => {
                if (error instanceof ArchiveReadUnavailable) return false;
                throw error;
            });
            requireScope();
            if (archived) await set(id, item, "pending", "verified");
        }
        requireScope();
        return requireBatch(id);
    }

    async function single(
        candidate: ArchiveTarget,
        submission: ArchiveSubmission,
        attemptId: string = crypto.randomUUID(),
    ): Promise<ArchiveItem> {
        const requireScope = captureScope();
        const existing = batches().find(({ id }) => id === attemptId);
        if (existing && !existing.single) throw new Error(archiveIssue.idUsed);
        const registration = await register(attemptId, candidate);
        const registered = registration.items[0] as ArchiveItem;
        requireScope();
        if (existing || registration.finishedAt !== null) return registered;
        const batch = requireBatch(attemptId);
        const item = batch.items.find(({ id }) => id === registered.id);
        if (!item || !sameCardRevision(item, registered)) throw new Error(archiveIssue.version);
        let result = item;
        if (item.status === "awaiting") {
            if (batch.finishedAt !== null || submitted.has(item.id) || pendingItem(item.id))
                throw new Error(archiveIssue.previous);
            result = await withInFlight(submitted, item.id, () =>
                submitItem(attemptId, item, submission),
            );
        }
        requireScope();
        await replace((old) => {
            const current = requireBatch(attemptId);
            const next = { ...current, finishedAt: current.finishedAt ?? Date.now() / 1000 };
            return replaceBatch(old, next);
        });
        return result;
    }

    async function submitItem(
        batch: string,
        item: ArchiveItem,
        { verify, write, rejectExpired }: ArchiveSubmission,
    ): Promise<ArchiveItem> {
        const requireScope = captureScope();
        try {
            await verify(item);
        } catch (error) {
            requireScope();
            return rejectItem(batch, item, "awaiting", error);
        }
        requireScope();
        const rejectReservation = (pending: ArchiveItem, error: unknown) =>
            rejectExpired({
                batchId: batch,
                pending,
                status: rejectedStatus(error),
                reason: String(error),
            });
        const claimed = await reserveArchive(batch, item, requireScope, rejectReservation);
        if (!claimed.changed) return claimed.item;
        let message: string | undefined;
        let verifyUndo: VerifyUndo | void;
        try {
            verifyUndo = await write(item);
        } catch (error) {
            if (error instanceof ArchivePreconditionError) {
                try {
                    requireScope();
                } catch (expired) {
                    await rejectReservation(claimed.item, error);
                    throw expired;
                }
                return rejectItem(batch, item, "pending", error);
            }
            requireScope();
            message = String(error);
            verifyUndo = undefined;
        }
        requireScope();
        const acknowledged = message === undefined;
        const detail = acknowledged ? { archivedAt: Date.now() / 1000 } : {};
        const pending = await set(batch, item, "pending", "pending", message, detail);
        return confirmSubmission(batch, pending.item, requireScope, acknowledged, verifyUndo);
    }

    async function reserveArchive(
        batch: string,
        item: ArchiveItem,
        requireScope: () => void,
        rejectReservation: (pending: ArchiveItem, error: unknown) => Promise<void>,
    ) {
        let pending: ArchiveItem | undefined;
        try {
            const claimed = await set(batch, item, "awaiting", "pending");
            if (claimed.changed) {
                pending = claimed.item;
                requireScope();
            }
            return claimed;
        } catch (error) {
            if (pending || isExpiredLedgerReceipt(error))
                await rejectReservation(pending ?? item, error);
            throw error;
        }
    }

    async function rejectItem(
        batch: string,
        item: ArchiveItem,
        from: "awaiting" | "pending",
        error: unknown,
    ) {
        const taskCheck = error instanceof ArchivePreconditionError && error.taskCheck;
        const detail = taskCheck ? { taskCheck } : {};
        return (await set(batch, item, from, rejectedStatus(error), errorText(error), detail)).item;
    }

    async function confirmSubmission(
        batch: string,
        item: ArchiveItem,
        requireScope: () => void,
        acknowledged: boolean,
        verifyUndo: VerifyUndo | void,
    ) {
        try {
            requireScope();
            const archived = await readArchived(item, requireScope);
            requireScope();
            if (archived)
                return (await set(batch, item, "pending", acknowledged ? "archived" : "verified"))
                    .item;
            if (verifyUndo && (await verifyUndo())) {
                requireScope();
                return (await set(batch, item, "pending", "undone")).item;
            }
        } catch (error) {
            requireScope();
            return (await set(batch, item, "pending", "pending", String(error))).item;
        }
        return item;
    }

    return {
        batches,
        pendingItem,
        confirmedItem: (id: string) =>
            matchingItem((item) => item.id === id && confirmedArchive(item)),
        reconcile,
        rejectUnconfirmed: (batch: string, item: ArchiveItem) =>
            rejectItem(batch, item, "pending", archiveIssue.retry),
        check,
        single,
        submitting: (id: string) => submitted.has(id),
    };
}

function sameArchiveTarget(item: ArchiveTarget, other: ArchiveTarget | undefined): boolean {
    return (
        item.id === other?.id &&
        item.title === other.title &&
        sameCardRevision(item, other) &&
        item.updatedAt === other.updatedAt &&
        item.turnId === other.turnId &&
        item.inputKey === other.inputKey
    );
}
