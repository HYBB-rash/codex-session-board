import { fedoraUpdatesVersion } from "../client-updates.js";
import type { DesktopModules } from "./native-modules.js";
import { recognizedEntry, sidebarBuild } from "./renderer.js";

const markers = ["app-update-view.not-ready", "getRestartBlockers", "stateChanged(", ".delete("];

function subscription(modules: DesktopModules) {
    const id = "Dlyg";
    if (!Object.hasOwn(modules.m, id)) return;
    const source = modules.m[id]?.toString();
    if (!source || !markers.every((marker) => source.includes(marker))) return;
    if (!modules.c || !Object.hasOwn(modules.c, id)) return;
    const entry = modules.c[id];
    if (
        !entry ||
        !("id" in entry) ||
        entry.id !== id ||
        !entry.exports ||
        !Object.hasOwn(entry.exports, "N")
    )
        return;
    const name = "N";
    const subscribe = entry.exports[name];
    return typeof subscribe === "function" && subscribe.length === 1 ? subscribe : undefined;
}

async function verifiedModules() {
    if (window.__officialPlatform !== "linux" || sidebarBuild() !== fedoraUpdatesVersion) return;
    const script = recognizedEntry();
    if (!script) return;
    const address = script.src;
    const { __webpack_require__: modules } = (await import(address)) as {
        __webpack_require__?: DesktopModules;
    };
    if (
        script === recognizedEntry() &&
        address === script.src &&
        sidebarBuild() === fedoraUpdatesVersion
    )
        return modules;
    return undefined;
}

function ready(state: unknown) {
    return (
        !!state &&
        typeof state === "object" &&
        "isUpdateReady" in state &&
        state.isUpdateReady === true &&
        "lifecycleState" in state &&
        state.lifecycleState === "ready"
    );
}

export async function observeClientUpdates(
    signal: AbortSignal,
    notify: () => void,
    load = verifiedModules,
) {
    const modules = await load();
    if (signal.aborted || !modules) return;
    const subscribe = subscription(modules);
    if (!subscribe) return;
    let active = false,
        sent = false,
        replay = false;
    function observe(value: unknown) {
        if (signal.aborted || sent) return;
        try {
            replay = ready(value);
            if (active && replay) {
                sent = true;
                notify();
            }
        } catch {
            return;
        }
    }
    const unsubscribe: unknown = subscribe(observe);
    if (typeof unsubscribe !== "function") return;
    const stop = () => {
        active = false;
        try {
            unsubscribe();
        } catch {
            return;
        }
    };
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    active = true;
    if (replay) {
        sent = true;
        notify();
    }
}
