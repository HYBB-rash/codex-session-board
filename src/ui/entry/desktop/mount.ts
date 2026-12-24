import { shallowRef } from "vue";
import { desktopDictation } from "../../../extensions/desktop/sticky-dictation";
import type { ConnectResults, MountBoard } from "../../../runtime/preload";
import { bindDesktopResults } from "../../archive/pilot";
import { createWindowResults, type WindowResults } from "../../archive/recent-results";
import type { BoardFilterMemory } from "../../browse/filters";
import { mountBoardPage } from "../../mount";

declare global {
    interface Window {
        __codexEnhancerRecentResults?: WindowResults;
    }
}

const windowFilters: BoardFilterMemory = new Map();

export const mountEnhancerBoard: MountBoard = (
    panel,
    request,
    close,
    conversation,
    desktopResults,
    collapse,
    changes,
) => {
    const container = document.createElement("div");
    container.style.height = "100%";
    container.style.setProperty("--board-height", "100%");
    const root = container.attachShadow({ mode: "open" });
    panel.append(container);
    const visible = shallowRef(!panel.hidden);
    const visibility = new MutationObserver(() => {
        visible.value = !panel.hidden;
    });
    const unmount = mountBoardPage(root, request, {
        visible,
        dictation: desktopDictation,
        close,
        conversation,
        filterMemory: windowFilters,
        ...(changes && { changes }),
        ...(collapse && { collapse }),
        ...(desktopResults && { desktopResults }),
    });
    visibility.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    return () => {
        visibility.disconnect();
        unmount();
        container.remove();
    };
};

export const connectRecentResults: ConnectResults = (board, signal, boardRoute) => {
    window.__codexEnhancerRecentResults ??= createWindowResults();
    const results = window.__codexEnhancerRecentResults;
    const pilot = bindDesktopResults(results, {
        request: (path, body, scope) => board.requestRecentArchive(path, body, scope, boardRoute()),
        owns: (account) => !signal.aborted && board.accountScope() === account,
    });
    const unsubscribe = board.watchRecentArchive((scope) => {
        if (scope) results.select(scope);
        else results.active.value = undefined;
        void pilot.reconcile();
    });
    signal.addEventListener("abort", unsubscribe, { once: true });
    return pilot;
};
