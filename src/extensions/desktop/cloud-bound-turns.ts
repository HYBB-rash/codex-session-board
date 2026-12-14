import { object } from "../../object.js";
import {
    type CloudActivity,
    cloudTerminalMessage,
    isLoadedCloudActivity,
} from "../cloud-activity.js";
import type { CloudConversation } from "../cloud-directory.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { writableCloudOrigin } from "./cloud-mutation.js";
import { observeStream, resolveReply, type StreamBinding, startStream } from "./cloud-stream.js";
import { isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

type Reader = Pick<DesktopScope, "get">;
type Access = (name: keyof LoadedConversationAtoms) => unknown;
interface Binding {
    turnId: string;
    promptAt: number;
    parent: unknown;
    origin: string | null;
    projectId: string | null;
    expires: number;
    terminal?: string;
    missingUntil?: number;
    stream?: StreamBinding | undefined;
}

function selectedPath(mapping: unknown, node: unknown, turn: string) {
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
    const input = selectedPath(get("Jv"), get("Od"), turnId);
    if (!input || input.at !== promptAt) return;
    return {
        turnId,
        promptAt,
        parent: input.parent,
        origin,
        projectId,
        stream: startStream(get, turnId),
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

function agreesWithDetail(cached: CloudActivity | null | undefined, current: CloudActivity) {
    if (!cached?.turnId) return true;
    const message = cloudTerminalMessage(cached.phase ?? undefined) ?? cached.pendingReply;
    if (cached.turnId !== current.turnId)
        return (
            current.ancestors?.includes(cached.turnId) &&
            (!message || current.ancestors.includes(message)) &&
            (cached.phase?.at ?? 0) <= (current.promptAt ?? 0)
        );
    if (cached.promptAt !== undefined && cached.promptAt !== current.promptAt) return false;
    return (
        !message ||
        message === (cloudTerminalMessage(current.phase ?? undefined) ?? current.pendingReply)
    );
}

function missingActivity(row: CloudConversation, get: Access, bound: Binding) {
    row.activity = null;
    if (get("iU") != null) row.phaseConflict = "optimistic";
    else if (get("xG") || row.running) row.phaseConflict = "active";
    else if (!bound.terminal) {
        bound.missingUntil ??= Date.now() + 12000;
        if (Date.now() < bound.missingUntil) row.checkingTurn = true;
    }
}

function checkTurn(get: Access, bound: Binding, current: CloudActivity, row: CloudConversation) {
    const input = selectedPath(get("Jv"), get("Od"), bound.turnId);
    if (
        !input ||
        input.parent !== bound.parent ||
        input.at !== bound.promptAt ||
        current.turnId !== bound.turnId
    )
        return;
    if (!agreesWithDetail(row.activity, current)) return;
    const message = cloudTerminalMessage(current.phase ?? undefined) ?? current.pendingReply;
    if (bound.terminal && bound.terminal !== message) return;
    if (message) {
        if (row.running || get("xG") !== false || get("H") !== false || get("Od") !== message)
            return;
        bound.terminal = message;
    }
    return resolveReply(get, current, row.activity, bound.stream);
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
) {
    const turns = new Map<ThreadId, Binding>();
    let available: (id: ThreadId) => CloudConversation | undefined = () => undefined;
    const inherited = new Map<ThreadId, string>();
    const access =
        (id: ThreadId, reader = scope): Access =>
        (name) => {
            const atom = atoms[name];
            return atom && reader.get(atom, id);
        };
    function capture(id: ThreadId, activity: CloudActivity | null, get = access(id)) {
        if (!activity || activity.phase?.state !== "in_progress") return;
        const previous = turns.get(id);
        if (previous?.turnId === activity.turnId) return;
        turns.delete(id);
        const binding: Binding | undefined = bind(get, id, activity);
        if (binding?.stream && inherited.get(id) === binding.stream.id) delete binding.stream;
        if (binding && turns.size < 16) turns.set(id, binding);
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
    function inspect(
        row: CloudConversation,
        bound: Binding,
        get: Access,
        activity: CloudActivity | null,
    ) {
        if (!activity || get("iU") !== null) {
            missingActivity(row, get, bound);
            if (row.phaseConflict) turns.delete(row.id);
            return;
        }
        const checked = checkTurn(get, bound, activity, row);
        if (!checked) {
            row.activity = null;
            row.phaseConflict = row.running || get("xG") ? "active" : "branch";
            turns.delete(row.id);
            return;
        }
        if (checked.phase?.state === "in_progress") row.checkingTurn = true;
        row.activity = checked;
        row.running = checked.phase?.terminal === false;
    }
    return {
        signal(id: ThreadId, reader: Reader, ready: boolean) {
            const get = access(id);
            runningRequest(id, reader, get, ready);
            const binding = turns.get(id);
            if (!binding) return;
            for (const atom of [atoms.rG, atoms.i4, atoms.MS, atoms.r4])
                if (atom) reader.get(atom, id);
            if (binding.stream && !observeStream(get, binding.stream, binding.turnId))
                delete binding.stream;
        },
        clear() {
            turns.clear();
            inherited.clear();
            available = () => undefined;
        },
        check(row: CloudConversation, visible?: CloudActivity) {
            if (visible) capture(row.id, visible);
            const bound = turns.get(row.id);
            if (!bound) return false;
            const reader = branchSnapshot(scope, atoms.Jv);
            const get = access(row.id, reader);
            if (!eligible(row, bound, get)) {
                turns.delete(row.id);
                return false;
            }
            inspect(row, bound, get, visible ?? read(row.id, reader));
            return true;
        },
        retain(current: (id: ThreadId) => CloudConversation | undefined) {
            available = current;
            for (const id of turns.keys()) if (!available(id)) turns.delete(id);
        },
    };
}
