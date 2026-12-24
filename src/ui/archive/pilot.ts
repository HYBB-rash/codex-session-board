import {
    type ArchiveBatch,
    type ArchiveItem,
    ArchivePreconditionError,
} from "../../extensions/archive";
import { archiveText, resultLabel } from "../../i18n/archive";
import { type LiveText, readText } from "../../i18n/core";
import { diagnosticText, localizedError } from "../../i18n/diagnostics";
import {
    type AccountResults,
    type ArchiveAttempt,
    type CloudArchiveAttempt,
    type ResultOutcome,
    type ResultTarget,
    resultReason,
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

    function settleArchive(
        account: AccountResults,
        attempt: ArchiveAttempt,
        item?: Pick<ArchiveItem, "id" | "status" | "message">,
    ) {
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
        delete attempt.loss;
        try {
            const { item } = (await run(account, "/api/archive", attempt.body)) as {
                item?: ArchiveItem;
            };
            settleArchive(account, attempt, item);
        } catch (error) {
            if (error instanceof ArchivePreconditionError) {
                settleArchive(account, attempt, {
                    id: attempt.target.id,
                    status: "rejected",
                    message: error.message,
                });
                return;
            }
            attempt.loss = { reason: diagnosticText(error) };
        }
        await reconcile();
    }

    async function retryLost() {
        const account = results.active.value;
        if (!account || !owns(account)) return;
        await reconcile();
        const lost = [...account.archives.values()].filter((attempt) => attempt.loss);
        for (const attempt of lost) {
            if (!owns(account)) return;
            if (account.archives.get(attempt.target.id) === attempt && attempt.loss)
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

    async function restore(
        account: AccountResults,
        target: ResultTarget,
        inline: () => boolean,
    ): Promise<{ result?: LiveText; unconfirmed?: boolean }> {
        if (!owns(account) || account.restoring.has(target.id)) return {};
        account.restoring.set(target.id, target);
        const current = () => owns(account) && account.restoring.get(target.id) === target;
        try {
            const result = await run(account, "/api/archive-restore", { id: target.id });
            if (!current()) return {};
            return recordRestore(account, target, restoreOutcome(result), inline());
        } catch (error) {
            if (!current()) return {};
            const reason = diagnosticText(error);
            return {
                unconfirmed: true,
                result: () => archiveText("restoreUnconfirmed", { reason: readText(reason) }),
            };
        } finally {
            if (current()) account.restoring.delete(target.id);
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
        return inline ? { result: resultMessage(outcome) } : {};
    }

    function settleCloud(
        account: AccountResults,
        attempt: CloudArchiveAttempt,
        outcome: ResultOutcome,
    ) {
        if (!owns(account) || account.cloudArchives.get(attempt.target.id) !== attempt) return {};
        account.cloudArchives.delete(attempt.target.id);
        const inline = attempt.inline();
        account.record(attempt.key, attempt.target, outcome, !inline && canBubble?.() === true);
        return inline ? { result: resultMessage(outcome) } : {};
    }

    async function submitCloud(
        account: AccountResults,
        attempt: CloudArchiveAttempt,
        submit: () => Promise<unknown>,
        retry = false,
    ): Promise<{ result?: LiveText; unconfirmed?: boolean }> {
        if (!owns(account)) return {};
        const previous = account.cloudArchives.get(attempt.target.id);
        if (previous && (!retry || previous.archived !== attempt.archived)) return {};
        const current = previous ? { ...attempt, key: previous.key } : attempt;
        account.cloudArchives.set(attempt.target.id, current);
        const outcome = await submit()
            .then((reply) => cloudArchiveOutcome(reply, current))
            .catch(() => undefined);
        if (!owns(account) || account.cloudArchives.get(attempt.target.id) !== current) return {};
        return outcome ? settleCloud(account, current, outcome) : { unconfirmed: true };
    }

    function cloudArchiveTargets(scope: string) {
        const account = results.active.value;
        if (!account || account.scope !== scope || !owns(account)) return [];
        return [...account.cloudArchives.values()].map(({ threadId }) => threadId);
    }

    function observeCloudArchive(
        scope: string,
        id: string,
        archived: boolean,
        resolution?: "settled",
    ) {
        const account = results.active.value;
        if (!account || account.scope !== scope || !owns(account)) return;
        const attempt = account.cloudArchives.get(id);
        if (attempt?.archived === archived)
            settleCloud(account, attempt, { kind: archived ? "archived" : "restored" });
        else if (attempt && resolution === "settled") account.cloudArchives.delete(id);
    }

    return {
        active: results.active,
        archive,
        restore,
        submitCloud,
        cloudArchiveTargets,
        observeCloudArchive,
        reconcile,
        retryLost,
        mount,
        owns,
    };
}

export type DesktopResults = ReturnType<typeof bindDesktopResults>;

function archiveOutcome(item: Pick<ArchiveItem, "status" | "message">): ResultOutcome | undefined {
    if (item.status === "undone") return { kind: "restored" };
    if (item.status === "archived" || item.status === "verified") return { kind: "archived" };
    if (item.status === "newInput" || item.status === "rejected")
        return {
            kind: "archive-rejected",
            message: item.message ?? (() => archiveText("hostRejected")),
        };
    return undefined;
}

function cloudArchiveOutcome(
    value: unknown,
    attempt: CloudArchiveAttempt,
): ResultOutcome | undefined {
    if (attempt.archived) {
        const { item } = (value ?? {}) as { item?: ArchiveItem };
        return item?.id === attempt.target.id ? archiveOutcome(item) : undefined;
    }
    if ((value as { pending?: boolean } | undefined)?.pending) return;
    return restoreOutcome(value);
}

function restoreOutcome(value: unknown): ResultOutcome {
    const { restored, message } = (value ?? {}) as { restored?: boolean; message?: string };
    if (restored === true)
        return message ? { kind: "restore-partial", message } : { kind: "restored" };
    if (restored === false && message) return { kind: "restore-rejected", message };
    throw localizedError(() => archiveText("missingReceipt"));
}

function resultMessage(outcome: ResultOutcome) {
    return () => {
        const label = resultLabel(outcome.kind);
        return "message" in outcome
            ? archiveText("outcome", { label, reason: resultReason(outcome) })
            : label;
    };
}
