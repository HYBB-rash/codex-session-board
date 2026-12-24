import { cloudIssue } from "../i18n/wire/cloud.js";
import { object } from "../object.js";
import { type Phase, runtimePhase, runtimeState } from "./activity.js";
import type { ArchiveTextMessage, ArchiveTranscript } from "./archive-transcript.js";
import {
    answersRequests,
    type RequestIdentity,
    type ResponsePath,
    requestOnMessage,
    turnRequests,
} from "./cloud-requests.js";
import { isUuid } from "./desktop/identity.js";
import { type RecentMessage, recentMessage } from "./recent-message.js";

export const expiredCloudEvidenceMessage = cloudIssue.expiredEvidence;
export type CloudRecordEvidence = { id: string; since: number; at: number };

export interface CloudRetry {
    previous: string;
    attempt: string;
    request: string;
}

export function validCloudRetry(value: unknown, turn: unknown): value is CloudRetry {
    const retry = object<keyof CloudRetry>(value);
    if (!retry || Object.keys(retry).length !== 3) return false;
    const keys = [retry.previous, retry.attempt, retry.request, turn];
    return keys.every(isUuid) && new Set(keys).size === keys.length;
}

export type CloudActivity = {
    retry?: CloudRetry;
    turnId: string | null;
    promptAt?: number;
    ancestors?: readonly string[];
    replyAt: number | null;
    recordEvidence?: CloudRecordEvidence;
    handoff?: true;
    handoffMessage?: string;
    handoffMessageCreatedAt?: number;
    resolvedRequests?: readonly string[];
    requests?: readonly RequestIdentity[];
    responses?: ResponsePath;
    pendingReply?: string;
    checkingReply?: true;
    verifiedReply?: string;
    waiting?: "approval" | "input";
} & (
    | { phase: Phase | null; unattributedInterruptionAt?: never }
    | { phase: null; unattributedInterruptionAt: number | null }
);

export interface CloudTurnHint {
    turnId: string;
    terminal: boolean;
}

export type LoadedCloudActivity = CloudActivity & { phase: Phase & { at: number } };

export type UndatedCloudCompletion = CloudActivity & {
    verifiedReply: string;
    phase: Phase & { state: "review"; terminal: true; at: null };
};

export function isUndatedCloudCompletion(
    activity:
        | { phase?: Phase | null; turnId?: unknown; verifiedReply?: unknown; replyAt?: unknown }
        | null
        | undefined,
): activity is UndatedCloudCompletion {
    const phase = activity?.phase;
    return Boolean(
        typeof activity?.verifiedReply === "string" &&
            activity.verifiedReply &&
            activity.turnId &&
            phase?.turnId === activity.turnId &&
            phase.terminal &&
            phase.state === "review" &&
            phase.at === null &&
            activity.replyAt === null &&
            phase.key ===
                JSON.stringify([activity.turnId, "review", ["message", activity.verifiedReply]]),
    );
}

export function isCloudWait(
    activity: { waiting?: unknown; phase?: Phase | null; turnId?: unknown } | null | undefined,
) {
    return (
        (activity?.waiting === "input" || activity?.waiting === "approval") &&
        activity.phase?.state === "blocked" &&
        !activity.phase.terminal &&
        activity.phase.turnId === activity.turnId
    );
}

export function resolvedCloudWait(cached: CloudActivity, current: CloudActivity) {
    return (
        isCloudWait(cached) &&
        cached.phase &&
        cached.turnId === current.turnId &&
        cached.promptAt === current.promptAt &&
        (cached.requests
            ? answersRequests(cached.requests, current.responses)
            : current.resolvedRequests?.includes(cached.phase.key))
    );
}

export function isLoadedCloudActivity(
    activity: CloudActivity | null,
    { turnId, terminal }: CloudTurnHint,
): activity is LoadedCloudActivity {
    const phase = activity?.phase;
    if (
        activity?.turnId !== turnId ||
        phase?.turnId !== turnId ||
        phase.terminal !== terminal ||
        typeof phase.at !== "number" ||
        cloudTime(phase.at) === null
    )
        return false;
    if (!terminal) return phase.state === "in_progress";
    if (phase.state === "review") return phase.at === activity.replyAt;
    return phase.state === "blocked" && validEarlierReply(activity.replyAt, phase.at);
}

