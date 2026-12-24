import { cloudIssue } from "../../i18n/wire/cloud.js";
import { object } from "../../object.js";
import {
    type CloudActivity,
    cloudTerminalMessage,
    isLoadedCloudActivity,
} from "../cloud-activity.js";
import { isCloudHandoffStatus } from "../cloud-directory.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { isUuid } from "./identity.js";

type Read = (key: keyof LoadedConversationAtoms) => unknown;
export interface StreamBinding {
    id: string;
    attempt: unknown;
    submission?: string;
    lost?: true;
    resumed?: true;
    selected?: string;
    verifiedAt?: number;
    nativeSuccess?: (reply: string) => boolean;
}

function sameRequest(read: Read, turn: string, submission = turn) {
    const request = object<"promptMessageId" | "requestId" | "isTemporaryChat" | "retryPending">(
        read("fY"),
    );
    return (
        request?.promptMessageId === turn &&
        request.requestId === submission &&
        request.isTemporaryChat === false &&
        request.retryPending === false
    );
}

function sameInput(read: Read, turn: string, submission = turn) {
    if (!sameRequest(read, turn, submission)) return false;
    const inputs = object(read("Dm"));
    if (!inputs) return false;
    if (submission !== turn && !Object.hasOwn(inputs, turn)) {
        const node = object<"message">(object(read("Jv"))?.[turn]);
        const prompt = object<"id" | "status" | "author">(node?.message);
        return (
            isUuid(submission) &&
            prompt?.id === turn &&
            prompt.status === "finished_successfully" &&
            object<"role">(prompt.author)?.role === "user"
        );
    }
    const ack = object<"isOptimistic" | "omittedErrorChildCount">(inputs[turn]);
    return ack?.isOptimistic === false && ack.omittedErrorChildCount === 0;
}

function receipts(read: Read) {
    return {
        end: object<"streamRequestId" | "status" | "terminalMessageId">(read("rG")),
        result: object<"requestId" | "result" | "terminalMessageId" | "stoppedResponse">(
            read("i4"),
        ),
        message: read("MS"),
    };
}

function streamIdentity(read: Read, turn: string): StreamBinding | undefined {
    const id = read("LT");
    if (!isUuid(id) || id === turn || read("H") !== true) return;
    const { end, result, message } = receipts(read);
    if (id === end?.streamRequestId || id === result?.requestId || id === message) return;
    return { id, attempt: read("R1") };
}

export function activeRequest(read: Read, turn: string, submission?: string) {
    if (!sameInput(read, turn, submission)) return;
    const stream = streamIdentity(read, turn);
    if (stream && submission) stream.submission = submission;
    return stream;
}

export function provisionalRequest(read: Read, turn: string) {
    const pending = object<"isOptimistic" | "omittedErrorChildCount">(object(read("Dm"))?.[turn]);
    if (
        pending?.isOptimistic !== true ||
        pending.omittedErrorChildCount !== 0 ||
        !sameRequest(read, turn)
    )
        return;
    return streamIdentity(read, turn);
}

export function startStream(read: Read, turn: string) {
    return read("Od") === turn ? activeRequest(read, turn) : undefined;
}

export function continuedRequest(
    read: Read,
    turn: string,
    previous: StreamBinding,
): StreamBinding | undefined {
    const active = activeRequest(read, turn);
    if (
        !active ||
        active.id === previous.id ||
        !isUuid(previous.attempt) ||
        !isUuid(active.attempt) ||
        active.attempt === previous.attempt
    )
        return;
    return { ...active, resumed: true };
}

export function cloudExecutionStatus(read: Read) {
    const status = read("r4");
    return status === 4 ? null : status;
}

export function observeStream(read: Read, stream: StreamBinding, turn: string) {
    if (stream.lost || stream.attempt !== read("R1")) return false;
    const status = cloudExecutionStatus(read);
    if (status != null && !isCloudHandoffStatus(status)) return false;
    const id = read("LT");
    if (id === null) return read("Wb") !== true && read("HZ") == null;
    if (id !== stream.id || !sameInput(read, turn, stream.submission)) return false;
    const node = read("Od");
    if (node !== stream.selected) delete stream.verifiedAt;
    if (isUuid(node) && node !== turn) stream.selected = node;
    return true;
}

export function contradictsSuccess(
    read: Read,
    turn: string,
    reply: string,
    stream?: StreamBinding,
) {
    const prompt = object<"promptMessageId" | "requestId">(read("fY"));
    if (
        prompt &&
        (prompt.promptMessageId !== turn || prompt.requestId !== (stream?.submission ?? turn))
    )
        return true;
    if (!stream) return false;
    if (stream.lost || stream.attempt !== read("R1")) return true;
    if (stream.resumed) return !confirmedStream(read, stream, turn, reply);
    return conflictsWithReply(read, stream, reply);
}

