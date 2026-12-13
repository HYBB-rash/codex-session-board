import { createApp, shallowRef } from "vue";
import type { MainConversation } from "../../../extensions/desktop/main-conversation";
import type { MountTasks } from "../../../runtime/preload";
import boardStyles from "../../page.css?inline";
import TaskSidebar from "./TaskSidebar.vue";
import taskStyles from "./tasks.css?inline";

function sidebarInputBoundary(container: HTMLElement, root: ShadowRoot) {
    container.setAttribute("data-codex-character-input-boundary", "");
    const boundaries = new AbortController();
    root.addEventListener(
        "beforetoggle",
        () =>
            queueMicrotask(() => {
                if (!boundaries.signal.aborted)
                    container.toggleAttribute(
                        "data-codex-escape-boundary",
                        !!root.querySelector("dialog[open],:popover-open"),
                    );
            }),
        { capture: true, signal: boundaries.signal },
    );
    return () => {
        boundaries.abort();
        container.removeAttribute("data-codex-escape-boundary");
        container.removeAttribute("data-codex-character-input-boundary");
    };
}

export const mountTaskSidebar: MountTasks = (surface, board, expand, watchMain, changes) => {
    const { container } = surface;
    const root = container.attachShadow({ mode: "open" });
    const releaseInput = sidebarInputBoundary(container, root);
    const styles = document.createElement("style");
    styles.textContent = `${boardStyles}\n${taskStyles}`;
    const mount = document.createElement("div");
    root.append(styles, mount);
    const active = shallowRef(false);
    const stopMode = surface.watchEnhancer((visible) => {
        active.value = visible;
    });
    const mainConversation = shallowRef<MainConversation | null>(null);
    const stopWatch = watchMain((conversation) => {
        mainConversation.value = conversation;
    });
    const app = createApp(TaskSidebar, {
        board,
        changes,
        active,
        mainConversation,
        expand,
        setEnhancerVisible: (visible: boolean) => surface.setNativeSectionsHidden(visible),
    });
    const unmount = () => {
        releaseInput();
        stopMode();
        stopWatch();
        app.unmount();
    };
    try {
        app.mount(mount);
        return unmount;
    } catch (error) {
        unmount();
        throw error;
    }
};
