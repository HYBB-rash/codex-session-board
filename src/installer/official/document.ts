import { connectionIssue, connectionText } from "../../i18n/command/connection.js";
import type { CdpConnection } from "./attach.js";
import { launcherFault } from "./proof.js";
import type { PageTrace } from "./trace.js";

type Frame = { id?: string; loaderId?: string; parentId?: string; url?: string };
type Context = {
    id: number;
    uniqueId: string;
    auxData?: { isDefault?: boolean; frameId?: string };
};
type PageEvent = {
    frame?: Frame;
    frameId?: string;
    context?: Context;
    executionContextId?: number;
    executionContextUniqueId?: string;
};

function documentUrl(url: unknown) {
    return typeof url === "string" && url.split(/[?#]/, 1)[0] === "app://-/index.html";
}

async function mainFrame(connection: CdpConnection, pageId: string) {
    const target = await connection.call("Target.getTargetInfo");
    const info = (target.result as { targetInfo?: { targetId: string; type: string; url: string } })
        ?.targetInfo;
    if (target.error || info?.targetId !== pageId || info.type !== "page" || !documentUrl(info.url))
        throw launcherFault("document", connectionText("target"));
    const tree = await connection.call("Page.getFrameTree");
    const frame = (tree.result as { frameTree?: { frame?: Frame } })?.frameTree?.frame;
    if (
        tree.error ||
        !frame?.id ||
        !frame.loaderId ||
        frame.parentId !== undefined ||
        !documentUrl(frame.url)
    )
        throw launcherFault("document", connectionText("document"));
    return { ...frame, id: frame.id, loaderId: frame.loaderId };
}

function replacesDocument(
    method: string | null,
    event: PageEvent,
    frame: Frame,
    context?: Context,
) {
    switch (method) {
        case null:
        case "Inspector.detached":
        case "Inspector.targetCrashed":
        case "Runtime.executionContextsCleared":
            return true;
        case "Page.frameNavigated":
            return !event.frame?.parentId || event.frame.id === frame.id;
        case "Page.navigatedWithinDocument":
        case "Page.frameDetached":
        case "Page.frameStartedLoading":
        case "Page.frameRequestedNavigation":
            return event.frameId === frame.id;
        case "Runtime.executionContextDestroyed":
            return (
                context !== undefined &&
                (event.executionContextId === context.id ||
                    event.executionContextUniqueId === context.uniqueId)
            );
        default:
            return false;
    }
}

function sameWorld(method: string | null, event: PageEvent, context?: Context) {
    return (
        method !== "Runtime.bindingCalled" ||
        (context !== undefined && event.executionContextId === context.id)
    );
}

function mainContext(next: Context, frame: Frame) {
    return next.auxData?.isDefault === true && next.auxData.frameId === frame.id;
}

function validContext(value: Context) {
    return (
        Number.isSafeInteger(value.id) &&
        value.id > 0 &&
        typeof value.uniqueId === "string" &&
        value.uniqueId.length > 0
    );
}

export async function bindDocument(
    socket: CdpConnection,
    pageId: string,
    trace?: PageTrace,
): Promise<CdpConnection> {
    if ((await socket.call("Page.enable")).error) throw connectionIssue("navigation");
    const frame = await mainFrame(socket, pageId);
    const listeners = new Set<Parameters<CdpConnection["onEvent"]>[0]>();
    let context: Context | undefined;
    let closed = false;
    function close(reason = "connection-closed") {
        if (closed) return;
        closed = true;
        trace?.end(reason);
        socket.close();
        for (const listener of listeners) listener(null, undefined);
        listeners.clear();
    }
    function check() {
        if (closed) throw launcherFault("document", connectionText("stale"));
    }
    function acceptContext(method: string | null, next?: Context) {
        if (method !== "Runtime.executionContextCreated" || !next || !mainContext(next, frame))
            return true;
        if (context || !validContext(next)) return false;
        context = next;
        return true;
    }
    function observe(method: string | null, params: unknown) {
        const event = (params ?? {}) as PageEvent;
        if (closed) return;
        if (replacesDocument(method, event, frame, context))
            return close(method ?? "transport-closed");
        if (!acceptContext(method, event.context)) return close("main-context-replaced");
        if (!sameWorld(method, event, context)) return;
        for (const listener of listeners) listener(method, params);
    }
    socket.onEvent(observe);
    const enabled = await socket.call("Runtime.enable");
    const current = await mainFrame(socket, pageId);
    check();
    if (enabled.error || !context || current.id !== frame.id || current.loaderId !== frame.loaderId)
        throw launcherFault("document", connectionText("execution"));
    const { id, uniqueId } = context;
    trace?.bound(frame.id, frame.loaderId, uniqueId);
    return {
        close,
        onEvent(listener) {
            check();
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        async call(method, params, timeout) {
            check();
            const scoped =
                method === "Runtime.evaluate"
                    ? { ...params, uniqueContextId: uniqueId }
                    : method === "Runtime.addBinding"
                      ? { ...params, executionContextId: id }
                      : params;
            const reply = await socket.call(method, scoped, timeout);
            check();
            return reply;
        },
    };
}
