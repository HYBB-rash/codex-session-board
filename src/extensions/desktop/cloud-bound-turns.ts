import { object, sameJsonValue } from "../../object.js";
import {
    type CloudActivity,
    cloudTerminalMessage,
    cloudTime,
    hasCloudHandoff,
    isCloudWait,
    isLoadedCloudActivity,
    resolvedCloudWait,
    stoppedCloudActivity,
} from "../cloud-activity.js";
import { type CloudConversation, isCloudHandoffStatus } from "../cloud-directory.js";
import { additionalRequests, requestOnMessage } from "../cloud-requests.js";
import { nativeContextSibling } from "./cloud-context.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { writableCloudOrigin } from "./cloud-mutation.js";
import {
    activeRequest,
    cancelledStream,
    confirmedStream,
    continuedRequest,
    contradictsSuccess,
    matchesClosedOutput,
    observeStream,
    resolveReply,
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
    stop?: { request: StreamBinding; head: string; until: number; leaf?: string };
    stream?: StreamBinding | undefined;
    priorMessages?: ReadonlySet<string> | undefined;
}

function singleChild(
    tree: Record<string, unknown>,
    children: unknown[],
    child: string | undefined,
    id: string,
    turn: string,
) {
    if (child === undefined) return children.length === 0;
    if (children.length === 1) return children[0] === child;
    return (
        id === turn &&
        children.length === 2 &&
        children.includes(child) &&
        nativeContextSibling(
            tree,
            children.find((value) => value !== child),
            turn,
            child,
        )
    );
}