export function cloudTerminalMessage(phase?: Phase): string | undefined {
    if (!phase?.terminal) return;
    try {
        const key: unknown = JSON.parse(phase.key);
        if (
            Array.isArray(key) &&
            Array.isArray(key[2]) &&
            key[2][0] === "message" &&
            typeof key[2][1] === "string"
        )
            return key[2][1];
    } catch {
        return;
    }
    return undefined;
}

function validEarlierReply(replyAt: number | null, terminalAt: number) {
    return (
        replyAt === null ||
        (typeof replyAt === "number" && cloudTime(replyAt) !== null && replyAt <= terminalAt)
    );
}

type Message = NonNullable<ReturnType<typeof message>>;

export function cloudTime(value: unknown): number | null {
    const seconds = typeof value === "string" ? Date.parse(value) / 1000 : value;
    return typeof seconds === "number" &&
        Number.isFinite(seconds) &&
        seconds > 0 &&
        seconds <= 8640000000000
        ? seconds
        : null;
}

function message(value: unknown) {
    return object<
        | "id"
        | "author"
        | "status"
        | "recipient"
        | "channel"
        | "metadata"
        | "content"
        | "end_turn"
        | "create_time"
        | "update_time"
    >(value);
}

function selectedMessages(value: unknown): Message[] | null {
    const detail = object<"mapping" | "current_node">(value);
    const mapping = object(detail?.mapping);
    if (!mapping || typeof detail?.current_node !== "string") return null;
    const seen = new Set<string>();
    const messages: Message[] = [];
    let id: unknown = detail.current_node;
    while (typeof id === "string") {
        if (seen.has(id) || seen.size >= 5000 || !Object.hasOwn(mapping, id)) return null;
        const node = object<"parent" | "message">(mapping[id]);
        if (!node) return null;
        seen.add(id);
        const entry = message(node.message);
        if (entry) messages.push(entry);
        id = node.parent;
    }
    return id == null ? messages : null;
}

const role = (entry: Message) => object<"role">(entry.author)?.role;
const meta = (entry: Message) =>
    object<
        | "finish_details"
        | "is_visually_hidden_from_conversation"
        | "is_complete"
        | "clientOnlyMessage"
        | "stopped_response"
        | "post_response_feedback"
    >(entry.metadata);
const visible = (entry: Message) => meta(entry)?.is_visually_hidden_from_conversation !== true;
const visiblePrompt = (entry: Message) => role(entry) === "user" && visible(entry);

function visibleAssistant(entry: Message) {
    const metadata = meta(entry);
    return (
        role(entry) === "assistant" &&
        visible(entry) &&
        (!metadata || !Object.hasOwn(metadata, "post_response_feedback"))
    );
}

function archiveText(entry: Message): ArchiveTextMessage | undefined {
    const user = visiblePrompt(entry);
    const assistant =
        visibleAssistant(entry) &&
        (entry.channel == null || entry.channel === "final") &&
        (entry.recipient == null || entry.recipient === "all");
    const content = object<"content_type" | "parts">(entry.content);
    if (
        typeof entry.id !== "string" ||
        (!user && !assistant) ||
        (content?.content_type !== "text" && content?.content_type !== "multimodal_text") ||
        !Array.isArray(content.parts)
    )
        return;
    return {
        id: entry.id,
        role: user ? "userMessage" : "agentMessage",
        text: content.parts.filter((part) => typeof part === "string").join("\n"),
    };
}

export function cloudArchiveTranscript(detail: unknown): ArchiveTranscript {
    const branch = selectedMessages(detail);
    if (!branch) throw new Error(cloudIssue.missingRecord);
    const turns: ArchiveTranscript["turns"] = [];
    let turn: ArchiveTranscript["turns"][number] | undefined;
    for (const entry of branch.reverse()) {
        const message = archiveText(entry);
        if (!message) continue;
        if (message.role === "userMessage" || !turn) {
            turn = { id: message.id, messages: [] };
            turns.push(turn);
        }
        if (message.text.trim()) turn.messages.push(message);
    }
    return { turns };
}

function interruption(entry: Message) {
    const finish = object<"type" | "reason">(meta(entry)?.finish_details);
    return finish?.type === "interrupted" ? finish : undefined;
}