function conflictsWithReply(read: Read, stream: StreamBinding, reply: string) {
    const { end, result, message } = receipts(read);
    return Boolean(
        read("stopping") === true ||
            result?.stoppedResponse != null ||
            (end && (end.streamRequestId !== stream.id || end.status !== "completed")) ||
            (result && (result.requestId !== stream.id || result.result !== "completed")) ||
            (message != null && message !== stream.id) ||
            (result?.terminalMessageId != null && result.terminalMessageId !== reply) ||
            (end?.terminalMessageId != null && end.terminalMessageId !== reply),
    );
}

export function confirmedStream(read: Read, stream: StreamBinding, turn: string, reply: unknown) {
    return cloudExecutionStatus(read) === null && matchesClosedOutput(read, stream, turn, reply);
}

export function matchesClosedOutput(
    read: Read,
    stream: StreamBinding,
    turn: string,
    reply: unknown,
) {
    return (
        typeof reply === "string" &&
        !stream.lost &&
        stream.attempt === read("R1") &&
        stream.selected === reply &&
        sameInput(read, turn, stream.submission) &&
        requestClosed(read) &&
        settled(read, stream.id, reply)
    );
}

function settled(read: Read, id: string, reply: string) {
    return read("MS") === id && completedReceipts(read, id, reply);
}

function completedReceipts(read: Read, id: string, reply: string) {
    const { end, result } = receipts(read);
    return (
        end?.status === "completed" &&
        end.streamRequestId === id &&
        result?.result === "completed" &&
        result.requestId === id &&
        (end.terminalMessageId == null || end.terminalMessageId === reply) &&
        (result.terminalMessageId == null || result.terminalMessageId === reply)
    );
}

function closedOutputStatus(read: Read) {
    const status = cloudExecutionStatus(read);
    const idle = read("F1") === "idle" && read("H") === false;
    const busy = read("xG");
    if (busy === false) return idle && (status === null || isCloudHandoffStatus(status));
    if (busy !== true) return false;
    if (status === 7) return idle;
    return (
        (status === 5 || status === 6) &&
        read("uh") === null &&
        read("F1") === "active-async-turn" &&
        read("H") === true
    );
}

function requestClosed(read: Read) {
    return (
        read("LT") === null &&
        closedOutputStatus(read) &&
        read("HZ") === null &&
        read("Wb") === false &&
        read("gh") === null &&
        read("iU") === null
    );
}

function confirmedReply(read: Read, stream: StreamBinding, turn: string, reply: string) {
    if (
        cloudExecutionStatus(read) !== null ||
        !sameInput(read, turn, stream.submission) ||
        !requestClosed(read)
    )
        return false;
    if (!completedReceipts(read, stream.id, reply)) return false;
    const marker = read("MS");
    const selected = stream.selected;
    if (selected === reply && marker === stream.id) return normalReply(read, reply, stream);
    const missedOutput = selected === undefined && marker === stream.id;
    const missedMarker = selected === reply && marker === null;
    return (
        (missedOutput || missedMarker) &&
        normalReply(read, reply, stream, true) &&
        stream.nativeSuccess?.(reply) === true
    );
}

function normalReply(read: Read, reply: string, stream: StreamBinding, requireExplicit = false) {
    const node = object<"message">(object(read("Jv"))?.[reply]);
    const message = object<"id" | "metadata" | "channel" | "recipient" | "update_time">(
        node?.message,
    );
    const data = object<"is_complete" | "finish_details">(message?.metadata);
    if (
        message?.id !== reply ||
        message.channel !== "final" ||
        message.recipient !== "all" ||
        !data
    )
        return false;
    const hasTimeField = Object.hasOwn(message, "update_time");
    const hasCompleteFlag = Object.hasOwn(data, "is_complete");
    const hasFinishDetails = Object.hasOwn(data, "finish_details");
    if (
        (hasTimeField && message.update_time !== null) ||
        (hasCompleteFlag && data.is_complete !== true) ||
        (hasFinishDetails && object<"type">(data.finish_details)?.type !== "stop") ||
        [
            "async_source",
            "is_temporal_turn",
            "trigger_async_ux",
            "clientOnlyMessage",
            "codex_request_user_input_async",
            "jit_plugin_data",
            "elicitation_metadata",
            "stopped_response",
        ].some((key) => Boolean(data[key]))
    )
        return false;
    return (
        (hasTimeField && hasCompleteFlag && hasFinishDetails) ||
        (!requireExplicit && stream.nativeSuccess?.(reply) === true)
    );
}

function sameFinalReply(activity: CloudActivity, cached: CloudActivity | null | undefined) {
    const { turnId, pendingReply, promptAt } = activity;
    if (!turnId || !cached || !isLoadedCloudActivity(cached, { turnId, terminal: true })) return;
    if (
        cached.phase.state !== "review" ||
        cloudTerminalMessage(cached.phase) !== pendingReply ||
        cached.promptAt !== promptAt
    )
        return;
    return cached.phase;
}

