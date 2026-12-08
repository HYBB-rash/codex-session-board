import { createApp, shallowRef } from "vue";
import type { MainConversation } from "../../../extensions/desktop/main-conversation";
import type { MountTasks } from "../../../runtime/preload";
import boardStyles from "../../page.css?inline";
import TaskSidebar from "./TaskSidebar.vue";
import taskStyles from "./tasks.css?inline";

export const mountTaskSidebar: MountTasks = (surface, board, expand, watchMain, changes) => {
    const { container } = surface;
    const root = container.attachShadow({ mode: "open" });
    const styles = document.createElement("style");
    styles.textContent = `${boardStyles}\n${taskStyles}`;
    const mount = document.createElement("div");
    root.append(styles, mount);
    const mainConversation = shallowRef<MainConversation | null>(null);
    const stopWatch = watchMain((conversation) => {
        mainConversation.value = conversation;
    });
    const app = createApp(TaskSidebar, {
        board,
        changes,
        mainConversation,
        expand,
        setEnhancerVisible: (visible: boolean) => surface.setNativeSectionsHidden(visible),
    });
    const unmount = () => {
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
