import { errorText } from "../../error-text.js";
import { emptyRecord, type Phase, phaseIsFromTurn } from "../../extensions/activity.js";
import type { CloudActivity } from "../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    type CloudHistoryWindow,
    sameCloudTime,
} from "../../extensions/cloud-directory.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import type { CardRecord } from "../../extensions/records.js";

interface ActivityPorts {
    history(archived: boolean, offset: number): Promise<CloudHistoryWindow>;
    read(id: ThreadId): Promise<CloudConversation | undefined>;
    current(): void;
    accept(row: CloudConversation): Promise<boolean>;
    writeTargets?(): Iterable<ThreadId>;
    published?(): void;
}

const headInterval = 12000;
const detailInterval = 8000;
const detailBudget = 3;
const submittedLifetime = 120000;

export function observeCloudRecord(
    saved: CardRecord | undefined,
    activity: CloudActivity,
    since: number,
    now = Date.now() / 1000,
): CardRecord | undefined {
    const before = saved ?? emptyRecord;
    const { turnId, phase } = activity;
    const freshInput = turnId !== null && turnId !== before.inputKey;
    const freshPhase = phase !== null && phase.key !== before.phaseKey;
    if (!freshInput && !freshPhase) return undefined;
    const next = {
        ...before,
        ...(freshInput && { inputKey: turnId, inputVersion: before.inputVersion + 1 }),
        ...(phase && { phaseKey: phase.key }),
        version: before.version + 1,
    };
    if (!freshPhase) return next;
    if (!replacesCloudPlacement(before, phase, freshInput, since, now)) return next;
    const { deferred: _deferred, ...record } = next;
    return { ...record, state: phase.state, reason: phase.reason, manual: false };
}

function replacesCloudPlacement(
    before: CardRecord,
    phase: Phase,
    freshInput: boolean,
    since: number,
    now: number,
) {
    const sameTurn = phaseIsFromTurn(before.phaseKey, phase.turnId);
    const observedAt = phase.at !== null && phase.at <= now ? phase.at : 0;
    if (before.manual) return observedAt > (before.selectedAt ?? since) && (sameTurn || freshInput);
    return !phase.terminal || sameTurn || observedAt >= since;
}