export function resolveReply(
    read: Read,
    activity: CloudActivity,
    cached: CloudActivity | null | undefined,
    stream?: StreamBinding,
): CloudActivity {
    const { pendingReply: reply, turnId } = activity;
    if (!turnId || !reply || activity.unattributedInterruptionAt !== undefined) return activity;
    const { pendingReply, ...confirmed } = activity;
    const unconfirmed = () => {
        if (stream) delete stream.verifiedAt;
        return activity;
    };
    if (contradictsSuccess(read, turnId, reply, stream)) return unconfirmed();
    const dated = sameFinalReply(activity, cached);
    if (dated) return { ...confirmed, phase: dated, replyAt: dated.at };
    if (
        read("Od") !== reply ||
        !stream ||
        !isUuid(stream.attempt) ||
        stream.resumed ||
        !confirmedReply(read, stream, turnId, reply)
    )
        return unconfirmed();
    stream.verifiedAt ??= Date.now();
    if (Date.now() - stream.verifiedAt < 1000) return { ...activity, checkingReply: true };
    const key = JSON.stringify([turnId, "review", ["message", reply]]);
    return {
        ...confirmed,
        verifiedReply: reply,
        phase: {
            turnId,
            key,
            at: null,
            state: "review",
            terminal: true,
            reason: cloudIssue.finished,
        },
    };
}

export function cancelledStream(read: Read, stream: StreamBinding, turn: string) {
    if (
        stream.lost ||
        !isUuid(stream.attempt) ||
        stream.attempt !== read("R1") ||
        !sameRequest(read, turn, stream.submission)
    )
        return false;
    if (!requestClosed(read) || read("xG") !== false || cloudExecutionStatus(read) !== null)
        return false;
    const { end, result, message } = receipts(read);
    const stop = object<"leafId" | "promptMessageId">(result?.stoppedResponse);
    return (
        end?.streamRequestId === stream.id &&
        end.status === "interrupted" &&
        result?.requestId === stream.id &&
        result.result === "cancelled" &&
        message !== stream.id &&
        end.terminalMessageId == null &&
        result.terminalMessageId == null &&
        isUuid(stop?.leafId) &&
        stop.leafId === read("Od") &&
        (stop.promptMessageId === undefined || stop.promptMessageId === turn)
    );
}

type ClosedStop = { state: "closed" | "cancelled"; leaf: string };
export type StopProgress = "clicked" | "stopping" | ClosedStop;

function liveStop(read: Read, stream: StreamBinding, turn: string, seen: StopProgress) {
    if (
        typeof seen !== "string" ||
        read("LT") !== stream.id ||
        !sameInput(read, turn, stream.submission)
    )
        return;
    if (read("stopping") !== true)
        return seen === "clicked" && read("stopping") === false ? seen : undefined;
    if (read("H") === true) return "stopping" as const;
    const { result, message } = receipts(read);
    return seen === "stopping" &&
        result?.requestId === stream.id &&
        result.result === "completed" &&
        message === stream.id
        ? seen
        : undefined;
}

function afterClose(read: Read, id: string, seen: ClosedStop): ClosedStop | undefined {
    const { leaf } = seen;
    const pending = read("stopping") === true;
    if (leaf !== read("Od")) return;
    if (seen.state === "closed" && pending && settled(read, id, leaf)) return seen;
    const { end, result, message } = receipts(read);
    if (
        end?.status !== "completed" ||
        end.streamRequestId !== id ||
        message !== id ||
        end.terminalMessageId != null ||
        result?.requestId !== null ||
        result.result !== "cancelled" ||
        result.terminalMessageId != null
    )
        return;
    if (seen.state === "closed" && pending && result.stoppedResponse == null) return seen;
    const response = object<"leafId">(result.stoppedResponse);
    if (response?.leafId !== leaf || Object.keys(response).length !== 1) return;
    if (seen.state === "cancelled") return seen;
    return pending ? { state: "cancelled", leaf } : undefined;
}

export function observeNativeStop(
    read: Read,
    stream: StreamBinding,
    turn: string,
    seen: StopProgress,
): StopProgress | undefined {
    if (
        read("R1") !== stream.attempt ||
        !sameRequest(read, turn, stream.submission) ||
        cloudExecutionStatus(read) !== null
    )
        return;
    if (read("LT") !== null) return liveStop(read, stream, turn, seen);
    if (!requestClosed(read) || seen === "clicked") return;
    if (seen !== "stopping") return afterClose(read, stream.id, seen);
    const leaf = read("Od");
    if (
        read("stopping") !== true ||
        !isUuid(leaf) ||
        leaf === turn ||
        !sameInput(read, turn, stream.submission)
    )
        return;
    return settled(read, stream.id, leaf) ? { state: "closed", leaf } : undefined;
}
