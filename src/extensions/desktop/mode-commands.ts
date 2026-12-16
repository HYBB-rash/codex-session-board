const commands = {
    switchToMode1: "switch-mode",
    switchToMode2: "switch-mode",
    switchToMode3: "switch-mode",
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

interface NativeCommandRegistry {
    aP?(command: Command, context: unknown): boolean;
    Zu?(command: Command): boolean;
    zf?(
        command: Command,
        handle: (source?: unknown, key?: unknown, context?: unknown) => boolean,
        options: { isActive(context: unknown): boolean },
    ): () => void;
}

function selectedTarget(anchor: Element, command: Command) {
    if (commands[command] !== "switch-mode") return;
    const native = command === "switchToMode3" ? "codex" : "work";
    const matches = anchor.querySelectorAll?.(`button[data-codex-enhancer-mode="${native}"]`);
    return matches?.length === 1 ? matches[0] : undefined;
}

export function protectNativeModeCommands(anchor: Element, registry: NativeCommandRegistry) {
    const { aP: hasCommand, zf: register, Zu: hasDefault } = registry;
    if (typeof hasCommand !== "function" || typeof register !== "function") return;
    if (anchor.hasAttribute(registered)) return;
    const releases: (() => void)[] = [];
    const release = () => {
        if (!releases.length) return;
        anchor.removeEventListener(stopCommands, release);
        anchor.removeAttribute(registered);
        for (const remove of releases.splice(0)) remove();
    };
    try {
        for (const command of Object.keys(commands) as Command[]) {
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
                if (checkingNative || !anchor.isConnected) return false;
                return (!allowed() || !!selectedTarget(anchor, command)) && available(context);
            };
            const unregister = register(
                command,
                (_source, _key, context) => {
                    if (!anchor.isConnected || !anchor.hasAttribute(registered)) return false;
                    if (!allowed()) return true;
                    const button = selectedTarget(anchor, command);
                    if (button && available(context))
                        button.dispatchEvent(new Event(reselectNativeMode));
                    return false;
                },
                { isActive },
            );
            if (typeof unregister !== "function") throw new Error("原生命令无法注销");
            releases.push(unregister);
        }
        anchor.setAttribute(registered, "");
        anchor.addEventListener(stopCommands, release);
        return release;
    } catch (error) {
        release();
        throw error;
    }
}
