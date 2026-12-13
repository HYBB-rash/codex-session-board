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
const registered = "data-codex-enhancer-commands";

interface NativeCommandRegistry {
    aP?(command: Command, context: unknown): boolean;
    Zu?(command: Command): boolean;
    zf?(
        command: Command,
        handle: () => true,
        options: { isActive(context: unknown): boolean },
    ): () => void;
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
            const isActive = (context: unknown) => {
                if (checkingNative || !anchor.isConnected) return false;
                if (anchor.dispatchEvent(new Event(type, { cancelable: true }))) return false;
                checkingNative = true;
                try {
                    return hasCommand(command, context) || hasDefault?.(command) === true;
                } finally {
                    checkingNative = false;
                }
            };
            const unregister = register(command, () => true, { isActive });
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
