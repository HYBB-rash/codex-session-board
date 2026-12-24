import { desktopAdapterIssue } from "../../i18n/wire/desktopAdapter.js";
import { sidebarBuild } from "./renderer.js";

const commands = {
    switchToMode1: "switch-mode",
    switchToMode2: "switch-mode",
    switchToMode3: "switch-mode",
    switchToChatGpt: "switch-mode",
    toggleSidebar: "native-navigation",
    newTask: "native-navigation",
    navigateBack: "native-navigation",
    navigateForward: "native-navigation",
    searchChats: "native-search",
    openCommandMenu: "native-search",
} as const;

type Command = keyof typeof commands;
export const commandEvents = {
    "switch-mode": "codex-enhancer:can-switch-mode",
    "native-navigation": "codex-enhancer:can-navigate",
    "native-search": "codex-enhancer:can-search",
} as const;
export const stopCommands = "codex-enhancer:stop-commands";
export const reselectNativeMode = "codex-enhancer:reselect-native-mode";
const registered = "data-codex-enhancer-commands";
const failedRelease = "data-codex-enhancer-command-release-failed";

interface NativeCommandRegistry {
    aP?(command: Command, context: unknown): boolean;
    Zu?(command: Command): boolean;
    zf?(
        command: Command,
        handle: (source?: unknown, key?: unknown, context?: unknown) => boolean,
        options: { isActive(context: unknown): boolean },
    ): () => void;
}

function windowCommands() {
    const build = sidebarBuild();
    const chatGpt = build === "26.1215.41732" || build === "26.1218.51550";
    return (Object.keys(commands) as Command[]).filter((id) => id !== "switchToChatGpt" || chatGpt);
}

function selectedTarget(anchor: Element, command: Command) {
    if (commands[command] !== "switch-mode") return;
    const native = command === "switchToMode3" ? "codex" : "work";
    const matches = anchor.querySelectorAll?.(`button[data-codex-enhancer-mode="${native}"]`);
    return matches?.length === 1 ? matches[0] : undefined;
}

function unregisterAll(anchor: Element, callbacks: (() => void)[]) {
    const errors: unknown[] = [];
    for (const remove of callbacks) {
        try {
            remove();
        } catch (error) {
            errors.push(error);
        }
    }
    if (errors.length) {
        anchor.setAttribute(failedRelease, "");
        throw new AggregateError(errors, desktopAdapterIssue.release);
    }
}

export function protectNativeModeCommands(anchor: Element, registry: NativeCommandRegistry) {
    const { aP: hasCommand, zf: register, Zu: hasDefault } = registry;
    if (typeof hasCommand !== "function" || typeof register !== "function") return;
    if (anchor.hasAttribute(registered) || anchor.hasAttribute(failedRelease)) return;
    let active = false;
    const releases: (() => void)[] = [];
    const release = () => {
        active = false;
        if (!releases.length) return;
        anchor.removeEventListener(stopCommands, release);
        anchor.removeAttribute(registered);
        unregisterAll(anchor, releases.splice(0));
    };
    try {
        for (const command of windowCommands()) {
            const type = commandEvents[commands[command]];
            let checkingNative = false;
            const allowed = () => anchor.dispatchEvent(new Event(type, { cancelable: true }));
            const available = (context: unknown) => {
                checkingNative = true;
                try {
                    return hasCommand(command, context) || hasDefault?.(command) === true;
                } finally {
                    checkingNative = false;
                }
            };
            const isActive = (context: unknown) => {
                if (!active || checkingNative || !anchor.isConnected) return false;
                return (!allowed() || !!selectedTarget(anchor, command)) && available(context);
            };
            const unregister = register(
                command,
                (_source, _key, context) => {
                    if (!active || !anchor.isConnected || !anchor.hasAttribute(registered))
                        return false;
                    if (!allowed()) return true;
                    const button = selectedTarget(anchor, command);
                    if (button && available(context))
                        button.dispatchEvent(new Event(reselectNativeMode));
                    return false;
                },
                { isActive },
            );
            if (typeof unregister !== "function") throw new Error(desktopAdapterIssue.unregister);
            releases.push(unregister);
        }
        anchor.setAttribute(registered, "");
        anchor.addEventListener(stopCommands, release);
        active = true;
        return release;
    } catch (error) {
        try {
            release();
        } catch (rollback) {
            throw new AggregateError([error, rollback], desktopAdapterIssue.rollback, {
                cause: error,
            });
        }
        throw error;
    }
}
