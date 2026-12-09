import { type CloudTurnHint, cloudActivity, isLoadedCloudActivity } from "../cloud-activity.js";
import type { ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

const acknowledgementWaitMs = 1250;
type Atom = { value: unknown };

interface LoadedConversationAtoms {
    jS?: Atom;
    Jv?: Atom;
    Od?: Atom;
    H?: Atom;
    iU?: Atom;
}

export function readLoadedCloudActivity(
    scope: Pick<DesktopScope, "get">,
    { jS, Jv, Od, H, iU }: LoadedConversationAtoms,
    id: ThreadId,
    hint: CloudTurnHint,
) {
    if (!jS || !Jv || !Od || !H || !iU) return null;
    const running = !hint.terminal;
    if (
        scope.get(jS, id) !== id ||
        scope.get(H, id) !== running ||
        scope.get(iU, id) === hint.turnId
    )
        return null;
    const activity = cloudActivity(
        { mapping: scope.get(Jv, id), current_node: scope.get(Od, id) },
        running,
    );
    return isLoadedCloudActivity(activity, hint) ? activity : null;
}

export async function waitForLoadedCloudActivity(
    scope: DesktopScope,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
    hint: CloudTurnHint,
    signal: AbortSignal,
) {
    if (signal.aborted) return null;
    const read = (reader: Pick<DesktopScope, "get">) =>
        readLoadedCloudActivity(reader, atoms, id, hint);
    const activity = read(scope);
    if (
        activity ||
        hint.terminal ||
        !scope.watch ||
        !atoms.jS ||
        scope.get(atoms.jS, id) !== id ||
        !atoms.iU ||
        scope.get(atoms.iU, id) !== hint.turnId
    )
        return activity;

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
