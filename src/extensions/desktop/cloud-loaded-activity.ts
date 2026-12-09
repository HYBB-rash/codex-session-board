import { type CloudTurnHint, cloudActivity, isLoadedCloudActivity } from "../cloud-activity.js";
import type { ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

type Atom = { value: unknown };

interface LoadedConversationAtoms {
    jS?: Atom;
    Jv?: Atom;
    Od?: Atom;
    H?: Atom;
    iU?: Atom;
}

export function readLoadedCloudActivity(
    scope: DesktopScope,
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
