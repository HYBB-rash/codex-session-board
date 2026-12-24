import { object } from "../../object.js";
import {
    type CloudActivity,
    type CloudTurnHint,
    cloudActivity,
    cloudTerminalMessage,
    isCloudWait,
    isLoadedCloudActivity,
    type LoadedCloudActivity,
    resolvedCloudWait,
} from "../cloud-activity.js";
import {
    type CloudConversation,
    type CloudPhaseConflict,
    isCloudHandoffStatus,
} from "../cloud-directory.js";
import {
    agreesWithDetail,
    boundCloudTurns,
    type NativeReplyCheck,
    pendingOnSelectedMessage,
    selectedPath,
} from "./cloud-bound-turns.js";
import type { RetryBranch } from "./cloud-regeneration.js";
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
    uh?: Atom;
    zn?: Atom;
    Dm?: Atom;
    MS?: Atom;
    fY?: Atom;
    LT?: Atom;
    i4?: Atom;
    rG?: Atom;
    R1?: Atom;
    stopping?: Atom;
    F1?: Atom;
    r4?: Atom;
    Wb?: Atom;
    HZ?: Atom;
    gh?: Atom;
}

type Reader = Pick<DesktopScope, "get">;

export function readLoadedCloudActivity(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
    hint?: CloudTurnHint,
    draftId?: string,
) {
    return datedPhase(readCurrentCloudActivity(scope, atoms, id, draftId, hint));
}

function sameDisplayedTurn(activity: CloudActivity, displayed: CloudActivity | null) {
    if (!displayed || activity.turnId !== displayed.turnId) return false;
    if (activity.pendingReply) return activity.pendingReply === displayed.pendingReply;
    if (!activity.phase || activity.phase.key !== displayed.phase?.key) return false;
    return isCloudWait(activity)
        ? isCloudWait(displayed)
        : typeof activity.phase.at === "number" && activity.phase.at === displayed.phase.at;
}

function optimisticMessage(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    key: string,
    turn: string,
) {
    const statuses = atoms.Dm && object(scope.get(atoms.Dm, key));
    return object<"isOptimistic">(statuses?.[turn])?.isOptimistic === true;
}

function terminalBranch(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    key: string,
    mapping: unknown,
    node: unknown,
    activity: CloudActivity,
    retry?: RetryBranch,
) {
    const status = atoms.r4 && scope.get(atoms.r4, key);
    if (isCloudHandoffStatus(status) || status === 3) return false;
    if (atoms.xG && scope.get(atoms.xG, key) === true) return false;
    if (atoms.LT && scope.get(atoms.LT, key) != null) return false;
    if (atoms.Wb && scope.get(atoms.Wb, key) === true) return false;
    if (atoms.HZ && scope.get(atoms.HZ, key) != null) return false;
    const turn = activity.turnId;
    if (!turn || !Object.hasOwn(object(mapping) ?? {}, turn)) return true;
    return Boolean(selectedPath(mapping, node, turn, undefined, retry));
}

function reconcileCandidate(current: CloudActivity, cached: CloudActivity) {
    if (current.handoff) return { activity: current, conflict: "handoff" as const };
    if (!current.pendingReply && !isCloudWait(current)) return;
    if (!agreesWithDetail(cached, current)) return { activity: null, conflict: "branch" as const };
    return { activity: current };
}

