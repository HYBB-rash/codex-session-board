import { object, sameJsonValue } from "../../object.js";
import {
    type CloudActivity,
    cloudTerminalMessage,
    hasCloudHandoff,
    isCloudWait,
    isLoadedCloudActivity,
    resolvedCloudWait,
} from "../cloud-activity.js";
import { type CloudConversation, isCloudHandoffStatus } from "../cloud-directory.js";
import { additionalRequests, requestOnMessage } from "../cloud-requests.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { writableCloudOrigin } from "./cloud-mutation.js";
import {
    confirmedStream,
    continuedRequest,
    contradictsSuccess,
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
    wait?: { activity: CloudActivity; closed: boolean };
    terminal?: string;
    missingUntil?: number;
    stream?: StreamBinding | undefined;
    priorMessages?: ReadonlySet<string>;
}

export function selectedPath(mapping: unknown, node: unknown, turn: string) {
    const tree = object(mapping);
    let id = node;
    let child: string | undefined;
    for (let depth = 0; tree && depth < 500 && typeof id === "string"; depth++) {
        const entry = object<"id" | "message" | "parent" | "children">(tree[id]);
        const message = object<"id" | "create_time">(entry?.message);
        if (entry?.id !== id || message?.id !== id || !Array.isArray(entry.children)) return;
        if (entry.children.length !== (child ? 1 : 0) || entry.children[0] !== child) return;
        if (id === turn) return { parent: entry.parent, at: message.create_time };
        child = id;
        id = entry.parent;
    }
    return undefined;
}

function acceptedInput(get: Access, turnId: string) {
    const ack = object<"isOptimistic" | "omittedErrorChildCount">(object(get("Dm"))?.[turnId]);
    return ack?.isOptimistic === false && !ack.omittedErrorChildCount && get("iU") === null;
}

