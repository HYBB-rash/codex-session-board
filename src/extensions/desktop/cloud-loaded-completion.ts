import { cloudActivity, isLoadedCloudCompletion } from "../cloud-activity.js";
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

export function readLoadedCloudCompletion(
    scope: DesktopScope,
    { jS, Jv, Od, H, iU }: LoadedConversationAtoms,
    id: ThreadId,
    turnId: string,
) {
    if (!jS || !Jv || !Od || !H || !iU) return null;
    if (scope.get(jS, id) !== id || scope.get(H, id) !== false || scope.get(iU, id) === turnId)
        return null;
    const activity = cloudActivity(
        { mapping: scope.get(Jv, id), current_node: scope.get(Od, id) },
        false,
    );
    return isLoadedCloudCompletion(activity, turnId) ? activity : null;
}
