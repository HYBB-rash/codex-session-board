import type { Thread, Turn } from "./desktop/connection.js";
import type { BoardState } from "./placement.js";
import type { CardRecord } from "./session-record.js";

export const emptyRecord: CardRecord = { note: "", version: 0, inputVersion: 0 };

export interface Phase {
    key: string;
    turnId: string;
    state: RuntimeDecision["state"];
    at: number | null;
    reason: string;
    terminal: boolean;
    termination?: Termination;
    correction?: { input: string; version: number };
    observedOn?: {
        scope: string;
        ledger: string;
        thread: string;
        route: string;
        epoch: string;
        visit: string;
    };
}

interface RuntimeDecision {
    state: Extract<BoardState, "in_progress" | "blocked" | "review">;
    reason: string;
}

export function encodeTurnInput(turnId: string, userItemIds: readonly string[]): string {
    return JSON.stringify([turnId, userItemIds.toSorted()]);
}

export function turnInput(turn: Turn | undefined): string | null {
    if (typeof turn?.id !== "string" || !turn.id.trim() || turn.itemsView === "notLoaded")
        return null;
    const users = turn.items.filter(({ type }) => type === "userMessage").map(({ id }) => id);
    if (
        !users.length ||
        users.some((id) => typeof id !== "string" || !id.trim()) ||
        new Set(users).size !== users.length
    )
        return null;
    return encodeTurnInput(turn.id, users);
}

export function finalAnswer(turn: Turn | undefined): string | null {
    if (turn?.status !== "completed") return null;
    return (
        turn.items.findLast(
            (item) =>
                item.type === "agentMessage" && item.phase === "final_answer" && item.text?.trim(),
        )?.text ?? null
    );
}

function validTime(value: number | null | undefined): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function activeTurn(flags: string[], status: Turn["status"]): RuntimeDecision | null {
    if (status !== "inProgress") return null;
    if (flags.includes("waitingOnApproval"))
        return { state: "blocked", reason: "等待你批准后继续执行。" };
    if (flags.includes("waitingOnUserInput"))
        return { state: "blocked", reason: "执行暂停，等待你回答交互问题。" };
    return { state: "in_progress", reason: "AI 正在执行本轮任务。" };
}

export function runtimeState(
    status: Thread["status"],
    turn: Pick<Turn, "status" | "completedAt">,
): RuntimeDecision | null {
    if (status.type === "active") return activeTurn(status.activeFlags ?? [], turn.status);
    if (status.type === "systemError")
        return { state: "blocked", reason: "执行遇到系统异常，需要处理后继续。" };
    const observedTerminal = status.type === "idle" || status.type === "notLoaded";
    if (!observedTerminal) return null;
    if (turn.status === "completed")
        return { state: "review", reason: "本轮执行已结束，等待你审阅结果。" };
    if (turn.status === "failed")
        return { state: "blocked", reason: "本轮请求失败，需要处理后重试。" };
    if (turn.status === "interrupted")
        return { state: "blocked", reason: "本轮执行已中断，原因尚未核实。" };
    return null;
}

export type Termination = "completed" | "failed" | "interrupted" | "user-stop";

type Boundary = Exclude<Termination, "completed">;

function verifiedDecision(status: Thread["status"], turn: Turn, boundary?: Boundary) {
    const error = status.type === "systemError";
    const interrupted = turn.status === "interrupted";
    if (interrupted && (error || (boundary !== "interrupted" && boundary !== "user-stop")))
        return null;
    if (
        error &&
        turn.status !== "inProgress" &&
        (turn.status !== "failed" || boundary !== "failed")
    )
        return null;
    return interrupted && boundary === "user-stop" && ["idle", "notLoaded"].includes(status.type)
        ? { state: "review" as const, reason: "已确认你停止了本轮执行。" }
        : runtimeState(error && boundary === "failed" ? { type: "idle" } : status, turn);
}

export function runtimePhase(
    status: Thread["status"],
    turn: Turn | undefined,
    boundary?: Boundary,
): Phase | null {
    if (!turn?.id) return null;
    const decision = verifiedDecision(status, turn, boundary);
    if (!decision) return null;
    const termination =
        turn.status === "interrupted"
            ? boundary
            : turn.status === "failed" || turn.status === "completed"
              ? turn.status
              : undefined;
    const terminal = Boolean(termination);
    const error = status.type === "systemError";
    const flags = status.type === "active" ? [...new Set(status.activeFlags)].sort() : [];
    const time =
        terminal || status.type === "systemError"
            ? (turn.completedAt ?? turn.startedAt)
            : turn.startedAt;
    return {
        ...decision,
        ...(termination && { termination }),
        turnId: turn.id,
        key: JSON.stringify([
            turn.id,
            decision.state,
            termination ? ["terminal", termination] : error ? ["systemError"] : flags,
        ]),
        at: validTime(time) ? time : null,
        terminal,
    };
}

export function isExecutionPhase(value: unknown): value is Phase {
    if (!value || typeof value !== "object") return false;
    const { key, turnId, state, at, terminal, reason, termination } = value as Partial<Phase>;
    return (
        typeof key === "string" &&
        typeof turnId === "string" &&
        Boolean(turnId) &&
        (state === "in_progress" || state === "blocked" || state === "review") &&
        (at === null || validTime(at)) &&
        typeof terminal === "boolean" &&
        (termination === undefined ||
            (terminal &&
                key === JSON.stringify([turnId, state, ["terminal", termination]]) &&
                (state === "review"
                    ? termination === "completed" || termination === "user-stop"
                    : state === "blocked" &&
                      (termination === "failed" || termination === "interrupted")))) &&
        typeof reason === "string"
    );
}

export function phaseIsFromTurn(key: string | undefined, turnId: string): boolean {
    return key?.startsWith(`${JSON.stringify([turnId]).slice(0, -1)},`) ?? false;
}
