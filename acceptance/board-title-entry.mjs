import { bindInteractions, interactionState } from "../src/runtime/interactions.ts";
import { mountBoardPage } from "../src/ui/mount.tsx";

export function mountEnhancerBoard(root, request, options) {
    const lifetime = new AbortController();
    bindInteractions(lifetime.signal, (event) => interactionState("board", root, event), {
        board: options.close,
        modeControl: () => undefined,
    });
    const unmount = mountBoardPage(root, request, options);
    return () => {
        lifetime.abort();
        unmount();
    };
}