function finalReply(entry: Message): boolean {
    const content = object<"parts">(entry.content);
    return (
        visibleAssistant(entry) &&
        !interruption(entry) &&
        !meta(entry)?.clientOnlyMessage &&
        !meta(entry)?.stopped_response &&
        !requestOnMessage(entry) &&
        entry.status === "finished_successfully" &&
        entry.end_turn === true &&
        (entry.recipient == null || entry.recipient === "all") &&
        (entry.channel == null || entry.channel === "final") &&
        meta(entry)?.is_complete !== false &&
        Array.isArray(content?.parts) &&
        content.parts.some((part) => typeof part === "string" && part.trim().length > 0)
    );
}

export function recentCloudMessages(detail: unknown): RecentMessage[] {
    const messages: RecentMessage[] = [];
    for (const entry of selectedMessages(detail) ?? []) {
        if (meta(entry)?.clientOnlyMessage || (!visiblePrompt(entry) && !finalReply(entry)))
            continue;
        const message = archiveText(entry);
        const text = message?.text.trim();
        if (!message || !text) continue;
        messages.push(recentMessage(message.role === "userMessage" ? "user" : "assistant", text));
        if (messages.length === 12) break;
    }
    return messages.reverse();
}

export function cloudReviewText(detail: unknown, messageId: string) {
    const latest = selectedMessages(detail)?.[0];
    if (latest?.id !== messageId || !finalReply(latest)) return;
    return archiveText(latest)?.text;
}

function terminalStatus(entry: Message) {
    if (!visibleAssistant(entry)) return null;
    const stopped = interruption(entry);
    if (stopped?.reason === "server_error" && typeof entry.id === "string" && entry.id)
        return "failed";
    if (stopped) return "interrupted";
    return typeof entry.id === "string" && entry.id && finalReply(entry) ? "completed" : null;
}

function latestTerminal(messages: Message[], promptIndex: number) {
    for (const entry of messages.slice(0, promptIndex)) {
        if (role(entry) === "user" || role(entry) === "tool") return;
        const status = terminalStatus(entry);
        if (status) return { entry, status };
        if (
            visibleAssistant(entry) &&
            object<"content_type">(entry.content)?.content_type !== "reasoning_recap"
        )
            return;
    }
    return undefined;
}

function promptOnBranch(messages: Message[], firstTurnOnly?: true) {
    const index = messages.findIndex(visiblePrompt);
    return firstTurnOnly && messages.slice(index + 1).some(visiblePrompt) ? -1 : index;
}

function terminalTime(terminal: ReturnType<typeof latestTerminal>) {
    return (
        cloudTime(terminal?.entry.update_time) ??
        (terminal?.status === "failed" ? cloudTime(terminal.entry.create_time) : null)
    );
}

function observedCloudPhase(
    activity: Pick<CloudActivity, "promptAt" | "ancestors" | "replyAt"> & { turnId: string },
    terminal: ReturnType<typeof latestTerminal>,
    running: boolean,
): CloudActivity {
    const { turnId, promptAt } = activity;
    const status = running ? "inProgress" : terminal?.status;
    const at = running ? (promptAt ?? null) : terminalTime(terminal);
    if (at !== null && promptAt !== undefined && at < promptAt) return { ...activity, phase: null };
    if (status === "interrupted")
        return { ...activity, phase: null, unattributedInterruptionAt: at };
    if (status === "completed" && at === null && typeof terminal?.entry.id === "string")
        return { ...activity, phase: null, pendingReply: terminal.entry.id };
    if (status === "failed" && at === null)
        return { ...activity, phase: null, unattributedInterruptionAt: null };
    const decision =
        status && runtimeState({ type: running ? "active" : "idle" }, { status, completedAt: at });
    const phase = decision
        ? {
              ...decision,
              turnId,
              key: JSON.stringify([
                  turnId,
                  decision.state,
                  terminal ? ["message", terminal.entry.id] : [],
              ]),
              at,
              terminal: !running,
          }
        : null;
    return { ...activity, phase };
}

export function runningCloudPhase(turnId: string, promptAt: number) {
    return observedCloudPhase({ turnId, promptAt, replyAt: null }, undefined, true).phase;
}

export function hasCloudHandoff(entry: unknown) {
    const data = object<"metadata">(entry)?.metadata;
    return object<"trigger_async_ux">(data)?.trigger_async_ux === true;
}

