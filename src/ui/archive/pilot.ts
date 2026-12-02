import { errorText } from "../../error-text";
import type { ArchiveBatch, ArchiveItem } from "../../extensions/archive";
import {
    type AccountResults,
    type ArchiveAttempt,
    type ResultOutcome,
    type ResultTarget,
    resultLabel,
    type WindowResults,
} from "./recent-results";

interface ResultPorts {
    owns(scope: string): boolean;
    request(path: string, body: object | undefined, scope: string): Promise<unknown>;
}

export function bindDesktopResults(results: WindowResults, ports: ResultPorts) {
    const reads = new WeakSet<AccountResults>();
    let canBubble: (() => boolean) | undefined;

    const owns = (account: AccountResults) =>
        results.active.value === account && ports.owns(account.scope);
    const run = (account: AccountResults, path: string, body?: object) =>
        ports.request(path, body, account.scope);

    function mount(visible: () => boolean) {
        canBubble = visible;
        return () => {
            if (canBubble !== visible) return;
            canBubble = undefined;
            const account = results.active.value;
            if (account) account.bubble.value = undefined;
        };
    }

    function settleArchive(account: AccountResults, attempt: ArchiveAttempt, item?: ArchiveItem) {
        const { target, attemptId } = attempt;
        if (!owns(account) || account.archives.get(target.id) !== attempt || item?.id !== target.id)
            return;
        const outcome = archiveOutcome(item);
        if (!outcome) return;
        account.archives.delete(target.id);
        account.record(attemptId, target, outcome, canBubble?.() === true);
    }

    async function archive(account: AccountResults, attempt: ArchiveAttempt) {
        if (!owns(account) || account.archives.has(attempt.target.id)) return;
        account.archives.set(attempt.target.id, attempt);
        await submitArchive(account, attempt);
    }

    async function submitArchive(account: AccountResults, attempt: ArchiveAttempt) {
        delete attempt.message;
        try {
            const { item } = (await run(account, "/api/archive", attempt.body)) as {
                item?: ArchiveItem;
            };
            settleArchive(account, attempt, item);
        } catch (error) {
            attempt.message = `未收到归档回执。可用「刷新」核对：${errorText(error)}`;
        }
        await reconcile();
    }

    async function retryLost() {
        const account = results.active.value;
        if (!account || !owns(account)) return;
        await reconcile();
        const lost = [...account.archives.values()].filter((attempt) => attempt.message);
        for (const attempt of lost) {
            if (!owns(account)) return;
            if (account.archives.get(attempt.target.id) === attempt && attempt.message)
                await submitArchive(account, attempt);
        }
    }

    async function reconcile() {
        const account = results.active.value;
        if (!account?.archives.size || !owns(account) || reads.has(account)) return;
        reads.add(account);
        const attempts = [...account.archives.values()];
        try {
            const { batches } = (await run(account, "/api/archive-batches")) as {
                batches: Pick<ArchiveBatch, "id" | "items">[];
            };
            const receipts = new Map(batches.map(({ id, items }) => [id, items[0]]));
            for (const attempt of attempts)
                settleArchive(account, attempt, receipts.get(attempt.attemptId));
        } catch {
            return;
        } finally {
            reads.delete(account);
        }
    }

    async function restore(account: AccountResults, target: ResultTarget, inline: () => boolean) {
        if (!owns(account) || account.restoring.has(target.id)) return;
        account.restoring.add(target.id);
        try {
            const result = await run(account, "/api/archive-restore", { id: target.id });
            if (!owns(account)) return;
            return recordRestore(account, target, restoreOutcome(result), inline());
        } catch (error) {
            return owns(account) ? `未能确认恢复结果。${errorText(error)}` : undefined;
        } finally {
            account.restoring.delete(target.id);
        }
    }

    function recordRestore(
        account: AccountResults,
        target: ResultTarget,
        outcome: ResultOutcome,
        inline: boolean,
    ) {
        const previous = account.entries.value.find(
            (entry) => entry.kind === "restore-partial" && entry.target.id === target.id,
        );
        const key = (outcome.kind !== "restore-rejected" && previous?.key) || crypto.randomUUID();
        account.record(key, target, outcome, !inline && canBubble?.() === true);
        return inline ? resultMessage(outcome) : undefined;
    }

    return { active: results.active, archive, restore, reconcile, retryLost, mount, owns };
}

export type DesktopResults = ReturnType<typeof bindDesktopResults>;

function archiveOutcome(item: ArchiveItem): ResultOutcome | undefined {
    if (item.status === "archived" || item.status === "verified") return { kind: "archived" };
    if (item.status === "newInput" || item.status === "rejected")
        return { kind: "archive-rejected", message: item.message ?? "宿主拒绝归档" };
    return undefined;
}

function restoreOutcome(value: unknown): ResultOutcome {
    const { restored, message } = (value ?? {}) as { restored?: boolean; message?: string };
    if (restored === true)
        return message ? { kind: "restore-partial", message } : { kind: "restored" };
    if (restored === false && message) return { kind: "restore-rejected", message };
    throw new Error("宿主未提供可确认的恢复回执");
}

function resultMessage(outcome: ResultOutcome) {
    return "message" in outcome
        ? `${resultLabel(outcome.kind)}。${outcome.message}`
        : resultLabel(outcome.kind);
}
