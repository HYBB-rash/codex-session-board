import type { BridgeRequest } from "../../../installer/official/board.js";
import { pendingRequests } from "../../../runtime/requests.js";

declare global {
    interface Window {
        __officialBridgeSend?: (value: string) => void;
        __officialBridgeInstalled?: boolean;
        __officialBootstrap?: unknown;
        __officialRequire?: (name: string) => unknown;
        __officialBridgeReply?: (id: number, ok: boolean, value: unknown) => void;
        __officialBridgeStop?: () => void;
        __officialBridgeHost?: Window["__codexEnhancerHost"];
    }
}

const requestTimeoutMs = 60000;
const pending = pendingRequests<number, unknown>();
const binding = window.__officialBridgeSend;
let sequence = 0;

const scope = window as unknown as {
    process?: { env: Record<string, string | undefined>; platform: string; versions: object };
};
scope.process ??= {
    env: { NODE_ENV: "production" },
    platform: "darwin",
    versions: {},
};
function request(
    method: BridgeRequest["method"],
    channel: string,
    args: unknown[],
): Promise<unknown> {
    if (!binding || window.__officialBridgeStop !== stop)
        return Promise.reject(new Error("看板桥接尚未连接"));
    const id = ++sequence;
    return pending.request(id, undefined, requestTimeoutMs, `看板请求超时：${channel}`, () =>
        binding(JSON.stringify({ id, method, channel, args } satisfies BridgeRequest)),
    );
}

type ShimRenderer = Pick<import("electron").IpcRenderer, "send" | "sendSync" | "invoke"> &
    Record<"on" | "removeListener", () => undefined>;

function ipcRenderer(): ShimRenderer {
    return {
        send(channel: string, ...args: unknown[]): void {
            void request("send", channel, args).catch(() => undefined);
        },
        sendSync: (channel) =>
            channel === "codex_desktop:get-initial-sidebar-bootstrap"
                ? window.__officialBootstrap
                : undefined,
        invoke(channel: string, ...args: unknown[]): Promise<unknown> {
            return request("invoke", channel, args);
        },
        on: () => undefined,
        removeListener: () => undefined,
    };
}

function stop(): void {
    if (window.__officialBridgeStop !== stop) return;
    window.removeEventListener("pagehide", stop);
    const host = window.__officialBridgeHost;
    delete window.__officialBridgeHost;
    try {
        if (host && host === window.__codexEnhancerHost) host.stop();
    } finally {
        pending.cancel("官方窗口已关闭");
        if (window.__officialBridgeStop === stop) {
            delete window.__officialBridgeStop;
            window.__officialBridgeInstalled = false;
            delete window.__officialBridgeReply;
            delete window.__officialRequire;
        }
    }
}

function install(): void {
    window.__officialBridgeStop?.();
    window.__officialBridgeStop = stop;
    window.__officialBridgeInstalled = true;
    window.__officialBridgeReply = (id, ok, value) => {
        const job = pending.take(id);
        if (!job) return;
        if (ok) job.resolve(value);
        else job.reject(new Error(typeof value === "string" ? value : "看板请求失败"));
    };
    window.__officialRequire = (name) => {
        if (name === "electron") return { ipcRenderer: ipcRenderer() };
        throw new Error(`官方窗口不支持模块 ${name}`);
    };
    window.addEventListener("pagehide", stop, { once: true });
}

install();
