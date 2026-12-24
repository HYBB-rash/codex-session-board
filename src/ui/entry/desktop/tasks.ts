import { createApp, shallowRef } from "vue";
import type { MainConversation } from "../../../extensions/desktop/main-conversation";
import type { MountTasks } from "../../../runtime/preload";
import { scrollbarStyle, watchScrollbar } from "../../../sidebar/scrollbar";
import { useLanguage } from "../../language";
import boardStyles from "../../page.css?inline";
import TaskSidebar from "./TaskSidebar.vue";
import taskStyles from "./tasks.css?inline";

export const mountTaskSidebar: MountTasks = (surface, board, expand, watchMain, changes) => {
    const { container } = surface;
    const root = container.attachShadow({ mode: "open" });
    const styles = document.createElement("style");
    const sessions = ".task-group:not([data-task-state]):has(+ details)";
    styles.textContent = `${boardStyles}\n${taskStyles}\n${scrollbarStyle(sessions)}`;
    const stopScrollbar = watchScrollbar(container, root, sessions);
    const mount = document.createElement("div");
    root.append(styles, document.createElement("slot"), mount);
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
    const lifetime = new AbortController();
    useLanguage("desktop", lifetime.signal);
    const unmount = () => {
        lifetime.abort();
        stopScrollbar();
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
