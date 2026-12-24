import { mountBoardPage } from "../src/ui/mount.tsx";
import { desktopDictation } from "./sticky-voice-fixture.mjs";

export function mountEnhancerBoard(panel, request, close, conversation) {
    const container = document.createElement("div");
    container.style.height = "100%";
    container.style.setProperty("--board-height", "100%");
    panel.append(container);
    window.polishes = [];
    mountBoardPage(container.attachShadow({ mode: "open" }), request, {
        close,
        conversation,
        dictation: desktopDictation,
        polish(session, transcript, existingText, signal) {
            const pending = Promise.withResolvers();
            window.polishes.push({ id: session.id, transcript, existingText, signal, ...pending });
            return pending.promise;
        },
    });
}
