import { clientUpdateChannel } from "../../../extensions/client-updates.js";
import { observeClientUpdates } from "../../../extensions/desktop/client-updates.js";
import { bridgeIssue, bridgePrefix } from "../../../i18n/wire/bridge.js";
import type { BridgeRequest } from "../../../installer/official/board.js";
import {
    cloudConfirmationChannel,
    cloudRecordsChangedChannel,
} from "../../../runtime/board/cloud-confirmation.js";
import { pendingRequests } from "../../../runtime/requests.js";

declare global {
    interface Window {
        electronBridge?: { sendMessageFromView(value: unknown): unknown };
        __officialBridgeSend?: (value: string) => void;
        __officialBridgeInstalled?: boolean;
        __officialBridgePulse?: () => boolean;
        __officialPlatform?: string;
        __officialBootstrap?: unknown;
        __officialRequire?: (name: string) => unknown;
        __officialBridgeReply?: (id: number, ok: boolean, value: unknown) => void;
        __officialBridgeReceive?: (channel: string, value: unknown) => boolean;
        __officialBridgeStop?: () => void;
        __officialBridgeHost?: Window["__codexEnhancerHost"];
    }
}

const requestTimeoutMs = 60000;
const pending = pendingRequests<number, unknown>();
const binding = window.__officialBridgeSend;
let sequence = 0;
const lifetime = 15000;
let deadline = Date.now() + lifetime;
let timer: ReturnType<typeof setTimeout>;
let retiring = false;
let updates: AbortController | undefined;

function active() {
    if (window.__officialBridgeStop !== stop) return false;
    if (retiring) return true;
    if (Date.now() < deadline) return true;
    stop();
    return false;
}

function pulse() {
    if (retiring || !active()) return false;
    deadline = Date.now() + lifetime;
    clearTimeout(timer);
    timer = setTimeout(stop, lifetime);
    return true;
}

const scope = window as unknown as {
    process?: { env: Record<string, string | undefined>; platform: string; versions: object };
};
const fallbackProcess = {
    env: { NODE_ENV: "production" },
    platform: window.__officialPlatform ?? "unknown",
    versions: {},
};
async function forwardNative(packet: unknown) {
    if (!window.electronBridge) throw new Error(bridgeIssue.native);
    return window.electronBridge.sendMessageFromView(packet);
}

function request(
    method: BridgeRequest["method"],
    channel: string,
    args: unknown[],
): Promise<unknown> {
    if (!binding || !active()) return Promise.reject(new Error(bridgeIssue.disconnected));
    if (method === "invoke" && channel === "codex_desktop:message-from-view")
        return forwardNative(args[0]);
    const id = ++sequence;
    return pending.request(id, undefined, requestTimeoutMs, bridgePrefix.timeout + channel, () =>
        binding(JSON.stringify({ id, method, channel, args } satisfies BridgeRequest)),
    );
}

type Listener = (event: unknown, value: unknown) => void;
const channels = new Map<string, Set<Listener>>([
    ["codex-enhancer:board-relay", new Set()],
    [cloudConfirmationChannel, new Set()],
    [cloudRecordsChangedChannel, new Set()],
]);

const ipcRenderer = {
    send(channel: string, ...args: unknown[]): void {
        void request("send", channel, args).catch(() => undefined);
    },
    sendSync: (channel: string) =>
        channel === "codex_desktop:get-initial-sidebar-bootstrap"
            ? window.__officialBootstrap
            : undefined,
    invoke(channel: string, ...args: unknown[]): Promise<unknown> {
        return request("invoke", channel, args);
    },
    on(channel: string, listener: Listener) {
        channels.get(channel)?.add(listener);
    },
    removeListener(channel: string, listener: Listener) {
        channels.get(channel)?.delete(listener);
    },
};

function stop(): void {
    if (retiring || window.__officialBridgeStop !== stop) return;
    retiring = true;
    updates?.abort();
    clearTimeout(timer);
    window.removeEventListener("pagehide", stop);
    window.removeEventListener("popstate", stop);
    window.removeEventListener("hashchange", stop);
    window.navigation?.removeEventListener("currententrychange", stop);
    const host = window.__officialBridgeHost;
    delete window.__officialBridgeHost;
    try {
        if (host && host === window.__codexEnhancerHost) host.stop();
    } finally {
        pending.cancel(bridgeIssue.closed);
        for (const listeners of channels.values()) listeners.clear();
        if (window.__officialBridgeStop === stop) {
            delete window.__officialBridgeStop;
            window.__officialBridgeInstalled = false;
            delete window.__officialBridgeReply;
            delete window.__officialBridgePulse;
            delete window.__officialBootstrap;
            delete window.__officialPlatform;
            if (scope.process === fallbackProcess) delete scope.process;
            if (window.__officialBridgeSend === binding) delete window.__officialBridgeSend;
            delete window.__officialBridgeReceive;
            delete window.__officialRequire;
        }
    }
}

function install(): void {
    window.__officialBridgeStop?.();
    scope.process ??= fallbackProcess;
    window.__officialBridgeStop = stop;
    if (binding) window.__officialBridgeSend = binding;
    window.__officialBridgePulse = pulse;
    pulse();
    window.__officialBridgeInstalled = true;
    window.__officialBridgeReply = (id, ok, value) => {
        if (!active()) return;
        const job = pending.take(id);
        if (!job) return;
        if (ok) job.resolve(value);
        else job.reject(new Error(typeof value === "string" ? value : bridgeIssue.failed));
    };
    window.__officialBridgeReceive = (channel, value) => {
        const listeners = channels.get(channel);
        if (!active() || !listeners?.size) return false;
        for (const listener of listeners) listener(undefined, value);
        return true;
    };
    window.__officialRequire = (name) => {
        if (name === "electron") return { ipcRenderer };
        throw new Error(bridgePrefix.unsupported + name);
    };
    if (window.__officialPlatform === "linux" && typeof AbortController !== "undefined") {
        updates = new AbortController();
        void observeClientUpdates(updates.signal, () =>
            ipcRenderer.send(clientUpdateChannel),
        ).catch(() => undefined);
    }
    window.addEventListener("pagehide", stop, { once: true });
    window.addEventListener("popstate", stop, { once: true });
    window.addEventListener("hashchange", stop, { once: true });
    window.navigation?.addEventListener("currententrychange", stop, { once: true });
}

install();