function bind(get: Access, id: ThreadId, activity: CloudActivity) {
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
    const stream = startStream(get, turnId);
    return {
        turnId,
        promptAt,
        parent: input.parent,
        origin,
        projectId,
        ancestors: activity.ancestors ?? [],
        stream,
        ...(stream && { priorMessages: new Set(Object.keys(tree)) }),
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
    if (!stream || stream.lost || bound.handoff || Date.now() >= bound.expires) return;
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

function selectedOutput(get: Access, bound: Binding) {
    const { stream, turnId } = bound;
    const head = get("Od");
    if (
        !stream ||
        stream.lost ||
        get("LT") !== stream.id ||
        get("R1") !== stream.attempt ||
        get("H") !== true ||
        typeof head !== "string" ||
        head === turnId
    )
        return;
    const tree = object(get("Jv"));
    const message = object(object<"message">(tree?.[head])?.message);
    if (!message || (!hasCloudHandoff(message) && !requestOnMessage(message))) return;
    const input = selectedPath(tree, head, turnId);
    return (
        input &&
        input.parent === bound.parent &&
        input.at === bound.promptAt &&
        !bound.priorMessages?.has(head)
    );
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

function holdHandoff(
    row: CloudConversation,
    bound: Binding,
    activity?: CloudActivity | null,
    status?: unknown,
) {
    if (
        (activity?.handoff && activity.turnId === bound.turnId) ||
        (row.activity?.handoff && row.activity.turnId === bound.turnId) ||
        isCloudHandoffStatus(status)
    )
        bound.handoff = true;
    if (!bound.handoff || activity?.phase?.terminal === false) return false;
    row.phaseConflict = "handoff";
    row.activity = {
        turnId: bound.turnId,
        promptAt: bound.promptAt,
        ancestors: bound.ancestors,
        phase: null,
        replyAt: null,
        handoff: true,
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
        const binding: Binding | undefined = bind(get, id, activity);
        if (binding?.stream && inherited.get(id) === binding.stream.id) delete binding.stream;
        if (!binding || turns.size >= 16) return;
        const { stream, turnId, priorMessages } = binding;
        if (stream && nativeReply && priorMessages)
            stream.nativeSuccess = (reply) => nativeReply(id, turnId, reply, priorMessages);
        turns.set(id, binding);
    }
    function acknowledge(id: ThreadId, reader: Reader, get: Access) {
        const row = available(id);
        const turn = get("Od");
        if (!row || !isUuid(turn) || turns.get(id)?.turnId === turn || !atoms.Dm) return;
        if (
            row.origin !== get("uh") ||
            row.projectId !== get("zn") ||
            !writableCloudOrigin(row.origin)
        )
            return;
        if (object<"promptMessageId">(get("fY"))?.promptMessageId !== turn) return;
        reader.get(atoms.Dm, id);
        if (!startStream(get, turn)) return;
        const snapshot = branchSnapshot(scope, atoms.Jv);
        capture(id, read(id, snapshot), access(id, snapshot));
    }
    function runningRequest(id: ThreadId, reader: Reader, get: Access, ready: boolean) {
        const request = get("LT");
        if (!isUuid(request)) return;
        if (!ready) inherited.set(id, request);
        else if (inherited.get(id) !== request && get("H") === true) acknowledge(id, reader, get);
    }
    function observeOutput(id: ThreadId, reader: Reader, bound: Binding) {
        const snapshot = branchSnapshot(reader, atoms.Jv);
        const get = access(id, snapshot);
        if (!sameBinding(get, id, bound)) return;
        if (isCloudHandoffStatus(get("r4"))) bound.handoff = true;
        if (!selectedOutput(get, bound) || !acceptedInput(get, bound.turnId)) return;
        const activity = read(id, snapshot);
        if (activity?.turnId !== bound.turnId || activity.promptAt !== bound.promptAt) return;
        if (activity.handoff) bound.handoff = true;
        if (isCloudWait(activity)) rememberWait(get, bound, activity);
    }
    function applyCheckedTurn(row: CloudConversation, bound: Binding, checked: CloudActivity) {
        row.running = checked.phase?.terminal === false;
        if (checked.phase?.state === "in_progress") row.checkingTurn = true;
        if (checked.pendingReply && !checked.checkingReply) {
            bound.missingUntil ??= Date.now() + 12000;
            if (Date.now() < bound.missingUntil) checked.checkingReply = true;
        }
        row.activity = bound.handoff ? { ...checked, handoff: true } : checked;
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
        if (holdHandoff(row, bound, activity, get("r4"))) return;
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
        const checked = checkTurn(get, bound, pending ?? activity, row);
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
    return {
        signal(id: ThreadId, reader: Reader, ready: boolean) {
            const get = access(id);
            runningRequest(id, reader, get, ready);
            const binding = turns.get(id);
            if (!binding) return;
            for (const atom of [atoms.rG, atoms.i4, atoms.MS, atoms.r4, atoms.R1])
                if (atom) reader.get(atom, id);
            const observed = access(id, reader);
            if (binding.stream && !observeStream(get, binding.stream, binding.turnId))
                binding.stream.lost = true;
            const { handoff, wait } = binding;
            observeOutput(id, reader, binding);
            if (
                handoff !== binding.handoff ||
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
                ...(bound.handoff && { handoff: true }),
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
            if (visible) capture(row.id, visible);
            const bound = turns.get(row.id);
            if (!bound) return false;
            if (visible === null) {
                resetUnverifiedRead(bound);
                return keepHandoff(row, bound);
            }
            const reader = branchSnapshot(scope, atoms.Jv);
            const get = access(row.id, reader);
            if (!eligible(row, bound, get)) {
                if (keepHandoff(row, bound)) return true;
                turns.delete(row.id);
                return false;
            }
            inspect(row, bound, get, visible ?? read(row.id, reader));
            resetUnverifiedRead(bound, row.activity);
            return true;
        },
        retain(current: (id: ThreadId) => CloudConversation | undefined) {
            available = current;
            for (const id of turns.keys()) if (!available(id)) turns.delete(id);
        },
    };
}
