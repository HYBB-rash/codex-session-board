import MarkdownIt from "markdown-it";
import { historyIssue } from "../i18n/wire/history.js";
import { finalAnswer } from "./activity.js";
import {
    cursorPages,
    type DesktopConnection,
    type HostConnection,
    type ThreadId,
    type Turn,
} from "./desktop/connection.js";

const markdown = new MarkdownIt({ html: false }).disable("image");
markdown.validateLink = (input) => {
    try {
        const url = new URL(input);
        return (
            ["http:", "https:"].includes(url.protocol) &&
            Boolean(url.hostname) &&
            !url.username &&
            !url.password
        );
    } catch {
        return false;
    }
};

function reviewAnswer(turn: Turn | undefined) {
    if (!turn || turn.error || turn.itemsView === "notLoaded") return;
    const last = turn.items.findLast(
        ({ type }) => type === "agentMessage" || type === "userMessage",
    );
    if (last?.type !== "agentMessage" || last.phase !== "final_answer" || !last.id) return;
    return typeof last.text === "string" && last.text === finalAnswer(turn) ? last : undefined;
}

const excerptMarkdown = new MarkdownIt({ html: false });

export function plainAnswer(text: string) {
    const parts: string[] = [];
    for (const block of excerptMarkdown.parse(text.slice(0, 2048), {})) {
        if (block.type !== "inline") continue;
        for (const token of block.children ?? []) {
            if (token.type === "text" || token.type === "code_inline") parts.push(token.content);
            if (token.type.endsWith("break")) parts.push(" ");
        }
        parts.push(" ");
    }
    const plain = parts
        .join("")
        .replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ")
        .trim();
    const chars = Array.from(plain);
    if (chars.length > 160) return `${chars.slice(0, 159).join("").trimEnd()}…`;
    return plain || undefined;
}

export function reviewExcerpt(latest: Turn | undefined, confirmed: Turn | undefined) {
    const answer = reviewAnswer(latest);
    const check = reviewAnswer(confirmed);
    if (
        !answer?.text ||
        latest?.id !== confirmed?.id ||
        answer.id !== check?.id ||
        answer.text !== check.text
    )
        return;
    try {
        return plainAnswer(answer.text);
    } catch {
        return undefined;
    }
}

export function turnHead(turn: Turn | undefined): string {
    return JSON.stringify(turn ? [turn.id, turn.status] : null);
}

export function verifiedTurn({ data, nextCursor }: { data: Turn[]; nextCursor: string | null }) {
    const [turn] = data;
    if (data.length > 1 || (!turn && nextCursor !== null)) throw new Error(historyIssue.page);
    if (!turn) return;
    if (typeof turn.id !== "string" || !turn.id || turn.id.length > 128 || /\p{Cc}/u.test(turn.id))
        throw new Error(historyIssue.turn);
    if (!["completed", "inProgress", "interrupted", "failed"].includes(turn.status))
        throw new Error(historyIssue.unknown);
    return turn;
}

async function threadRunning(
    desktop: DesktopConnection,
    connection: HostConnection,
    id: ThreadId,
): Promise<boolean> {
    const { status } = await desktop.read(connection, id, false);
    if (status.type === "active") return true;
    if (status.type === "idle" || status.type === "notLoaded") return false;
    throw new Error(historyIssue.status);
}

export async function previewReply(
    desktop: DesktopConnection,
    connection: HostConnection,
    id: ThreadId,
) {
    for (let attempt = 0; attempt < 2; attempt++) {
        const running = await threadRunning(desktop, connection, id);
        const pages = cursorPages(
            (cursor) => desktop.turns(connection, id, "summary", cursor),
            historyIssue.cursor,
        );
        let latest: Turn | undefined;
        let answer: { turnId: string; html: string } | undefined;
        for await (const page of pages) {
            const turn = verifiedTurn(page);
            latest ??= turn;
            const text = finalAnswer(turn);
            if (!turn || !text) continue;
            answer = { turnId: turn.id, html: markdown.render(text) };
            break;
        }
        const check = verifiedTurn(await desktop.turns(connection, id, "notLoaded"));
        const after = await threadRunning(desktop, connection, id);
        if (turnHead(latest) === turnHead(check) && running === after) {
            const inProgress = after || latest?.status === "inProgress";
            return { turnId: answer?.turnId ?? null, html: answer?.html ?? null, inProgress };
        }
    }
    throw new Error(historyIssue.changed);
}
