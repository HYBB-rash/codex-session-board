import { type Ref, render } from "vue";
import type { DesktopResults } from "./archive/pilot";
import BoardPage from "./BoardPage.vue";
import type { BoardFilterMemory } from "./browse/filters";
import navigationStyles from "./browse/navigation.css?inline";
import ColumnSort from "./ColumnSort.vue";
import type { BoardConversation, BoardRequest, BoardSnapshot } from "./controller";
import type { OpenDictation } from "./edit/board-voice";
import type { EditorPorts } from "./edit/edits";
import type { BoardInstall } from "./install";
import { useLanguage } from "./language";
import sharedStyles from "./page.css?inline";
import type { BoardSession } from "./session";
import type { SessionChanges } from "./session-changes";
import stickyStyles from "./shared/card/sticky.css?inline";

function componentStyles(component: object) {
    return (component as { styles: string[] }).styles;
}

const boardStyles = [
    sharedStyles,
    navigationStyles,
    stickyStyles,
    ...componentStyles(BoardPage),
    ...componentStyles(ColumnSort),
].join("\n");

export interface BoardPageOptions {
    polishModels?(scope: string, signal: AbortSignal): Promise<{ id: string; name: string }[]>;
    polish?: EditorPorts["reason"]["polish"];
    titles?: {
        available?(session: BoardSession): boolean;
        suggest(session: BoardSession, signal: AbortSignal): Promise<string | null>;
        rename(session: BoardSession, title: string): Promise<void>;
    };
    dictation?: OpenDictation;
    visible?: Readonly<Ref<boolean>>;
    floatingResults?: () => HTMLElement | undefined;
    close?: () => void;
    collapse?: () => void;
    conversation?: BoardConversation;
    install?: BoardInstall | undefined;
    entry?: "mcp";
    desktopResults?: DesktopResults;
    filterMemory?: BoardFilterMemory;
    changes?: SessionChanges;
}

export function mountBoardPage(
    root: HTMLElement | ShadowRoot,
    request: BoardRequest,
    options: BoardPageOptions = {},
) {
    const filterMemory: BoardFilterMemory = options.filterMemory ?? new Map();
    const stylesElement = document.createElement("style");
    stylesElement.textContent = boardStyles;
    const container = document.createElement("div");
    container.style.display = "contents";
    root.append(stylesElement, container);

    function mount(snapshot?: BoardSnapshot) {
        render(
            <BoardPage
                {...options}
                filterMemory={filterMemory}
                key={snapshot?.offline ? "offline" : (snapshot?.accountScope ?? 0)}
                request={request}
                replaceAccount={mount}
                {...(snapshot ? { snapshot } : {})}
            />,
            container,
        );
    }

    const lifetime = new AbortController();
    useLanguage(root === document.body ? (options.entry ?? "web") : "desktop", lifetime.signal);
    let suspended = false;
    const unmount = () => {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        render(null, container);
        container.remove();
        stylesElement.remove();
        options.install?.dispose();
    };
    if (root === document.body) {
        const { signal } = lifetime;
        window.addEventListener(
            "pagehide",
            (event) => {
                if (!event.persisted) return unmount();
                suspended = true;
                render(null, container);
            },
            { signal },
        );
        window.addEventListener(
            "pageshow",
            (event) => {
                if (!event.persisted || !suspended) return;
                suspended = false;
                mount();
            },
            { signal },
        );
    }
    mount();
    return unmount;
}
