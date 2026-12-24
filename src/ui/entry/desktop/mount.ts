import { shallowRef } from "vue";
import { desktopDictation } from "../../../extensions/desktop/sticky-dictation";
import { getLocale, onLocale } from "../../../i18n/core";
import type { ConnectResults, MountBoard } from "../../../runtime/preload";
import { bindDesktopResults } from "../../archive/pilot";
import { createWindowResults, type WindowResults } from "../../archive/recent-results";
import type { BoardFilterMemory } from "../../browse/filters";
import { mountBoardPage } from "../../mount";
import boardStyles from "../../page.css?inline";
import { desktopAssistance } from "./assistance";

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
    access,
) => {
    const lifetime = new AbortController();
    const container = document.createElement("div");
    container.style.height = "100%";
    container.style.setProperty("--board-height", "100%");
    const root = container.attachShadow({ mode: "open" });
    panel.append(container);
    const resultHost = document.createElement("div");
    resultHost.setAttribute("data-result-host", "");
    resultHost.style.display = "contents";
    const styles = document.createElement("style");
    styles.textContent = boardStyles;
    const resultSurface = document.createElement("div");
    resultSurface.className = "board-page";
    resultSurface.style.display = "contents";
    resultHost.attachShadow({ mode: "open" }).append(styles, resultSurface);
    panel.append(resultHost);
    const visible = shallowRef(!panel.hidden);
    const visibility = new MutationObserver(() => {
        visible.value = !panel.hidden;
    });
    const unmount = mountBoardPage(root, request, {
        visible,
        floatingResults: () => (container.inert ? resultSurface : undefined),
        dictation: desktopDictation,
        ...desktopAssistance(access, lifetime.signal),
        close,
        conversation,
        filterMemory: windowFilters,
        ...(changes && { changes }),
        ...(collapse && { collapse }),
        ...(desktopResults && { desktopResults }),
    });
    const setResultLanguage = () => {
        resultSurface.lang = getLocale();
    };
    setResultLanguage();
    onLocale(setResultLanguage, lifetime.signal);
    visibility.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    return () => {
        lifetime.abort();
        visibility.disconnect();
        unmount();
        resultHost.remove();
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
