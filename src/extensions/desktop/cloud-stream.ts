import { object } from "../../object.js";
import {
    type CloudActivity,
    cloudTerminalMessage,
    isLoadedCloudActivity,
} from "../cloud-activity.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { isUuid } from "./identity.js";

type Read = (key: keyof LoadedConversationAtoms) => unknown;
export interface StreamBinding {
    id: string;
    selected?: string;
    verifiedAt?: number;
}

function sameInput(read: Read, turn: string) {
    const request = object<"promptMessageId" | "requestId" | "isTemporaryChat" | "retryPending">(
        read("fY"),
    );
    const ack = object<"isOptimistic" | "omittedErrorChildCount">(object(read("Dm"))?.[turn]);
    return (
        request?.promptMessageId === turn &&
        request.requestId === turn &&
        request.isTemporaryChat === false &&
        request.retryPending === false &&
        ack?.isOptimistic === false &&
        ack.omittedErrorChildCount === 0
    );
}

function receipts(read: Read) {
    return {
        end: object<"streamRequestId" | "status" | "terminalMessageId">(read("rG")),
        result: object<"requestId" | "result" | "terminalMessageId">(read("i4")),
        message: read("MS"),
    };
}

export function startStream(read: Read, turn: string): StreamBinding | undefined {
    const id = read("LT");
    if (
        !isUuid(id) ||
        id === turn ||
        read("H") !== true ||
        read("Od") !== turn ||
        !sameInput(read, turn)
    )
        return;
    const { end, result, message } = receipts(read);
    if (id === end?.streamRequestId || id === result?.requestId || id === message) return;
    return { id };
}

export function observeStream(read: Read, stream: StreamBinding, turn: string) {
    const id = read("LT");
    if (id === null) return read("r4") === null && read("Wb") !== true && read("HZ") == null;
    if (id !== stream.id || !sameInput(read, turn) || read("r4") != null) return false;
    const node = read("Od");
    if (isUuid(node) && node !== turn) stream.selected = node;
    return true;
}

function settled(read: Read, id: string, reply: string) {
    const { end, result, message } = receipts(read);
    return (
        end?.status === "completed" &&
        end.streamRequestId === id &&
        result?.result === "completed" &&
        result.requestId === id &&
        message === id &&
        (end.terminalMessageId == null || end.terminalMessageId === reply) &&
        (result.terminalMessageId == null || result.terminalMessageId === reply)
    );
}

function idle(read: Read) {
    return (
        read("LT") === null &&
        read("F1") === "idle" &&
        read("H") === false &&
        read("xG") === false &&
        read("r4") === null &&
        read("HZ") === null &&
        read("Wb") === false &&
        read("gh") === null &&
        read("iU") === null
    );
}

function normalReply(read: Read, reply: string) {
    const node = object<"message">(object(read("Jv"))?.[reply]);
    const message = object<"id" | "metadata" | "channel" | "recipient" | "update_time">(
        node?.message,
    );
    const data = object<"is_complete" | "finish_details">(message?.metadata);
    return (
        message?.id === reply &&
        message.channel === "final" &&
        message.recipient === "all" &&
        message.update_time === null &&
        data?.is_complete === true &&
        object<"type">(data.finish_details)?.type === "stop" &&
        ![
            "async_source",
            "is_temporal_turn",
            "trigger_async_ux",
            "codex_request_user_input_async",
            "jit_plugin_data",
            "elicitation_metadata",
            "stopped_response",
        ].some((key) => Boolean(data[key]))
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
    const dated = sameFinalReply(activity, cached);
    if (dated) return { ...confirmed, phase: dated, replyAt: dated.at };
    if (
        read("Od") !== reply ||
        !stream ||
        stream.selected !== reply ||
        !sameInput(read, turnId) ||
        !idle(read)
    )
        return activity;
    if (!settled(read, stream.id, reply) || !normalReply(read, reply)) return activity;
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
            reason: "本轮执行已结束，等待你审阅结果。",
        },
    };
}
