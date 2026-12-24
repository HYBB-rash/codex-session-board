import { historyIssue } from "../i18n/wire/history.js";
import { finalAnswer } from "./activity.js";
import type { DesktopConnection, Turn } from "./desktop/connection.js";
import { turnHead, verifiedTurn } from "./preview.js";

type ReadPage = (
    view: "summary" | "notLoaded",
    cursor: string | null,
) => ReturnType<DesktopConnection["turns"]> | undefined;

export type ReplyTimeRead = { time: number | null } | { pending: true };

function completionTime(turn: Turn): number | null {
    const value = turn.completedAt;
    return typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value > 0 &&
        value <= 8640000000000
        ? value
        : null;
}

export function createReplyTimeRead() {
    const cursors = new Set<string>();
    let cursor: string | null = null;
    let head: string | undefined;
    let result: { time: number | null } | undefined;

    function accept(page: Awaited<ReturnType<DesktopConnection["turns"]>>) {
        const turn = verifiedTurn(page);
        head ??= turnHead(turn);
        if (turn && finalAnswer(turn)) result = { time: completionTime(turn) };
        else if (page.nextCursor === null) result = { time: null };
        else {
            if (cursors.has(page.nextCursor)) throw new Error(historyIssue.cursor);
            cursors.add(page.nextCursor);
            cursor = page.nextCursor;
        }
    }

    return async function read(next: ReadPage): Promise<ReplyTimeRead> {
        while (!result) {
            const request = next("summary", cursor);
            if (!request) return { pending: true };
            accept(await request);
        }
        if (cursor === null) return result;
        const request = next("notLoaded", null);
        if (!request) return { pending: true };
        if (turnHead(verifiedTurn(await request)) !== head) throw new Error(historyIssue.changed);
        return result;
    };
}
