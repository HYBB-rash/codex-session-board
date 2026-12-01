import { render } from "vue";
import BoardPage from "./BoardPage.vue";
import type { BoardConversation, BoardRequest, BoardSnapshot } from "./controller";
import type { BoardInstall } from "./install";
import styles from "./page.css?inline";

export interface BoardPageOptions {
    close?: () => void;
    conversation?: BoardConversation;
    install?: BoardInstall | undefined;
    entry?: "mcp";
}

export function mountBoardPage(
    root: HTMLElement | ShadowRoot,
    request: BoardRequest,
    options: BoardPageOptions = {},
) {
    const stylesElement = document.createElement("style");
    stylesElement.textContent = styles;
    const container = document.createElement("div");
    container.style.display = "contents";
    root.append(stylesElement, container);

    function mount(snapshot?: BoardSnapshot) {
        render(
            <BoardPage
                {...options}
                key={snapshot?.accountScope ?? 0}
                request={request}
                replaceAccount={mount}
                {...(snapshot ? { snapshot } : {})}
            />,
            container,
        );
    }

    mount();
    const unmount = () => {
        render(null, container);
        container.remove();
        stylesElement.remove();
        options.install?.dispose();
    };
    if (root === document.body) window.addEventListener("pagehide", unmount, { once: true });
    return unmount;
}
