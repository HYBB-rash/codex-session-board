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

export function boardFrame(event: { senderFrame?: FrameIdentity | null }): boolean {
    const frame = event.senderFrame;
    return frame?.parent === null && frame.url.split("?", 1)[0] === "app://-/index.html";
}

export function handleBoard(
    ipc: IpcMain,
    channel: string,
    run: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
) {
    ipc.handle(channel, (event, ...args) => {
        if (!boardFrame(event)) throw new Error("enhancer IPC rejected");
        return run(event, ...args);
    });
}
