import { shallowRef } from "vue";
import type { LiveText } from "../i18n/core.js";
import { standalone } from "../i18n/standalone";
import { setFeedback } from "./feedback";

interface InstallPromptEvent extends Event {
    prompt(): Promise<unknown>;
    readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
    interface WindowEventMap {
        beforeinstallprompt: InstallPromptEvent;
    }
}

export interface BoardInstall {
    readonly available: boolean;
    prompt(): Promise<void>;
    dispose(): void;
}

function reportInstallError(signal: AbortSignal, message: LiveText) {
    if (signal.aborted) return;
    const feedback = document.getElementById("feedback");
    if (!feedback) return;
    setFeedback(feedback, message);
    feedback.className = "feedback error";
}

function registerWorker(signal: AbortSignal) {
    if ("serviceWorker" in navigator) {
        navigator.serviceWorker
            .register("/sw.js", { scope: "/", updateViaCache: "none" })
            .catch(() => {
                reportInstallError(signal, () => standalone("register"));
            });
    }
}

export function setupPwa(): BoardInstall | undefined {
    if (!window.isSecureContext || window.top !== window) return undefined;
    const lifetime = new AbortController();
    const options = { signal: lifetime.signal };
    const installed = window.matchMedia("(display-mode: standalone)");
    const installPrompt = shallowRef<InstallPromptEvent>();
    const hideInstall = () => {
        installPrompt.value = undefined;
    };
    async function promptInstall() {
        const prompt = installPrompt.value;
        if (!prompt) return;
        hideInstall();
        try {
            await prompt.prompt();
            await prompt.userChoice;
        } catch {
            reportInstallError(lifetime.signal, () => standalone("install"));
        }
    }
    window.addEventListener(
        "beforeinstallprompt",
        (event) => {
            event.preventDefault();
            if (installed.matches) return;
            installPrompt.value = event;
        },
        options,
    );
    window.addEventListener("appinstalled", hideInstall, options);
    installed.addEventListener(
        "change",
        () => {
            if (installed.matches) hideInstall();
        },
        options,
    );
    registerWorker(lifetime.signal);
    return {
        get available() {
            return installPrompt.value !== undefined;
        },
        prompt: promptInstall,
        dispose: () => lifetime.abort(),
    };
}
