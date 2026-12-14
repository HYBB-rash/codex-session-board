import {
    type CloudActivity,
    type CloudTurnHint,
    cloudActivity,
    cloudTerminalMessage,
    isLoadedCloudActivity,
    type LoadedCloudActivity,
} from "../cloud-activity.js";
import type { CloudPhaseConflict } from "../cloud-directory.js";
import { isLocalCloudDraftId } from "./conversation-route.js";
import { isThreadId, isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

const acknowledgementWaitMs = 1250;
type Atom = { value: unknown };

export interface LoadedConversationAtoms {
    jS?: Atom;
    fl?: Atom;
    xG?: Atom;
    mD?: Atom;
    Jv?: Atom;
    Od?: Atom;
    H?: Atom;
    iU?: Atom;
}

type Reader = Pick<DesktopScope, "get">;

export function readLoadedCloudActivity(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
    hint?: CloudTurnHint,
    draftId?: string,
) {
    if (!atoms.jS || scope.get(atoms.jS, id) !== id) return null;
    const activity = readLoadedBranch(scope, atoms, id, hint);
    if (!activity || draftId === undefined) return activity;
    if (
        !isLocalCloudDraftId(draftId) ||
        scope.get(atoms.jS, draftId) !== id ||
        !atoms.Od ||
        scope.get(atoms.Od, draftId) !== scope.get(atoms.Od, id)
    )
        return null;
    const displayed = readLoadedBranch(scope, atoms, draftId, hint);
    return displayed?.phase.key === activity.phase.key && displayed.phase.at === activity.phase.at
        ? activity
        : null;
}

function readLoadedBranch(
    scope: Reader,
    { Jv, Od, H, iU }: LoadedConversationAtoms,
    key: string,
    hint?: CloudTurnHint,
    firstTurnOnly?: true,
) {
    if (!Jv || !Od || !H || !iU) return null;
    const running = scope.get(H, key);
    if (typeof running !== "boolean" || hint?.terminal === running) return null;
    const optimistic = scope.get(iU, key);
    if (optimistic != null && (!hint || optimistic === hint.turnId)) return null;
    const activity = cloudActivity(
        { mapping: scope.get(Jv, key), current_node: scope.get(Od, key) },
        running,
        firstTurnOnly,
    );
    const turnId = activity?.turnId;
    if (!isUuid(turnId) || optimistic === turnId) return null;
    const expected = hint ?? { turnId, terminal: !running };
    return isLoadedCloudActivity(activity, expected) ? activity : null;
}

export async function waitForLoadedCloudActivity(
    scope: DesktopScope,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
    hint: CloudTurnHint,
    signal: AbortSignal,
    waitForTerminal?: true,
    draftId?: string,
) {
    if (signal.aborted) return null;
    const read = (reader: Reader) => readLoadedCloudActivity(reader, atoms, id, hint, draftId);
    const activity = read(scope);
    if (activity || !scope.watch || !atoms.jS || scope.get(atoms.jS, id) !== id) return activity;
    const awaitingState = hint.terminal
        ? waitForTerminal === true
        : atoms.iU && scope.get(atoms.iU, id) === hint.turnId;
    return awaitingState ? waitForAcknowledgement(scope, read, signal) : null;
}

export async function waitForSubmittedCloudActivity(
    scope: DesktopScope,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
    draftId: string,
    signal: AbortSignal,
) {
    const { jS, Jv, Od } = atoms;
    if (signal.aborted || !jS || !Jv || !Od || scope.get(jS, draftId) !== id) return null;
    const read = (reader: Reader) => {
        if (reader.get(jS, draftId) !== id) return null;
        const assigned =
            reader.get(jS, id) === id &&
            reader.get(Jv, id) != null &&
            typeof reader.get(Od, id) === "string";
        return readLoadedBranch(reader, atoms, assigned ? id : draftId, undefined, true);
    };
    return read(scope) ?? (scope.watch ? waitForAcknowledgement(scope, read, signal) : null);
}

async function waitForAcknowledgement<Value>(
    scope: DesktopScope,
    read: (reader: Reader) => Value | null,
    signal: AbortSignal,
) {
    if (signal.aborted) return null;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: () => void = () => {};
    try {
        const settled = await new Promise<ReturnType<typeof read>>((resolve, reject) => {
            abort = () => resolve(null);
            signal.addEventListener("abort", abort, { once: true });
            timer = setTimeout(abort, acknowledgementWaitMs);
            stop = scope.watch?.((reader) => {
                try {
                    const result = read(reader);
                    if (result) resolve(result);
                } catch (error) {
                    reject(error);
                }
            });
        });
        return signal.aborted ? null : settled;
    } finally {
        stop?.();
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
    }
}

export function reconcileLoadedBranch(
    cached: CloudActivity | null | undefined,
    loaded: LoadedCloudActivity | null,
) {
    const phase = cached?.phase;
    if (!phase) return cached;
    if (!loaded) return null;
    const current = loaded.phase;
    if (current.key === phase.key) return current.at === phase.at ? cached : null;
    if (phase.at === null || current.at < phase.at) return null;
    if (current.turnId === phase.turnId) return !phase.terminal && current.terminal ? loaded : null;
    const message = cloudTerminalMessage(phase);
    if (
        !loaded.ancestors?.includes(phase.turnId) ||
        (message && !loaded.ancestors.includes(message))
    )
        return null;
    return loaded;
}

export function loadedConflict(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
): CloudPhaseConflict | undefined {
    const { iU, H, xG, jS, Jv, Od } = atoms;
    if (!jS || scope.get(jS, id) !== id) return;
    if (iU && scope.get(iU, id) != null) return "optimistic";
    if ((H && scope.get(H, id) === true) || (xG && scope.get(xG, id) === true)) return "active";
    if (!Jv || !Od) return;
    const current = cloudActivity(
        { mapping: scope.get(Jv, id), current_node: scope.get(Od, id) },
        false,
    );
    if (current?.unattributedInterruptionAt !== undefined) return "interruption";
    if (current?.turnId && !current.phase) return "branch";
    return undefined;
}

export function loadedBranchSignals(scope: DesktopScope, atoms: LoadedConversationAtoms) {
    const { mD, jS, H, Od, iU, fl, xG } = atoms;
    function ids(reader: Reader) {
        const list = mD && reader.get(mD);
        if (!Array.isArray(list) || !jS) return [];
        const known = new Set<ThreadId>();
        for (const key of list) {
            if (typeof key !== "string") continue;
            const id = reader.get(jS, key);
            if (isThreadId(id)) known.add(id);
        }
        return [...known];
    }
    return {
        watch(notify: () => void) {
            let ready = false;
            return scope.watch?.((reader) => {
                for (const id of ids(reader))
                    for (const atom of [H, Od, iU, fl, xG]) if (atom) reader.get(atom, id);
                if (ready) notify();
                ready = true;
            });
        },
        check(id: ThreadId, cached: CloudActivity) {
            if (!fl || !scope.get(fl, id)) return { activity: cached };
            const loaded = readLoadedCloudActivity(scope, atoms, id);
            if (loaded?.phase.terminal && xG && scope.get(xG, id) === true)
                return { activity: null, conflict: "active" as const };
            const activity = reconcileLoadedBranch(cached, loaded) ?? null;
            if (activity) return { activity };
            const conflict = loaded ? ("branch" as const) : loadedConflict(scope, atoms, id);
            return { activity, conflict };
        },
    };
}
