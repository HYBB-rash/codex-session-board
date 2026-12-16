import { object } from "../../object.js";
import { cloudActivity, cloudTerminalMessage, validCloudRetry } from "../cloud-activity.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { activeRequest, cloudExecutionStatus } from "./cloud-stream.js";
import { isUuid } from "./identity.js";

type Read = (key: keyof LoadedConversationAtoms) => unknown;
export type IdleReply = NonNullable<ReturnType<typeof idleReply>>;

export function idleReply(get: Read) {
    if (get("H") !== false || get("LT") !== null || get("xG") !== false || get("fl") !== true)
        return;
    const reply = get("Od");
    if (!isUuid(reply)) return;
    const end = object<"streamRequestId">(get("rG"));
    return {
        reply,
        attempt: get("R1"),
        request: end?.streamRequestId,
        origin: get("uh"),
        project: get("zn"),
    };
}

function replacedReply(tree: Record<string, unknown>, turn: string, reply: string) {
    const root = object<"id" | "message" | "children" | "parent">(tree[turn]);
    const prompt = object<"id" | "status">(root?.message);
    if (
        root?.id !== turn ||
        prompt?.id !== turn ||
        prompt.status !== "finished_successfully" ||
        !Array.isArray(root.children)
    )
        return;
    const prior = cloudActivity({ mapping: tree, current_node: reply }, false);
    if (prior?.turnId !== turn || prior.handoff || prior.waiting || !prior.promptAt) return;
    if ((prior.pendingReply ?? cloudTerminalMessage(prior.phase ?? undefined)) !== reply) return;
    return {
        turnId: turn,
        promptAt: prior.promptAt,
        parent: root.parent,
        ancestors: prior.ancestors ?? [],
    };
}

function starting(get: Read, old: IdleReply) {
    return (
        get("fl") === true &&
        get("uh") === old.origin &&
        get("zn") === old.project &&
        get("xG") === true &&
        get("iU") === null &&
        get("HZ") === null &&
        get("Wb") === false &&
        get("gh") === null &&
        cloudExecutionStatus(get) === null &&
        get("stopping") !== true
    );
}

export function regeneration(get: Read, old: IdleReply) {
    const turn = get("Od"),
        submission = object<"requestId">(get("fY"))?.requestId;
    if (!isUuid(turn) || !isUuid(submission) || turn === old.reply || !starting(get, old)) return;
    const stream = activeRequest(get, turn, submission);
    if (
        !stream ||
        !isUuid(stream.attempt) ||
        stream.attempt === old.attempt ||
        stream.id === old.request
    )
        return;
    const proof = { previous: old.reply, attempt: stream.attempt, request: stream.id };
    if (!validCloudRetry(proof, turn)) return;
    const tree = object(get("Jv"));
    if (!tree || (submission !== turn && Object.hasOwn(tree, submission))) return;
    const replaced = replacedReply(tree, turn, old.reply);
    if (!replaced) return;
    return { ...replaced, proof, stream, priorMessages: new Set(Object.keys(tree)) };
}
