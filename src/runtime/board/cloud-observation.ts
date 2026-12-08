import { errorText } from "../../error-text.js";
import { emptyRecord, type Phase, phaseIsFromTurn } from "../../extensions/activity.js";
import type { CloudActivity } from "../../extensions/cloud-activity.js";
import { type CloudConversation, sameCloudTime } from "../../extensions/cloud-directory.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import type { CardRecord } from "../../extensions/records.js";

interface ActivityPorts {
    head(): Promise<CloudConversation[]>;
    read(id: ThreadId): Promise<CloudConversation>;
    current(): void;
    accept(row: CloudConversation): Promise<boolean>;
}

const headInterval = 12000;
const detailInterval = 8000;
const detailBudget = 3;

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
    let nextHead = 0;
    let nextDetail = 0;
    let pending: Promise<void> | undefined;
    let error: string | undefined;

    function queue(head: CloudConversation[], rows: ReadonlyMap<ThreadId, CloudConversation>) {
        for (const entry of head) {
            const prior = rows.get(entry.id);
            if (
                !prior ||
                !sameCloudTime(entry.updatedAt, prior.updatedAt) ||
                entry.title !== prior.title ||
                entry.running !== prior.running ||
                entry.projectId !== prior.projectId
            )
                changed.add(entry.id);
            if (entry.running) running.add(entry.id);
        }
    }

    async function poll(
        rows: ReadonlyMap<ThreadId, CloudConversation>,
        sorting: ReadonlySet<ThreadId>,
    ) {
        const now = clock();
        if (now >= nextHead) {
            nextHead = now + headInterval;
            queue(await ports.head(), rows);
            ports.current();
        }
        for (const id of pendingDetails(now, sorting)) await checkDetail(id, now);
    }

    async function checkDetail(id: ThreadId, now: number) {
        ports.current();
        checked.set(id, now);
        try {
            const row = await ports.read(id);
            ports.current();
            if (!(await ports.accept(row))) return;
            changed.delete(id);
            if (row.running && !row.archived) running.add(id);
            else running.delete(id);
        } catch (failure) {
            ports.current();
            if (rateLimited(failure)) throw failure;
            error = "部分云端会话状态暂不可读";
        }
    }

    function pendingDetails(now: number, sorting: ReadonlySet<ThreadId>) {
        const last = (id: ThreadId) => checked.get(id) ?? 0;
        const activity = new Set([...running, ...changed]);
        const top = [...activity]
            .filter((id) => now - last(id) >= detailInterval)
            .sort((a, b) => last(a) - last(b));
        const history = [...sorting]
            .filter((id) => !activity.has(id) && now - last(id) >= 60000)
            .sort((a, b) => last(a) - last(b));
        const reserved =
            history.length > 0 && top.length >= detailBudget ? detailBudget - 1 : detailBudget;
        return [...top.slice(0, reserved), ...history].slice(0, detailBudget);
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
                        nextHead = clock() + 60000;
                        nextDetail = nextHead;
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