export function selectedPath(mapping: unknown, node: unknown, turn: string) {
    const tree = object(mapping);
    const path: string[] = [];
    let id = node;
    let child: string | undefined;
    for (let depth = 0; tree && depth < 500 && typeof id === "string"; depth++) {
        const entry = object<"id" | "message" | "parent" | "children">(tree[id]);
        const message = object<"id" | "create_time">(entry?.message);
        if (entry?.id !== id || message?.id !== id || !Array.isArray(entry.children)) return;
        if (!singleChild(tree, entry.children, child, id, turn)) return;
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
        (node !== bound.terminal || !selectedPath(tree, node, bound.turnId))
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
        if (bound.priorMessages?.has(message) || !settledBranch(get, row, message, bound.stream))
            return;
        if (
            current.phase?.state !== "blocked" &&
            contradictsSuccess(get, bound.turnId, message, bound.stream)
        )
            return;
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

function sameAttempt(bound: Binding, request: StreamBinding) {
    const previous = bound.stream ?? bound.late;
    return (
        !!previous &&
        !bound.stream?.lost &&
        previous.id === request.id &&
        previous.attempt === request.attempt
    );
}

function checkStopped(row: CloudConversation, bound: Binding, get: Access) {
    const stop = bound.stop;
    if (!stop || bound.handoff || bound.wait || bound.terminal || row.running || get("H") !== false)
        return false;
    if (!stop.leaf && Date.now() > stop.until) return false;
    const head = get("Od");
    if (
        !isUuid(head) ||
        (stop.leaf && head !== stop.leaf) ||
        !cancelledStream(get, stop.request, bound.turnId)
    )
        return false;
    const mapping = get("Jv");
    const input = selectedPath(mapping, head, bound.turnId);
    if (!input || input.parent !== bound.parent || input.at !== bound.promptAt) return false;
    if (stop.head !== bound.turnId && !input.path.includes(stop.head)) return false;
    const stopped = stoppedCloudActivity({ mapping, current_node: head }, bound.turnId);
    if (!stopped || !agreesWithDetail(row.activity, stopped)) return false;
    stop.leaf = head;
    row.activity = stopped;
    row.running = false;
    return true;
}

function checkTurn(get: Access, bound: Binding, current: CloudActivity, row: CloudConversation) {
    if (get("Wb") === true || get("HZ") != null || !agreesWithDetail(row.activity, current)) return;
    const input = selectedPath(get("Jv"), get("Od"), bound.turnId);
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
    const status = get("r4");
    if (get("gh") != null || (status != null && !isCloudHandoffStatus(status))) return;
    const request = outputRequest(get, bound, head);
    if (!request) return;
    const tree = object(get("Jv"));
    const message = object<OutputField>(object<"message">(tree?.[head])?.message);
    if (
        !message ||
        !acceptedInput(get, bound.turnId) ||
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
    const pending = !!stream && get("r4") == null && !!requestOnMessage(message);
    const handoff = hasCloudHandoff(message);
    if (!pending && !handoff && output?.path[0] === head) return;
    const input = selectedPath(tree, head, turnId);
    if (!input || input.parent !== bound.parent || input.at !== bound.promptAt) return;
    if (output && !extendsOutput(input.path, output, message.create_time)) return;
    if (!closed && activeRequest(get, turnId)?.id !== request.id) return;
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

export function boundCloudTurns(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    read: (id: ThreadId, reader: Reader) => CloudActivity | null,
    nativeReply?: NativeReplyCheck,
) {
    const turns = new Map<ThreadId, Binding>();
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
        const turn = activity?.turnId;
        if (
            !row ||
            !isUuid(turn) ||
            !isLoadedCloudActivity(activity ?? null, { turnId: turn, terminal: false })
        )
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
        const request = activeRequest(get, turn);
        if (!request || !isUuid(request.attempt) || !sameAttempt(binding, request)) return;
        const head = get("Od");
        const input = selectedPath(get("Jv"), head, turn);
        if (
            !isUuid(head) ||
            !input ||
            input.at !== binding.promptAt ||
            input.parent !== binding.parent
        )
            return;
        binding.stop = { request, head, until: Date.now() + 30000 };
    }
    function currentBinding(
        row: CloudConversation,
        visible: CloudActivity | null | undefined,
        reader: Reader,
        get: Access,
    ) {
        const id = row.id;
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
    function runningRequest(id: ThreadId, reader: Reader, get: Access, ready: boolean) {
        const request = get("LT");
        if (!isUuid(request)) return;
        if (!ready) inherited.set(id, request);
        else if (inherited.get(id) !== request && get("H") === true) acknowledge(id, reader, get);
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
        const activity = current ?? read(id, reader);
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
        signal(id: ThreadId, reader: Reader, ready: boolean) {
            const get = access(id);
            const snapshot = branchSnapshot(reader, atoms.Jv);
            runningRequest(id, snapshot, get, ready);
            const binding = turns.get(id);
            if (!binding) return;
            for (const atom of [
                atoms.rG,
                atoms.i4,
                atoms.MS,
                atoms.r4,
                atoms.R1,
                binding.stop && atoms.Jv,
            ])
                if (atom) reader.get(atom, id);
            const observed = access(id, snapshot);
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
                ...(bound.handoff && transfer(bound)),
            };
            return { id, origin, projectId, activity };
        },
        handedOff(id: ThreadId, turnId: string) {
            const bound = turns.get(id);
            return bound?.turnId === turnId && bound.handoff;
        },
        has: (id: ThreadId) => turns.has(id),
        forget: (id: ThreadId) => turns.delete(id),
        clear() {
            turns.clear();
            inherited.clear();
            available = () => undefined;
        },
        check(row: CloudConversation, visible?: CloudActivity | null) {
            const reader = branchSnapshot(scope, atoms.Jv);
            const get = access(row.id, reader);
            const bound = currentBinding(row, visible, reader, get);
            if (!bound) return get("H") === true && rejectUnverifiedHandoff(row, visible, get);
            if (!eligible(row, bound, get)) {
                if (keepHandoff(row, bound)) return true;
                turns.delete(row.id);
                return false;
            }
            const activity = visible === undefined ? read(row.id, reader) : visible;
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
            for (const id of turns.keys()) if (!available(id)) turns.delete(id);
        },
    };
}