function readBranch(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    key: string,
    hint?: CloudTurnHint,
    firstTurnOnly?: true,
    retry?: RetryBranch,
) {
    const { Jv, Od, H, iU } = atoms;
    if (!Jv || !Od || !H || !iU) return null;
    const running = scope.get(H, key);
    if (typeof running !== "boolean" || hint?.terminal === running) return null;
    const optimistic = scope.get(iU, key);
    if (optimistic != null) return null;
    const mapping = scope.get(Jv, key);
    const current_node = scope.get(Od, key);
    const activity = cloudActivity({ mapping, current_node }, running, firstTurnOnly);
    const turnId = activity?.turnId;
    if (!isUuid(turnId) || optimisticMessage(scope, atoms, key, turnId)) return null;
    if (!activity) return null;
    if (isCloudWait(activity) || activity.handoff) return activity;
    if (!running && !terminalBranch(scope, atoms, key, mapping, current_node, activity, retry))
        return null;
    if (activity.pendingReply) return activity;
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
        : (atoms.iU && scope.get(atoms.iU, id) === hint.turnId) ||
          optimisticMessage(scope, atoms, id, hint.turnId);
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
        return datedPhase(readBranch(reader, atoms, assigned ? id : draftId, undefined, true));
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

function reconcileWait(cached: CloudActivity, loaded: LoadedCloudActivity) {
    if (resolvedCloudWait(cached, loaded)) return loaded;
    return pendingOnSelectedMessage(cached, loaded, cloudTerminalMessage(loaded.phase)) ?? null;
}

export function reconcileLoadedBranch(
    cached: CloudActivity | null | undefined,
    loaded: LoadedCloudActivity | null,
) {
    const phase = cached?.phase;
    if (!phase) return cached;
    if (!loaded) return null;
    if (isCloudWait(cached)) return reconcileWait(cached, loaded);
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

export function readCurrentCloudActivity(
    scope: Reader,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
    draftId?: string,
    hint?: CloudTurnHint,
    retry?: RetryBranch,
) {
    if (!atoms.jS || scope.get(atoms.jS, id) !== id) return null;
    const activity = readBranch(scope, atoms, id, hint, undefined, retry);
    if (!activity || draftId === undefined) return activity;
    if (
        !isLocalCloudDraftId(draftId) ||
        scope.get(atoms.jS, draftId) !== id ||
        !atoms.Od ||
        scope.get(atoms.Od, draftId) !== scope.get(atoms.Od, id)
    )
        return null;
    return sameDisplayedTurn(activity, readBranch(scope, atoms, draftId, hint, undefined, retry))
        ? activity
        : null;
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
    if (current?.turnId && !current.phase && !current.pendingReply) return "branch";
    return undefined;
}

function datedPhase(current: CloudActivity | null) {
    return current?.turnId &&
        isLoadedCloudActivity(current, {
            turnId: current.turnId,
            terminal: current.phase?.terminal === true,
        })
        ? current
        : null;
}

export function loadedBranchSignals(
    scope: DesktopScope,
    atoms: LoadedConversationAtoms,
    nativeReply?: NativeReplyCheck,
    stopTarget?: (
        button: HTMLButtonElement,
    ) => { id: ThreadId; activity: CloudActivity | null } | undefined,
) {
    const { mD, jS, H, Od, iU, fl, xG } = atoms;
    const bound = boundCloudTurns(
        scope,
        atoms,
        (id, reader, retry) =>
            readCurrentCloudActivity(reader, atoms, id, undefined, undefined, retry),
        nativeReply,
    );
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
        bound,
        stopClicked(event: Event) {
            if (!event.isTrusted || !stopTarget) return;
            const button = event
                .composedPath()
                .find((node): node is HTMLButtonElement => node instanceof HTMLButtonElement);
            if (
                !button ||
                button.disabled ||
                !button.closest(
                    "[data-app-action-timeline-scroll] [data-composer-trailing-controls]",
                ) ||
                !button.checkVisibility({ visibilityProperty: true }) ||
                !/^(?:Stop|Stop response|Stop generating|停止|停止回复|停止生成|停止回答|停止响应)$/i.test(
                    button.getAttribute("aria-label") ?? "",
                )
            )
                return;
            try {
                const target = stopTarget(button);
                if (target) bound.requestStop(target.id, target.activity);
            } catch {}
        },
        selectedBranch(id: ThreadId, projectId: string | null, cached: unknown) {
            if (!fl || !scope.get(fl, id)) return cached;
            const { Jv, uh, zn } = atoms;
            if (
                !Jv ||
                !Od ||
                !uh ||
                !zn ||
                scope.get(uh, id) !== "tpp" ||
                scope.get(zn, id) !== projectId ||
                (iU && scope.get(iU, id) != null)
            )
                return;
            return { mapping: scope.get(Jv, id), current_node: scope.get(Od, id) };
        },
        matches(row: CloudConversation) {
            if (!fl || !scope.get(fl, row.id)) return true;
            if (atoms.uh && scope.get(atoms.uh, row.id) !== row.origin) return false;
            return !atoms.zn || scope.get(atoms.zn, row.id) === row.projectId;
        },
        watch(notify: () => void) {
            let ready = false;
            return scope.watch?.((reader) => {
                for (const id of ids(reader)) {
                    for (const atom of [H, Od, iU, fl, xG, atoms.LT])
                        if (atom) reader.get(atom, id);
                    bound.signal(id, reader, ready);
                }
                if (ready) notify();
                ready = true;
            });
        },
        check(id: ThreadId, cached: CloudActivity) {
            if (!fl || !scope.get(fl, id)) return { activity: cached };
            const current = readCurrentCloudActivity(scope, atoms, id);
            const candidate = current && reconcileCandidate(current, cached);
            if (candidate) return candidate;
            const loaded = datedPhase(current);
            const activity = reconcileLoadedBranch(cached, loaded) ?? null;
            if (activity) return { activity };
            const conflict = loaded ? ("branch" as const) : loadedConflict(scope, atoms, id);
            return { activity, conflict };
        },
    };
}
