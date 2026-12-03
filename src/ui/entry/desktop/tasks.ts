import { createApp, shallowRef } from "vue";
import { hostId, isThreadId } from "../../../extensions/desktop/identity";
import {
    type MainConversation,
    mainConversationValue,
} from "../../../extensions/desktop/main-conversation";
import { labels, oldArchiveSection } from "../../../extensions/placement";
import { isRecord } from "../../../object";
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

function readMainConversation(container: HTMLElement): MainConversation | null {
    const encoded = container.getAttribute(mainConversationValue);
    if (encoded === null) return null;
    let value: unknown;
    try {
        value = JSON.parse(encoded);
    } catch {
        return null;
    }
    if (!isRecord(value)) return null;
    const { accountScope, hostId: host, threadId } = value;
    const targetHost = typeof host === "string" ? hostId(host) : null;
    return targetHost && typeof accountScope === "string" && isThreadId(threadId)
        ? { accountScope, hostId: targetHost, threadId }
        : null;
}

export const mountTaskSidebar: MountTasks = (container, board, expand) => {
    const root = container.attachShadow({ mode: "open" });
    const styles = document.createElement("style");
    styles.textContent = `${boardStyles}\n${taskStyles}`;
    const mount = document.createElement("div");
    root.append(styles, mount);
    const nativeStyles = nativeTaskSectionStyle();
    const mainConversation = shallowRef(readMainConversation(container));
    const observer = new MutationObserver(() => {
        mainConversation.value = readMainConversation(container);
    });
    observer.observe(container, { attributes: true, attributeFilter: [mainConversationValue] });
    const app = createApp(TaskSidebar, {
        board,
        mainConversation,
        expand,
        setEnhancerVisible(visible: boolean) {
            container.toggleAttribute(enhancerView, visible);
        },
    });
    const unmount = () => {
        observer.disconnect();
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
