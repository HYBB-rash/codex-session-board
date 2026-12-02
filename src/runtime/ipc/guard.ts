import type { IpcMain, IpcMainInvokeEvent } from "electron";

export interface FrameIdentity {
    url: string;
    parent: unknown;
}

export function isAppUrl(url: string): boolean {
    try {
        return new URL(url).protocol === "app:";
    } catch {
        return false;
    }
}

export function trustedAppFrame(frame: FrameIdentity | null | undefined): boolean {
    if (frame == null || !("parent" in frame) || frame.parent !== null) return false;
    return typeof frame.url === "string" && isAppUrl(frame.url);
}

export function boardFrame(event: Pick<IpcMainInvokeEvent, "senderFrame">): boolean {
    return event.senderFrame?.parent === null && event.senderFrame.url === "app://-/index.html";
}

export function handleBoard(
    ipc: IpcMain,
    operation: string,
    run: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
) {
    ipc.handle(`codex-enhancer:${operation}`, (event, ...args) => {
        if (!boardFrame(event)) throw new Error("enhancer IPC rejected");
        return run(event, ...args);
    });
}
