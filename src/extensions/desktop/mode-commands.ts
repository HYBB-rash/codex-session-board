import { conversationScrim } from "./conversation-route.js";

const modeCommands = ["switchToMode1", "switchToMode2", "switchToMode3"] as const;
type ModeCommand = (typeof modeCommands)[number];

interface NativeCommandRegistry {
    aP?(command: ModeCommand, context: unknown): boolean;
    zf?(
        command: ModeCommand,
        handle: () => true,
        options: { isActive(context: unknown): boolean },
    ): () => void;
}

export function protectNativeModeCommands(anchor: Element, registry: NativeCommandRegistry) {
    const { aP: hasCommand, zf: register } = registry;
    if (typeof hasCommand !== "function" || typeof register !== "function") return;
    const releases: (() => void)[] = [];
    const release = () => {
        for (const remove of releases.splice(0)) remove();
    };
    try {
        for (const command of modeCommands) {
            let checkingNative = false;
            const isActive = (context: unknown) => {
                if (
                    checkingNative ||
                    !anchor.isConnected ||
                    !anchor.querySelector(`[${conversationScrim}]`)
                )
                    return false;
                checkingNative = true;
                try {
                    return hasCommand(command, context);
                } finally {
                    checkingNative = false;
                }
            };
            const unregister = register(command, () => true, { isActive });
            if (typeof unregister !== "function") throw new Error("原生命令无法注销");
            releases.push(unregister);
        }
        return release;
    } catch (error) {
        release();
        throw error;
    }
}