export function cloudActivity(
    value: unknown,
    running: boolean,
    firstTurnOnly?: true,
): CloudActivity | null {
    const messages = selectedMessages(value);
    if (!messages) return null;
    const promptIndex = promptOnBranch(messages, firstTurnOnly);
    const reply = messages.find(finalReply);
    const replyAt = cloudTime(reply?.update_time);
    const prompt = messages[promptIndex];
    if (typeof prompt?.id !== "string" || !prompt.id) return { turnId: null, phase: null, replyAt };
    const promptAt = cloudTime(prompt.create_time);
    const ancestors = messages
        .slice(promptIndex + 1)
        .flatMap(({ id }) => (typeof id === "string" && id ? [id] : []));
    const turn = messages.slice(0, promptIndex);
    const { request, evidence } = turnRequests(turn, prompt.id);
    const handoff = turn.some(hasCloudHandoff);
    const activity = {
        turnId: prompt.id,
        ...evidence,
        ...(promptAt !== null && { promptAt }),
        ancestors,
        replyAt,
    };
    const terminal = running ? undefined : latestTerminal(messages, promptIndex);
    if (terminal && terminal.status !== "completed")
        return observedCloudPhase(activity, terminal, false);
    const current = handoff ? { ...activity, handoff: true as const } : activity;
    if (request) {
        const { waiting } = request;
        const reason = waiting === "approval" ? cloudIssue.approval : cloudIssue.answer;
        return {
            ...current,
            waiting,
            phase: {
                turnId: prompt.id,
                state: "blocked",
                terminal: false,
                at: null,
                reason,
                key: request.key,
            },
        };
    }
    if (handoff && !running) return { ...current, phase: null, replyAt: null };
    return observedCloudPhase(current, terminal, running);
}

export function stoppedCloudActivity(value: unknown, turnId: string): CloudActivity | undefined {
    const messages = selectedMessages(value);
    if (!messages) return;
    const index = promptOnBranch(messages);
    const prompt = messages[index];
    if (prompt?.id !== turnId) return;
    const terminal = latestTerminal(messages, index);
    if (
        terminal?.status !== "interrupted" ||
        interruption(terminal.entry)?.reason !== "client_stopped"
    )
        return;
    const at = terminalTime(terminal);
    const promptAt = cloudTime(prompt.create_time);
    if (at === null || promptAt === null || at < promptAt) return;
    const output = messages.slice(0, index);
    if (output.some(hasCloudHandoff) || turnRequests(output, turnId).request) return;
    const prior = messages.slice(index + 1);
    const phase = runtimePhase(
        { type: "idle" },
        { id: turnId, status: "interrupted", items: [], completedAt: at },
        "user-stop",
    );
    if (!phase) return;
    return {
        turnId,
        promptAt,
        phase,
        ancestors: prior.flatMap(({ id }) => (typeof id === "string" ? [id] : [])),
        replyAt: cloudTime(prior.find(finalReply)?.update_time),
    };
}

export function receiptStoppedCloudActivity(
    value: unknown,
    turnId: string,
    receipt: { end?: unknown; result?: unknown },
): CloudActivity | undefined {
    const messages = selectedMessages(value);
    if (!messages) return;
    const index = promptOnBranch(messages);
    const prompt = messages[index];
    if (prompt?.id !== turnId) return;
    const promptAt = cloudTime(prompt.create_time);
    const end = object<"streamRequestId" | "status">(receipt.end);
    const result = object<"requestId" | "result" | "stoppedResponse">(receipt.result);
    const stopped = object<"promptMessageId" | "leafId">(result?.stoppedResponse);
    if (
        promptAt === null ||
        end?.status !== "interrupted" ||
        result?.result !== "cancelled" ||
        end.streamRequestId !== result.requestId ||
        stopped?.leafId !== turnId ||
        (stopped.promptMessageId !== undefined && stopped.promptMessageId !== turnId)
    )
        return;
    const output = messages.slice(0, index);
    if (output.some(hasCloudHandoff) || turnRequests(output, turnId).request) return;
    const prior = messages.slice(index + 1);
    const phase = {
        turnId,
        state: "review" as const,
        terminal: true as const,
        at: promptAt,
        termination: "user-stop" as const,
        reason: cloudIssue.stopped,
        key: JSON.stringify([turnId, "review", ["terminal", "user-stop"]]),
    };
    return {
        turnId,
        promptAt,
        phase,
        ancestors: prior.flatMap(({ id }) => (typeof id === "string" ? [id] : [])),
        replyAt: cloudTime(prior.find(finalReply)?.update_time),
    };
}
