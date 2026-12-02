import { createApp } from "vue";
import { labels, oldArchiveSection } from "../../../extensions/placement";
import type { MountTasks } from "../../../runtime/preload";
import boardStyles from "../../page.css?inline";
import TaskSidebar from "./TaskSidebar.vue";
import taskStyles from "./tasks.css?inline";

const enhancerView = "data-codex-enhancer-task-view";

function nativeTaskSectionStyle() {
    const headings = [...Object.values(labels), oldArchiveSection].map(
        (label) => `[data-app-action-sidebar-section-heading="${CSS.escape(label)}"]`,
    );
    const section = "[data-app-action-sidebar-section]";
    const style = document.createElement("style");
    style.textContent = `
        [data-app-action-sidebar-scroll]:has(> [${enhancerView}])
            ${section}:is(${headings.join(", ")}):not(:has(${section})) {
            display: none !important;
        }
    `;
    document.head.append(style);
    return style;
}

export const mountTaskSidebar: MountTasks = (container, board) => {
    const root = container.attachShadow({ mode: "open" });
    const styles = document.createElement("style");
    styles.textContent = `${boardStyles}\n${taskStyles}`;
    const mount = document.createElement("div");
    root.append(styles, mount);
    const nativeStyles = nativeTaskSectionStyle();
    const app = createApp(TaskSidebar, {
        board,
        setEnhancerVisible(visible: boolean) {
            container.toggleAttribute(enhancerView, visible);
        },
    });
    const unmount = () => {
        try {
            app.unmount();
        } finally {
            container.removeAttribute(enhancerView);
            nativeStyles.remove();
        }
    };
    try {
        app.mount(mount);
        return unmount;
    } catch (error) {
        unmount();
        throw error;
    }
};