export function createCloudObservation(ports: ActivityPorts, since: number, clock = Date.now) {
    const checked = new Map<ThreadId, number>();
    const changed = new Set<ThreadId>();
    const running = new Set<ThreadId>();
    const submitted = new Map<ThreadId, number>();
    let nextHead = 0;
    let nextDetail = 0;
    let backoffUntil = 0;
    let archivedOffset = 0;
    let olderActiveOffset: number | null = null;
    let scanArchiveNext = true;
    let pending: Promise<void> | undefined;
    let error: string | undefined;

    function queue(history: CloudConversation[], rows: ReadonlyMap<ThreadId, CloudConversation>) {
        for (const entry of history) {
            const prior = rows.get(entry.id);
            if (
                !prior ||
                entry.archived !== prior.archived ||
                !sameCloudTime(entry.updatedAt, prior.updatedAt) ||
                entry.title !== prior.title ||
                entry.running !== prior.running ||
                entry.projectId !== prior.projectId
            )
                changed.add(entry.id);
            if (entry.running && !entry.archived) running.add(entry.id);
        }
    }

    async function poll(rows: Map<ThreadId, CloudConversation>, sorting: ReadonlySet<ThreadId>) {
        const now = clock();
        const ready = submittedTargets(now);
        if (ready.length === 0) await checkHead(rows, now);
        for (const id of pendingDetails(now, sorting, ready)) await checkDetail(rows, id, now);
        if (ready.length > 0) await checkHead(rows, now);
    }

    async function checkHead(rows: ReadonlyMap<ThreadId, CloudConversation>, now: number) {
        if (now < nextHead) return;
        nextHead = now + headInterval;
        const head = await ports.history(false, 0);
        ports.current();
        queue(head.rows, rows);
        olderActiveOffset =
            head.nextOffset === null ? null : (olderActiveOffset ?? head.nextOffset);
        await checkOlderHistory(rows);
    }

    async function checkOlderHistory(rows: ReadonlyMap<ThreadId, CloudConversation>) {
        const activeOffset = olderActiveOffset;
        const archived = scanArchiveNext || activeOffset === null;
        scanArchiveNext = !archived;
        try {
            const page = await ports.history(
                archived,
                archived ? archivedOffset : (activeOffset ?? 0),
            );
            ports.current();
            queue(page.rows, rows);
            if (archived) archivedOffset = page.nextOffset ?? 0;
            else olderActiveOffset = page.nextOffset;
        } catch (failure) {
            ports.current();
            if (rateLimited(failure)) throw failure;
            if (archived) archivedOffset = 0;
            else olderActiveOffset = null;
            error = "部分云端历史变动暂不可读";
        }
    }

    async function checkDetail(rows: Map<ThreadId, CloudConversation>, id: ThreadId, now: number) {
        ports.current();
        checked.set(id, now);
        try {
            const row = await ports.read(id);
            ports.current();
            if (!row || !(await ports.accept(row))) return;
            const previous = rows.get(id);
            rows.set(id, row);
            changed.delete(id);
            if (row.running && !row.archived) running.add(id);
            else running.delete(id);
            if (submitted.delete(id) || (previous && previous.archived !== row.archived))
                ports.published?.();
        } catch (failure) {
            ports.current();
            if (rateLimited(failure)) throw failure;
            error = "部分云端会话状态暂不可读";
        }
    }

    function submittedTargets(now: number) {
        for (const [id, expires] of submitted) if (expires <= now) submitted.delete(id);
        return [...submitted.keys()]
            .filter((id) => now - (checked.get(id) ?? 0) >= detailInterval)
            .slice(0, detailBudget);
    }

    function pendingDetails(now: number, sorting: ReadonlySet<ThreadId>, ready: ThreadId[]) {
        const room = detailBudget - ready.length;
        const last = (id: ThreadId) => checked.get(id) ?? 0;
        const activity = new Set([
            ...ready,
            ...(ports.writeTargets?.() ?? []),
            ...running,
            ...changed,
        ]);
        const top = [...activity]
            .filter((id) => !ready.includes(id) && now - last(id) >= detailInterval)
            .sort((a, b) => last(a) - last(b));
        const history = [...sorting]
            .filter((id) => !activity.has(id) && now - last(id) >= 60000)
            .sort((a, b) => last(a) - last(b));
        const reserved = room > 0 && history.length > 0 && top.length >= room ? room - 1 : room;
        return [...ready, ...top.slice(0, reserved), ...history].slice(0, detailBudget);
    }

    function indexCatalog(rows: CloudConversation[], unfinished: ReadonlySet<ThreadId>) {
        const indexed = new Map<ThreadId, CloudConversation>();
        for (const row of rows) {
            indexed.set(row.id, row);
            if (row.archived) continue;
            if (row.running || unfinished.has(row.id)) running.add(row.id);
            if (!checked.has(row.id) && (row.updatedAt ?? 0) >= since) changed.add(row.id);
        }
        return indexed;
    }

    return {
        error: () => error,
        followSubmission(id: ThreadId) {
            if (submitted.has(id)) return false;
            const now = clock();
            submitted.set(id, now + submittedLifetime);
            nextDetail = Math.max(backoffUntil, Math.min(now, nextDetail));
            return true;
        },
        run(
            rows: CloudConversation[],
            sorting: ReadonlySet<ThreadId>,
            unfinished: ReadonlySet<ThreadId> = new Set(),
        ) {
            if (pending || clock() < nextDetail) return pending;
            nextDetail = clock() + detailInterval;
            error = undefined;
            const indexed = indexCatalog(rows, unfinished);
            pending = poll(indexed, sorting)
                .catch((failure: unknown) => {
                    error = rateLimited(failure)
                        ? "App 云端状态读取限流，稍后自动核对"
                        : errorText(failure);
                    if (rateLimited(failure)) {
                        backoffUntil = clock() + 60000;
                        nextHead = backoffUntil;
                        nextDetail = backoffUntil;
                    }
                })
                .finally(() => {
                    pending = undefined;
                });
            return pending;
        },
    };
}

function rateLimited(error: unknown) {
    return /429|too many requests|rate limit/i.test(errorText(error));
}
