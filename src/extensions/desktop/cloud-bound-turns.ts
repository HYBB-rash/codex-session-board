import { object, sameJsonValue } from "../../object.js";
import {
    type CloudActivity,
    cloudTerminalMessage,
    cloudTime,
    hasCloudHandoff,
    isCloudWait,
    isLoadedCloudActivity,
    receiptStoppedCloudActivity,
    resolvedCloudWait,
    stoppedCloudActivity,
} from "../cloud-activity.js";
import { type CloudConversation, isCloudHandoffStatus } from "../cloud-directory.js";
import { additionalRequests, requestOnMessage } from "../cloud-requests.js";
import { nativeContextSibling } from "./cloud-context.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { writableCloudOrigin } from "./cloud-mutation.js";
import {
    type IdleReply,
    idleReply,
    type RetryBranch,
    regeneratedContext,
    regeneration,
} from "./cloud-regeneration.js";
import {
    activeRequest,
    cancelledStream,
    cloudExecutionStatus,
    confirmedStream,
    continuedRequest,
    contradictsSuccess,
    matchesClosedOutput,
    observeNativeStop,
    observeStream,
    provisionalRequest,
    resolveReply,
    type StopProgress,
    type StreamBinding,
    startStream,
} from "./cloud-stream.js";
import { isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

export type NativeReplyCheck = (
    id: ThreadId,
    turn: string,
    reply: string,
    prior: ReadonlySet<string>,
) => boolean;

type Reader = Pick<DesktopScope, "get">;
type Access = (name: keyof LoadedConversationAtoms) => unknown;
interface Binding {
    turnId: string;
    promptAt: number;
    parent: unknown;
    origin: string | null;
    projectId: string | null;
    expires: number;
    ancestors: readonly string[];
    handoff?: true;
    handoffMessage?: { id: string; createdAt: number | null };
    late?: { id: string; attempt: string };
    output?: { path: string[]; at: unknown };
    backgroundOnly?: true;
    wait?: { activity: CloudActivity; closed: boolean };
    terminal?: string;
    missingUntil?: number;
    stop?: {
        request: StreamBinding;
        head: string;
        until: number;
        leaf?: string;
        progress?: StopProgress | undefined;
    };
    stream?: StreamBinding | undefined;
    retry?: RetryBranch;
    priorMessages?: ReadonlySet<string> | undefined;
}

function singleChild(
    tree: Record<string, unknown>,
    children: unknown[],
    child: string | undefined,
    id: string,
    turn: string,
    requiredContext: string | undefined,
    retry?: RetryBranch,
) {
    if (retry && id === turn)
        children = children.filter(
            (item) => typeof item !== "string" || !retry.priorMessages.has(item),
        );
    if (child === undefined) return children.length === 0 && requiredContext === undefined;
    if (children.length === 1) return children[0] === child && requiredContext === undefined;
    return (
        id === turn &&
        children.length === 2 &&
        children.includes(child) &&
        (retry
            ? regeneratedContext(
                  tree,
                  children.find((v) => v !== child),
                  child,
                  turn,
              ) && !requiredContext
            : nativeContextSibling(
                  tree,
                  children.find((value) => value !== child),
                  turn,
                  child,
                  requiredContext,
              ))
    );
}

function contextRequired(id: string, turn: string, through: string, path: string[]) {
    return id === turn && through !== turn && !path.includes(through) ? through : undefined;
}

export function selectedPath(
    mapping: unknown,
    node: unknown,
    turn: string,
    through = turn,
    retry?: RetryBranch,
) {
    if (retry && retry.turnId !== turn) return;
    const tree = object(mapping);
    const path: string[] = [];
    let id = node;
    let child: string | undefined;
    for (let depth = 0; tree && depth < 500 && typeof id === "string"; depth++) {
        if (id !== turn && retry?.priorMessages.has(id)) return;
        const entry = object<"id" | "message" | "parent" | "children">(tree[id]);
        const message = object<"id" | "create_time">(entry?.message);
        if (entry?.id !== id || message?.id !== id || !Array.isArray(entry.children)) return;
        const requiredContext = contextRequired(id, turn, through, path);
        if (!singleChild(tree, entry.children, child, id, turn, requiredContext, retry)) return;
        if (id === turn) return { parent: entry.parent, at: message.create_time, path };
        path.push(id);
        child = id;
        id = entry.parent;
    }
    return undefined;
}

function acceptedInput(get: Access, turnId: string) {
    const ack = object<"isOptimistic" | "omittedErrorChildCount">(object(get("Dm"))?.[turnId]);
    return ack?.isOptimistic === false && !ack.omittedErrorChildCount && get("iU") === null;
}

function bindRequest(get: Access, turn: string, tree: object, inherited?: string) {
    const atInput = get("Od") === turn;
    const request = atInput ? startStream(get, turn) : activeRequest(get, turn);
    if (!request) return;
    const priorMessages = atInput ? new Set(Object.keys(tree)) : undefined;
    if (atInput && request.id !== inherited) return { stream: request, priorMessages };
    if (isUuid(request.attempt))
        return { late: { id: request.id, attempt: request.attempt }, priorMessages };
    return;
}

function bind(get: Access, id: ThreadId, activity: CloudActivity, inherited?: string) {
    const { turnId, promptAt } = activity;
    const origin = get("uh");
    const projectId = get("zn");
    if (
        !isUuid(turnId) ||
        !promptAt ||
        !isLoadedCloudActivity(activity, { turnId, terminal: false })
    )
        return;
    if (get("jS") !== id || get("fl") !== true || !acceptedInput(get, turnId)) return;
    if (
        (origin !== null && origin !== "tpp") ||
        (projectId !== null && typeof projectId !== "string")
    )
        return;
    const tree = object(get("Jv"));
    const input = selectedPath(tree, get("Od"), turnId);
    if (!tree || !input || input.at !== promptAt) return;
    return {
        turnId,
        promptAt,
        parent: input.parent,
        origin,
        projectId,
        ancestors: activity.ancestors ?? [],
        ...bindRequest(get, turnId, tree, inherited),
        expires: Date.now() + 1800000,
    };
}

function eligible(row: CloudConversation, bound: Binding, get: Access) {
    return (
        !row.archived &&
        !row.storedOnly &&
        writableCloudOrigin(row.origin) &&
        row.origin === bound.origin &&
        row.projectId === bound.projectId &&
        get("fl") === true &&
        get("jS") === row.id &&
        get("uh") === row.origin &&
        get("zn") === row.projectId &&
        Date.now() < bound.expires
    );
}

function sameTurnEvidence(cached: CloudActivity, current: CloudActivity) {
    if (cached.promptAt !== undefined && cached.promptAt !== current.promptAt) return false;
    if (cached.waiting && cached.phase?.key !== current.phase?.key)
        return resolvedCloudWait(cached, current);
    if (
        cached.phase?.terminal &&
        current.phase?.terminal &&
        (cached.phase.key !== current.phase.key || cached.phase.at !== current.phase.at)
    )
        return false;
    return true;
}

export function agreesWithDetail(cached: CloudActivity | null | undefined, current: CloudActivity) {
    if (!cached?.turnId) return true;
    const message = cloudTerminalMessage(cached.phase ?? undefined) ?? cached.pendingReply;
    if (cached.turnId !== current.turnId)
        return (
            current.ancestors?.includes(cached.turnId) &&
            (!message || current.ancestors.includes(message)) &&
            (cached.phase?.at ?? 0) <= (current.promptAt ?? 0)
        );
    if (!sameTurnEvidence(cached, current)) return false;
    if (current.waiting) return true;
    return (
        !message ||
        message === (cloudTerminalMessage(current.phase ?? undefined) ?? current.pendingReply)
    );
}

function replacedOutput(get: Access, bound: Binding) {
    const tree = object(get("Jv"));
    const node = get("Od");
    return (
        typeof node === "string" &&
        tree?.[node] != null &&
        (node !== bound.terminal || !selectedPath(tree, node, bound.turnId, undefined, bound.retry))
    );
}

function missingActivity(row: CloudConversation, get: Access, bound: Binding) {
    row.activity = null;
    if (get("iU") != null) row.phaseConflict = "optimistic";
    else if (get("xG") || row.running) row.phaseConflict = "active";
    else if (bound.terminal && replacedOutput(get, bound)) row.phaseConflict = "branch";
    else if (!bound.terminal) {
        bound.missingUntil ??= Date.now() + 12000;
        if (Date.now() < bound.missingUntil) row.checkingTurn = true;
    }
}

function settledBranch(
    get: Access,
    row: CloudConversation,
    message: string,
    stream?: StreamBinding,
) {
    if (row.running || get("xG") !== false || get("H") !== false || get("Od") !== message)
        return false;
    if (get("LT") != null || isCloudHandoffStatus(get("r4")) || get("r4") === 3) return false;
    if (!stream) return true;
    const end = object<"streamRequestId" | "status">(get("rG"));
    const result = object<"requestId" | "result">(get("i4"));
    return (
        !(end?.streamRequestId === stream.id && end.status === "interrupted") &&
        !(result?.requestId === stream.id && result.result === "cancelled")
    );
}

function rememberWait(get: Access, bound: Binding, current: CloudActivity) {
    const { terminal, stream, turnId } = bound;
    if (terminal) {
        if (!current.requests?.some((request) => request.message === terminal)) return;
        if (stream && stream.attempt !== get("R1")) return;
        delete bound.terminal;
    }
    if (stream) delete stream.verifiedAt;
    const closed =
        bound.wait?.closed === true ||
        (!!stream && confirmedStream(get, stream, turnId, get("Od")));
    const previous = bound.wait?.activity.requests;
    const activity = previous
        ? { ...current, requests: [...previous, ...additionalRequests(previous, current.requests)] }
        : current;
    bound.wait = { activity, closed };
    return activity;
}

function followResponse(get: Access, bound: Binding, current: CloudActivity) {
    const { wait, stream, turnId } = bound;
    if (
        !wait ||
        current.phase?.state === "blocked" ||
        current.unattributedInterruptionAt !== undefined
    )
        return;
    if (!resolvedCloudWait(wait.activity, current)) return wait.activity;
    if (wait.closed && stream) {
        const resumed = continuedRequest(get, turnId, stream);
        if (current.phase?.state !== "in_progress" || !resumed) return wait.activity;
        bound.stream = resumed;
        delete bound.output;
    }
    delete bound.wait;
    return;
}

function verifiedOutput(
    get: Access,
    bound: Binding,
    row: CloudConversation,
    message: string,
    current: CloudActivity,
) {
    if (bound.priorMessages?.has(message) || !settledBranch(get, row, message, bound.stream))
        return false;
    if (
        bound.retry &&
        (!bound.stream || !confirmedStream(get, bound.stream, bound.turnId, message))
    )
        return false;
    if (
        current.phase?.state !== "blocked" &&
        contradictsSuccess(get, bound.turnId, message, bound.stream)
    )
        return false;
    return true;
}

function checkReply(get: Access, bound: Binding, current: CloudActivity, row: CloudConversation) {
    const message = cloudTerminalMessage(current.phase ?? undefined) ?? current.pendingReply;
    if (bound.terminal && bound.terminal !== message) {
        if (
            !bound.stream &&
            current.responses &&
            current.phase?.state === "in_progress" &&
            get("Od") === bound.terminal &&
            get("H") === true &&
            get("xG") === true
        )
            return current;
        return;
    }
    if (message) {
        if (!verifiedOutput(get, bound, row, message, current)) return;
        bound.terminal = message;
    }
    return resolveReply(get, current, row.activity, bound.stream);
}

export function pendingOnSelectedMessage(
    cached: CloudActivity | null | undefined,
    current: CloudActivity,
    selected: unknown,
) {
    return cached &&
        isCloudWait(cached) &&
        !current.waiting &&
        current.phase?.state !== "blocked" &&
        current.unattributedInterruptionAt === undefined &&
        cached.turnId === current.turnId &&
        cached.promptAt === current.promptAt &&
        cached.requests?.some((request) => request.message === selected) &&
        !resolvedCloudWait(cached, current)
        ? cached
        : undefined;
}

function provisionalStop(row: CloudConversation, get: Access): Binding | undefined {
    const turn = get("Od");
    if (
        !isUuid(turn) ||
        get("xG") !== true ||
        cloudExecutionStatus(get) !== null ||
        get("Wb") !== false ||
        get("HZ") !== null
    )
        return;
    const request = provisionalRequest(get, turn);
    if (!request || !isUuid(request.attempt)) return;
    const input = selectedPath(get("Jv"), turn, turn);
    const promptAt = cloudTime(input?.at);
    if (!input || promptAt === null) return;
    const expires = Date.now() + 30000;
    const pending = {
        turnId: turn,
        promptAt,
        parent: input.parent,
        origin: row.origin,
        projectId: row.projectId,
        expires,
        ancestors: [],
        stop: { request, head: turn, until: expires },
    };
    return eligible(row, pending, get) ? pending : undefined;
}

function persistedMessage(tree: Record<string, unknown>, key: unknown, role: string) {
    if (!isUuid(key)) return;
    const node = object<"message">(tree[key]);
    const message = object<"author" | "update_time" | "metadata" | "status">(node?.message);
    if (
        object<"role">(message?.author)?.role !== role ||
        message?.status !== "finished_successfully"
    )
        return;
    const metadata = object<"clientOnlyMessage" | "turn_exchange_id">(message.metadata);
    const at = cloudTime(message.update_time);
    if (!at || !isUuid(metadata?.turn_exchange_id) || metadata.clientOnlyMessage) return;
    return { at, exchange: metadata.turn_exchange_id };
}

function persistedExchange(row: CloudConversation, get: Access, pending: Binding) {
    const local = object(get("Dm")),
        tree = object(get("Jv"));
    if (
        !tree ||
        !local ||
        Object.hasOwn(local, pending.turnId) ||
        !row.updatedAt ||
        row.updatedAt < pending.promptAt
    )
        return false;
    const prompt = persistedMessage(tree, pending.turnId, "user");
    const reply = persistedMessage(tree, get("Od"), "assistant");
    return (
        !!prompt &&
        !!reply &&
        prompt.exchange === reply.exchange &&
        prompt.at >= pending.promptAt &&
        reply.at >= prompt.at
    );
}

function sameAttempt(bound: Binding, request: StreamBinding) {
    const previous = bound.stream ?? bound.late;
    return (
        !!previous &&
        !bound.stream?.lost &&
        previous.id === request.id &&
        previous.attempt === request.attempt
    );
}

function stopReceipt(
    row: CloudConversation,
    get: Access,
    bound: Binding,
    stop: NonNullable<Binding["stop"]>,
) {
    if (cancelledStream(get, stop.request, bound.turnId)) return "confirmed";
    if (typeof stop.progress !== "object") return;
    const current = observeNativeStop(get, stop.request, bound.turnId, stop.progress);
    if (typeof current !== "object") return;
    if (get("stopping") === true) return "pending";
    if (
        get("stopping") === false &&
        stop.progress.state === "cancelled" &&
        current.state === "cancelled" &&
        persistedExchange(row, get, bound)
    )
        return "confirmed";
    return;
}

function checkStopped(row: CloudConversation, bound: Binding, get: Access) {
    const stop = bound.stop;
    if (!stop || !stopEligible(row, bound, get)) return false;
    if (!stop.leaf && Date.now() > stop.until) return false;
    const head = get("Od");
    if (!isUuid(head) || (stop.leaf && head !== stop.leaf)) return false;
    if (receiptStop(row, bound, get, stop, head)) return true;
    const status = stopReceipt(row, get, bound, stop);
    if (!status) return false;
    if (status === "pending") return holdStopped(row);
    return settleStopped(row, bound, get, stop, head);
}

function holdStopped(row: CloudConversation) {
    row.checkingTurn = true;
    row.activity = null;
    return true;
}

function stopEligible(row: CloudConversation, bound: Binding, get: Access) {
    return !bound.handoff && !bound.wait && !bound.terminal && !row.running && get("H") === false;
}

function settleStopped(
    row: CloudConversation,
    bound: Binding,
    get: Access,
    stop: NonNullable<Binding["stop"]>,
    head: string,
) {
    const mapping = get("Jv");
    const input = selectedPath(mapping, head, bound.turnId, stop.head, bound.retry);
    if (!input || input.parent !== bound.parent || input.at !== bound.promptAt) return false;
    const stopped =
        stoppedCloudActivity({ mapping, current_node: head }, bound.turnId) ??
        receiptStoppedCloudActivity({ mapping, current_node: head }, bound.turnId, {
            end: get("rG"),
            result: get("i4"),
        });
    if (!stopped || !agreesWithDetail(row.activity, stopped)) return false;
    stop.leaf = head;
    row.activity = bound.retry ? { ...stopped, retry: bound.retry.proof } : stopped;
    row.running = false;
    return true;
}

function receiptStop(
    row: CloudConversation,
    bound: Binding,
    get: Access,
    stop: NonNullable<Binding["stop"]>,
    head: string,
) {
    if (head !== bound.turnId || get("R1") !== stop.request.attempt) return false;
    if (get("r4") !== null && get("r4") !== 4) return false;
    const end = object<"streamRequestId" | "status">(get("rG"));
    const result = object<"requestId" | "result" | "stoppedResponse">(get("i4"));
    if (end?.streamRequestId !== stop.request.id || result?.requestId !== stop.request.id)
        return false;
    const stopped = receiptStoppedCloudActivity(
        { mapping: get("Jv"), current_node: head },
        bound.turnId,
        { end, result },
    );
    if (!stopped || !agreesWithDetail(row.activity, stopped)) return false;
    const input = selectedPath(get("Jv"), head, bound.turnId, stop.head, bound.retry);
    if (!input || input.parent !== bound.parent || input.at !== bound.promptAt) return false;
    stop.leaf = head;
    row.activity = bound.retry ? { ...stopped, retry: bound.retry.proof } : stopped;
    row.running = false;
    return true;
}

function checkTurn(get: Access, bound: Binding, current: CloudActivity, row: CloudConversation) {
    if (get("Wb") === true || get("HZ") != null || !agreesWithDetail(row.activity, current)) return;
    const input = selectedPath(get("Jv"), get("Od"), bound.turnId, undefined, bound.retry);
    if (
        !input ||
        input.parent !== bound.parent ||
        input.at !== bound.promptAt ||
        current.turnId !== bound.turnId
    )
        return;

    if (current.waiting) return rememberWait(get, bound, current);
    return followResponse(get, bound, current) ?? checkReply(get, bound, current, row);
}

function dropConflict(row: CloudConversation, get: Access) {
    row.activity = null;
    row.phaseConflict = row.running || get("xG") ? "active" : "branch";
}

function closingRequest(get: Access, activity: CloudActivity | null) {
    return get("LT") != null && get("H") === false && !activity?.waiting;
}

function watchSelectedReply(get: Access, bound: Binding) {
    const { stream } = bound;
    if (!stream || stream.lost || bound.handoffMessage || Date.now() >= bound.expires) return;
    if (
        !isUuid(stream.attempt) ||
        stream.attempt !== get("R1") ||
        get("H") !== false ||
        get("LT") !== null
    )
        return;
    const reply = bound.terminal ?? stream.selected;
    if (reply && get("Od") === reply) get("Jv");
}

type OutputField = "author" | "status" | "end_turn" | "update_time" | "create_time" | "metadata";

function generating(get: Access, message: Partial<Record<OutputField, unknown>>) {
    return (
        get("xG") === true &&
        (get("F1") === "streaming" || (get("uh") === "tpp" && get("F1") === "active-tpp-turn")) &&
        object<"role">(message.author)?.role === "assistant" &&
        message.status === "in_progress" &&
        message.end_turn !== true &&
        message.update_time == null
    );
}

function outputRequest(get: Access, bound: Binding, head: string) {
    const { stream, late, turnId, output } = bound;
    const request = stream ?? late;
    if (
        !request ||
        stream?.lost ||
        get("R1") !== request.attempt ||
        head === turnId ||
        bound.priorMessages?.has(head)
    )
        return;
    if (get("LT") !== null)
        return get("LT") === request.id && get("H") === true ? request : undefined;
    if (bound.handoffMessage || output?.path[0] !== head || !isUuid(request.attempt)) return;
    const observed = stream ?? { ...request, selected: output.path[0] };
    return matchesClosedOutput(get, observed, turnId, head) ? request : undefined;
}

function currentOutput(get: Access, bound: Binding) {
    const head = get("Od");
    if (!isUuid(head)) return;
    const status = cloudExecutionStatus(get);
    if (get("gh") != null || (status != null && !isCloudHandoffStatus(status))) return;
    const request = outputRequest(get, bound, head);
    if (!request) return;
    const tree = object(get("Jv"));
    const message = object<OutputField>(object<"message">(tree?.[head])?.message);
    if (
        !message ||
        (!bound.retry && !acceptedInput(get, bound.turnId)) ||
        object<"clientOnlyMessage">(message.metadata)?.clientOnlyMessage
    )
        return;
    const closed = get("LT") === null;
    if ((closed || status != null) && !hasCloudHandoff(message)) return;
    if (bound.late && !closed && !generating(get, message)) return;
    return { head, tree, message, request, closed };
}

function extendsOutput(
    path: readonly string[],
    previous: NonNullable<Binding["output"]>,
    at: unknown,
) {
    const offset = path.length - previous.path.length;
    if (offset < 0 || (offset === 0 && previous.at !== at)) return false;
    return previous.path.every((id, index) => path[offset + index] === id);
}

function selectedOutput(get: Access, bound: Binding) {
    const { stream, turnId, output } = bound;
    const selected = currentOutput(get, bound);
    if (!selected) return;
    const { head, tree, message, request, closed } = selected;
    const pending = !!stream && cloudExecutionStatus(get) == null && !!requestOnMessage(message);
    const handoff = hasCloudHandoff(message);
    if (!pending && !handoff && output?.path[0] === head) return;
    const input = selectedPath(tree, head, turnId, undefined, bound.retry);
    if (!input || input.parent !== bound.parent || input.at !== bound.promptAt) return;
    if (output && !extendsOutput(input.path, output, message.create_time)) return;
    if (!closed && activeRequest(get, turnId, stream?.submission)?.id !== request.id) return;
    const createdAt = cloudTime(message.create_time);
    if (handoff && createdAt !== null && createdAt < bound.promptAt) return;
    bound.output = { path: input.path, at: message.create_time };
    if (!pending && !handoff) return;
    return { head, createdAt, handoff: handoff && isUuid(request.attempt), pending };
}

function observeStatus(get: Access, bound: Binding) {
    const request = bound.stream ?? bound.late;
    if (
        bound.late &&
        ((get("LT") != null && get("LT") !== bound.late.id) || get("R1") !== bound.late.attempt)
    )
        delete bound.late;
    if (
        isCloudHandoffStatus(get("r4")) &&
        request &&
        get("R1") === request.attempt &&
        (get("LT") === request.id || get("LT") === null)
    )
        bound.handoff = true;
}

function transfer(bound: Binding) {
    const message = bound.handoffMessage;
    return {
        handoff: true as const,
        ...(message && { handoffMessage: message.id }),
        ...(message?.createdAt != null && { handoffMessageCreatedAt: message.createdAt }),
    };
}

function sameBinding(get: Access, id: ThreadId, bound: Binding) {
    return (
        get("jS") === id &&
        get("fl") === true &&
        get("uh") === bound.origin &&
        get("zn") === bound.projectId &&
        get("Wb") !== true &&
        get("HZ") == null &&
        Date.now() < bound.expires
    );
}

function trackNativeStop(get: Access, id: ThreadId, binding: Binding) {
    const { stop } = binding;
    if (!stop?.progress) return;
    stop.progress =
        sameBinding(get, id, binding) && !binding.stream?.lost
            ? observeNativeStop(get, stop.request, binding.turnId, stop.progress)
            : undefined;
}

function withoutHandoff(activity: CloudActivity) {
    if (!activity.handoff) return activity;
    const {
        handoff: _handoff,
        handoffMessage: _output,
        handoffMessageCreatedAt: _created,
        ...rest
    } = activity;
    return rest;
}

function rejectUnverifiedHandoff(
    row: CloudConversation,
    visible: CloudActivity | null | undefined,
    get: Access,
) {
    if (!visible?.handoff && !row.activity?.handoff) return false;
    if (visible && isCloudWait(visible)) {
        row.activity = withoutHandoff(visible);
        row.running = true;
    } else dropConflict(row, get);
    return true;
}

function holdHandoff(row: CloudConversation, bound: Binding, activity?: CloudActivity | null) {
    if (!bound.handoff || activity?.phase?.terminal === false) return false;
    row.phaseConflict = "handoff";
    row.activity = {
        turnId: bound.turnId,
        promptAt: bound.promptAt,
        ancestors: bound.ancestors,
        phase: null,
        replyAt: null,
        ...transfer(bound),
        ...(bound.retry && { retry: bound.retry.proof }),
    };
    return true;
}

function resetUnverifiedRead(bound: Binding, activity?: CloudActivity | null) {
    if (bound.stream && !activity?.pendingReply && !activity?.verifiedReply)
        delete bound.stream.verifiedAt;
}

function branchSnapshot(scope: Reader, tree: LoadedConversationAtoms["Jv"]): Reader {
    let mapping: unknown;
    return {
        get<T>(atom: { value: T }, key?: string) {
            if (atom !== tree) return scope.get(atom, key);
            mapping ??= scope.get(atom, key);
            return mapping as T;
        },
    };
}

function retryActivity(row: CloudConversation, bound: Binding, activity: CloudActivity | null) {
    if (!bound.retry) return activity;
    if (bound.stream?.lost) return null;
    const prior = row.activity;
    if (
        prior?.turnId === bound.turnId &&
        prior.promptAt === bound.promptAt &&
        !prior.handoff &&
        !prior.waiting &&
        (prior.pendingReply ?? cloudTerminalMessage(prior.phase ?? undefined)) ===
            bound.retry.proof.previous
    )
        row.activity = null;
    return activity && { ...activity, retry: bound.retry.proof };
}

export function boundCloudTurns(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    read: (id: ThreadId, reader: Reader, retry?: RetryBranch) => CloudActivity | null,
    nativeReply?: NativeReplyCheck,
) {
    const turns = new Map<ThreadId, Binding>();
    const provisional = new Map<ThreadId, Binding>();
    const idle = new Map<ThreadId, IdleReply>();
    let wake: ((id: ThreadId) => void) | undefined;
    let available: (id: ThreadId) => CloudConversation | undefined = () => undefined;
    const inherited = new Map<ThreadId, string>();
    const access =
        (id: ThreadId, reader = scope): Access =>
        (name) => {
            const atom = atoms[name];
            return atom && reader.get(atom, id);
        };
    function capture(id: ThreadId, activity: CloudActivity | null, get = access(id)) {
        if (activity?.phase?.state !== "in_progress") return;
        const previous = turns.get(id);
        if (previous?.turnId === activity.turnId) return;
        turns.delete(id);
        const binding: Binding | undefined = bind(get, id, activity, inherited.get(id));
        if (!binding || turns.size >= 16) return;
        const { stream, turnId, priorMessages } = binding;
        if (stream && nativeReply && priorMessages)
            stream.nativeSuccess = (reply) => nativeReply(id, turnId, reply, priorMessages);
        turns.set(id, binding);
    }
    function requestStop(id: ThreadId, activity: CloudActivity | null) {
        const row = available(id);
        provisional.delete(id);
        if (!row) return;
        if (activity) return trackActiveStop(row, activity);
        if (provisional.size >= 16) return;
        const stop = provisionalStop(row, access(id));
        if (stop && turns.get(id)?.turnId !== stop.turnId) provisional.set(id, stop);
    }
    function trackActiveStop(row: CloudConversation, activity: CloudActivity) {
        const { id } = row;
        const turn = activity.turnId;
        if (!isUuid(turn) || !isLoadedCloudActivity(activity, { turnId: turn, terminal: false }))
            return;
        const get = access(id);
        capture(id, activity, get);
        const binding = turns.get(id);
        if (
            !binding ||
            !eligible(row, binding, get) ||
            binding.turnId !== turn ||
            binding.handoff ||
            binding.wait ||
            binding.terminal
        )
            return;
        const request = activeRequest(get, turn, binding.stream?.submission);
        if (!request || !isUuid(request.attempt) || !sameAttempt(binding, request)) return;
        const head = get("Od");
        const input = selectedPath(get("Jv"), head, turn, undefined, binding.retry);
        if (
            !isUuid(head) ||
            !input ||
            input.at !== binding.promptAt ||
            input.parent !== binding.parent
        )
            return;
        binding.stop = {
            request,
            head,
            until: Date.now() + 30000,
            progress: binding.origin === null && get("stopping") === false ? "clicked" : undefined,
        };
    }
    function confirmProvisional(row: CloudConversation, get: Access) {
        const pending = provisional.get(row.id);
        if (!pending || (!turns.has(row.id) && turns.size >= 16)) return false;
        const stream = get("LT");
        if (
            !eligible(row, pending, get) ||
            pending.stop?.request.attempt !== get("R1") ||
            (stream != null && pending.stop?.request.id !== stream)
        ) {
            provisional.delete(row.id);
            return false;
        }
        if (!persistedExchange(row, get, pending) || !checkStopped(row, pending, get)) return false;
        provisional.delete(row.id);
        pending.expires = Date.now() + 1800000;
        turns.set(row.id, pending);
        return true;
    }
    function currentBinding(
        row: CloudConversation,
        visible: CloudActivity | null | undefined,
        reader: Reader,
        get: Access,
    ) {
        const id = row.id;
        if (visible !== null) rememberIdle(id, get);
        if (visible) capture(id, visible, get);
        else if (inherited.has(id) || row.activity?.handoff) watchInFlight(id, reader, get);
        const bound = turns.get(id);
        if (bound && visible) delete bound.backgroundOnly;
        return bound;
    }
    function matchesRow(row: CloudConversation, get: Access) {
        return (
            row.origin === get("uh") &&
            row.projectId === get("zn") &&
            writableCloudOrigin(row.origin)
        );
    }
    function acknowledge(id: ThreadId, reader: Reader, get: Access) {
        const row = available(id);
        const turn = get("Od");
        if (!row || !isUuid(turn) || turns.get(id)?.turnId === turn || !atoms.Dm) return;
        if (!matchesRow(row, get)) return;
        if (object<"promptMessageId">(get("fY"))?.promptMessageId !== turn) return;
        reader.get(atoms.Dm, id);
        if (!startStream(get, turn)) return;
        const snapshot = branchSnapshot(scope, atoms.Jv);
        capture(id, read(id, snapshot), access(id, snapshot));
    }
    function watchInFlight(id: ThreadId, reader: Reader, get: Access) {
        if (turns.has(id) || !atoms.Jv || get("H") !== true || !isUuid(get("R1"))) return;
        const turn = object<"promptMessageId">(get("fY"))?.promptMessageId;
        if (!isUuid(turn) || !activeRequest(get, turn)) return;
        const row = available(id);
        if (!row) {
            reader.get(atoms.Jv, id);
            if (atoms.r4) reader.get(atoms.r4, id);
            return;
        }
        if (!matchesRow(row, get)) return;
        capture(id, read(id, reader), access(id, reader));
        const pending = turns.get(id);
        if (pending) pending.backgroundOnly = true;
    }
    function watchProvisional(id: ThreadId, reader: Reader) {
        if (!provisional.has(id)) return;
        for (const atom of [atoms.Jv, atoms.Dm, atoms.rG, atoms.i4, atoms.R1])
            if (atom) reader.get(atom, id);
    }
    function retainIdle(current: (id: ThreadId) => CloudConversation | undefined) {
        for (const id of idle.keys()) if (!current(id)) idle.delete(id);
    }
    function captureRetry(id: ThreadId, reader: Reader, request: string) {
        const previous = idle.get(id);
        const prior = turns.get(id);
        if (
            !previous ||
            prior?.stream?.id === request ||
            prior?.handoff ||
            prior?.wait ||
            (!prior && turns.size >= 16)
        )
            return;
        const row = available(id);
        const get = access(id, reader);
        if (!row || !matchesRow(row, get) || get("jS") !== id) return;
        const next = regeneration(get, previous);
        if (!next || next.stream.id !== request) return;
        const { proof, ...binding } = next;
        const { priorMessages, turnId, stream } = binding;
        if (nativeReply)
            stream.nativeSuccess = (reply) => nativeReply(id, turnId, reply, priorMessages);
        turns.set(id, {
            ...binding,
            origin: row.origin,
            projectId: row.projectId,
            expires: Date.now() + 1800000,
            retry: { proof, priorMessages, turnId },
        });
        idle.delete(id);
    }
    function rememberIdle(id: ThreadId, get: Access) {
        const last = idleReply(get);
        if (!last || idle.get(id)?.reply === last.reply || get("jS") !== id) return;
        if (object<"promptMessageId">(get("fY"))?.promptMessageId === last.reply) return;
        const row = available(id);
        if (row && !row.archived && !row.storedOnly && matchesRow(row, get)) idle.set(id, last);
    }
    function runningRequest(id: ThreadId, reader: Reader, get: Access, ready: boolean) {
        const request = get("LT");
        if (!isUuid(request)) return rememberIdle(id, get);
        if (!ready) inherited.set(id, request);
        else if (inherited.get(id) !== request && get("H") === true) {
            captureRetry(id, reader, request);
            acknowledge(id, reader, get);
        }
        watchInFlight(id, reader, get);
    }
    function observeOutput(
        id: ThreadId,
        reader: Reader,
        bound: Binding,
        current?: CloudActivity | null,
    ) {
        const get = access(id, reader);
        if (!sameBinding(get, id, bound)) return;
        observeStatus(get, bound);
        const selected = selectedOutput(get, bound);
        if (!selected) return;
        const activity = current ?? read(id, reader, bound.retry);
        if (activity?.turnId !== bound.turnId || activity.promptAt !== bound.promptAt) return;
        if (selected.handoff && activity.handoff) {
            bound.handoff = true;
            bound.handoffMessage ??= { id: selected.head, createdAt: selected.createdAt };
        }
        if (selected.pending && current === undefined && isCloudWait(activity))
            rememberWait(get, bound, withoutHandoff(activity));
    }
    function applyCheckedTurn(row: CloudConversation, bound: Binding, checked: CloudActivity) {
        row.running = checked.phase?.terminal === false;
        if (checked.phase?.state === "in_progress") row.checkingTurn = true;
        if (checked.pendingReply && !checked.checkingReply) {
            bound.missingUntil ??= Date.now() + 12000;
            if (Date.now() < bound.missingUntil) checked.checkingReply = true;
        }
        row.activity = bound.handoff ? { ...checked, ...transfer(bound) } : checked;
    }
    function unverifiedTurn(row: CloudConversation, bound: Binding, get: Access) {
        if (holdHandoff(row, bound)) return;
        dropConflict(row, get);
        if (!bound.stream) turns.delete(row.id);
    }
    function inspect(
        row: CloudConversation,
        bound: Binding,
        get: Access,
        activity: CloudActivity | null,
    ) {
        if (holdHandoff(row, bound, activity)) return;

        if (closingRequest(get, activity)) {
            row.activity = null;
            row.checkingTurn = true;
            return;
        }
        if (!activity || get("iU") !== null) {
            missingActivity(row, get, bound);
            if (row.phaseConflict) turns.delete(row.id);
            return;
        }
        const pending = pendingOnSelectedMessage(row.activity, activity, get("Od"));
        const checked = checkTurn(get, bound, withoutHandoff(pending ?? activity), row);
        if (checked) return applyCheckedTurn(row, bound, checked);
        unverifiedTurn(row, bound, get);
    }
    function keepHandoff(row: CloudConversation, bound: Binding) {
        return (
            row.origin === bound.origin &&
            row.projectId === bound.projectId &&
            holdHandoff(row, bound)
        );
    }
    function expireBinding(row: CloudConversation, bound: Binding) {
        if (keepHandoff(row, bound)) return true;
        turns.delete(row.id);
        return false;
    }

    function uncheckedRead(
        row: CloudConversation,
        bound: Binding,
        get: Access,
        activity: CloudActivity | null,
    ) {
        resetUnverifiedRead(bound);
        return keepHandoff(row, bound) || rejectUnverifiedHandoff(row, activity, get);
    }
    return {
        requestStop,
        retry: (id: ThreadId) => turns.get(id)?.retry,
        signal(id: ThreadId, reader: Reader, ready: boolean) {
            const get = access(id);
            const snapshot = branchSnapshot(reader, atoms.Jv);
            runningRequest(id, snapshot, get, ready);
            watchProvisional(id, reader);
            const binding = turns.get(id);
            if (!binding) return;
            for (const atom of [
                atoms.rG,
                atoms.i4,
                atoms.MS,
                atoms.r4,
                atoms.R1,
                atoms.stopping,
                binding.stop && atoms.Jv,
            ])
                if (atom) reader.get(atom, id);
            const observed = access(id, snapshot);
            trackNativeStop(get, id, binding);
            if (binding.stream && !observeStream(get, binding.stream, binding.turnId))
                binding.stream.lost = true;
            const { handoff, handoffMessage, wait } = binding;
            observeOutput(id, snapshot, binding);
            if (
                handoff !== binding.handoff ||
                handoffMessage !== binding.handoffMessage ||
                !sameJsonValue(wait?.activity.requests, binding.wait?.activity.requests)
            )
                wake?.(id);
            watchSelectedReply(observed, binding);
        },
        onBlocker(notify: (id: ThreadId) => void) {
            wake = notify;
        },
        blocker(id: ThreadId) {
            const bound = turns.get(id);
            const row = available(id);
            if (
                !bound ||
                !row ||
                row.origin !== bound.origin ||
                row.projectId !== bound.projectId ||
                !sameBinding(access(id), id, bound)
            )
                return null;
            const waiting = bound.wait?.activity;
            if (!waiting && !bound.handoff) return null;
            const { turnId, promptAt, ancestors, origin, projectId } = bound;
            const activity: CloudActivity = {
                turnId,
                promptAt,
                ancestors,
                phase: null,
                replyAt: null,
                ...waiting,
                ...(bound.retry && { retry: bound.retry.proof }),
                ...(bound.handoff && transfer(bound)),
            };
            return { id, origin, projectId, activity };
        },
        handedOff(id: ThreadId, turnId: string) {
            const bound = turns.get(id);
            return bound?.turnId === turnId && bound.handoff;
        },
        has: (id: ThreadId) => turns.has(id),
        forget(id: ThreadId) {
            idle.delete(id);
            provisional.delete(id);
            return turns.delete(id);
        },
        clear() {
            idle.clear();
            provisional.clear();
            turns.clear();
            inherited.clear();
            available = () => undefined;
        },
        check(row: CloudConversation, visible?: CloudActivity | null) {
            const reader = branchSnapshot(scope, atoms.Jv);
            const get = access(row.id, reader);
            if (confirmProvisional(row, get)) return true;
            const bound = currentBinding(row, visible, reader, get);
            if (!bound) return get("H") === true && rejectUnverifiedHandoff(row, visible, get);
            if (!eligible(row, bound, get)) return expireBinding(row, bound);
            const current = visible === undefined ? read(row.id, reader, bound.retry) : visible;
            const activity = retryActivity(row, bound, current);
            observeOutput(row.id, reader, bound, activity);
            if (checkStopped(row, bound, get)) return true;
            if (visible === null || bound.backgroundOnly)
                return uncheckedRead(row, bound, get, activity);
            inspect(row, bound, get, activity);
            resetUnverifiedRead(bound, row.activity);
            return true;
        },
        retain(current: (id: ThreadId) => CloudConversation | undefined) {
            available = current;
            retainIdle(current);
            for (const [id, stop] of provisional)
                if (!available(id) || Date.now() >= stop.expires) provisional.delete(id);
            for (const id of turns.keys()) if (!current(id)) turns.delete(id);
        },
    };
}
