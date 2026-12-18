import { readFileSync } from "node:fs";
import { record } from "./trial.mjs";

export function watchInput() {
    const events = [];
    window.__trialInput = events;
    for (const type of ["click", "pointerdown", "pointerup", "focusin", "pagehide"]) {
        window.addEventListener(
            type,
            (event) => {
                const id = event.composedPath()[0]?.id;
                if (type !== "pagehide" && !["board-expand", "board-collapse"].includes(id)) return;
                events.push({ type, id, trusted: event.isTrusted, at: Date.now() });
                if (events.length > 28) events.shift();
            },
            true,
        );
    }
}

export function surface() {
    const root = document.querySelector("[data-codex-enhancer-tasks]");
    const handle = root?.shadowRoot?.getElementById("board-expand");
    const board = document.querySelector('[data-codex-enhancer-page="session-board"]');
    return {
        platform: window.__officialPlatform,
        bridge: !!window.__officialBridgeHost,
        installed: !!window.__officialBridgeInstalled,
        commands: document.documentElement.hasAttribute("data-codex-enhancer-commands"),
        mounted: !!root?.isConnected,
        expanded: handle?.ariaExpanded,
        focused: root?.shadowRoot?.activeElement === handle && !!handle,
        drawer: !!board?.checkVisibility(),
        visible: document.visibilityState,
        events: window.__trialInput,
    };
}

export async function inspect(ui, current) {
    const methods = readFileSync("/home/tester/app.log", "utf8")
        .split("\n")
        .filter(
            (line) =>
                line.includes("response_routed") && /method=turn\/(start|interrupt) /.test(line),
        );
    record("task-receipts", methods.slice(-10));
    if (!current()) return record("surface-unavailable", "ownership not verified");
    record("failure-surface", await ui.client.call(surface));
    if (current()) await ui.screenshot("failure");
}
