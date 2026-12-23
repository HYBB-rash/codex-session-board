import { fedoraUpdateModules } from "../client-updates.js";
import type { DesktopModules } from "./native-modules.js";
import { recognizedEntry, sidebarBuild } from "./renderer.js";

const markers = ["app-update-view.not-ready", "getRestartBlockers", "stateChanged(", "N:()=>"];

function updateSource(modules: DesktopModules, id: string) {
    if (!Object.hasOwn(modules.m, id)) return;
    const source = modules.m[id]?.toString();
    return source && markers.every((marker) => source.includes(marker)) ? source : undefined;
}

function matchesListeners(source: string, emitter: string | null) {
    const direct = [".add(", ".delete("];
    const emitted = [".subscribe(", ".emit("];
    const contains = (marker: string) => source.includes(marker);
    if (!emitter) return direct.every(contains) && !emitted.some(contains);
    return emitted.every(contains) && !direct.some(contains) && contains(`("${emitter}")`);
}

function subscription(build: string, modules: DesktopModules) {
    const contract = fedoraUpdateModules.get(build);
    if (!contract) return;
    const { id, emitter } = contract;
    const source = updateSource(modules, id);
    if (!source || !modules.c || !Object.hasOwn(modules.c, id)) return;
    for (const other of fedoraUpdateModules.values()) {
        if (other.id !== id && updateSource(modules, other.id)) return;
    }
    if (!matchesListeners(source, emitter)) return;
    const entry = modules.c[id];
    if (
        !entry ||
        Object.getOwnPropertyDescriptor(entry, "id")?.value !== id ||
        !Object.hasOwn(entry, "exports") ||
        !entry.exports ||
        !Object.hasOwn(entry.exports, "N")
    )
        return;
    const name = "N";
    const subscribe = entry.exports[name];
    return typeof subscribe === "function" && subscribe.length === 1 ? subscribe : undefined;
}

async function verifiedModules() {
    if (window.__officialPlatform !== "linux") return;
    const build = sidebarBuild();
    if (!fedoraUpdateModules.has(build)) return;
    const script = recognizedEntry();
    if (!script) return;
    const address = script.src;
    const { __webpack_require__: modules } = (await import(address)) as {
        __webpack_require__?: DesktopModules;
    };
    if (
        modules &&
        script === recognizedEntry() &&
        address === script.src &&
        sidebarBuild() === build
    )
        return { build, modules };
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
    const loaded = await load();
    if (signal.aborted || !loaded) return;
    const subscribe = subscription(loaded.build, loaded.modules);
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
