import type { IpcMain, IpcMainInvokeEvent, WebContents } from "electron";
import { whileActive } from "../requests.js";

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

const boardDocuments = new WeakMap<WebContents, AbortController>();

export function boardDocument(sender: WebContents): AbortSignal {
    const current = boardDocuments.get(sender);
    if (current) return current.signal;
    const lifetime = new AbortController();
    function retire() {
        sender.off("did-navigate", retire);
        sender.off("render-process-gone", retire);
        sender.off("destroyed", retire);
        boardDocuments.delete(sender);
        lifetime.abort(new Error("enhancer IPC rejected"));
    }
    sender.on("did-navigate", retire);
    sender.on("render-process-gone", retire);
    sender.on("destroyed", retire);
    boardDocuments.set(sender, lifetime);
    return lifetime.signal;
}

function boardRequestFrame(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    if (!frame || !boardFrame(event)) throw new Error("enhancer IPC rejected");
    const document = boardDocument(event.sender);
    const assertCurrent = () => {
        document.throwIfAborted();
        if (event.senderFrame !== frame || !boardFrame(event))
            throw new Error("enhancer IPC rejected");
    };
    return {
        document,
        async execute(script: string) {
            assertCurrent();
            const value = await whileActive(document, () => frame.executeJavaScript(script));
            assertCurrent();
            return value;
        },
    };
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

export function handleBoardRequest(
    ipc: IpcMain,
    channel: string,
    run: (frame: ReturnType<typeof boardRequestFrame>, ...args: unknown[]) => unknown,
) {
    handleBoard(ipc, channel, (event, ...args) => run(boardRequestFrame(event), ...args));
}
