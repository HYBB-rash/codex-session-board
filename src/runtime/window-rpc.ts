/// <reference lib="dom" />

import type { ArchiveOperation } from "../extensions/desktop/archive-operation.js";
import type { WindowRequest } from "../extensions/desktop/connection.js";
import type { FedoraWindowApi } from "../extensions/desktop/fedora-modules.js";
import { fedoraEntries, fedoraWindowBindings } from "../extensions/desktop/renderer.js";
import type { WindowDiagnostic } from "../i18n/wire/nativeWindow.js";
import type { WindowStopRead } from "./board/window-stop.js";
import type { UndoReceipts, windowArchive } from "./window-archive.js";
import {
    bindIndicatorChanges,
    type WindowModules,
    withNativeIndicators,
} from "./window-indicators.js";
import type { bindWindowStop } from "./window-stop-marker.js";

declare global {
    interface Window {
        __codexEnhancerClients?: WeakMap<object, string>;
        __codexEnhancerStopOwner?: string;
        __codexEnhancerArchiveUndos?: UndoReceipts;
        __codexEnhancerLocalStop?: {
            owner: string;
            source: AbortSignal;
            read(request: WindowStopRead): string | undefined;
            release(): void;
        };
    }
}

type NativeClient = {
    sendRequest(method: string, params: object, options: { timeoutMs: number }): Promise<unknown>;
};
type NativeHost = {
    status: string;
    hostId?: string;
    client: { hostId?: string };
};
type NativeScope = {
    get(atom: unknown, key?: string | object): unknown;
};
type NativeBinding = { scope: NativeScope; abortController: AbortController };
type NativeModules = {
    c?: WindowModules;
    (key: "iDH4"): { lv(): NativeBinding | null; l(): NativeBinding | null };
    (key: "Dgwo"): { V(scope: NativeScope, host: string): NativeClient };
    (key: "Biv6"): { qX: unknown; ok: unknown; s: unknown; hO: unknown };
    (key: "bFv1"): { P: unknown };
    (key: "PhR6"): { D: unknown };
    (key: "l00C"): { VN: unknown; M: unknown; V: unknown };
};

export type WindowRead =
    | WindowRequest
    | WindowStopRead
    | "release-user-stop"
    | (ArchiveOperation & { kind: "archive"; client: string });
export function windowRpcArguments(
    request?: WindowRead,
    owner?: string,
    bind?: typeof bindWindowStop,
    archive?: typeof windowArchive,
): Parameters<typeof windowRpc> {
    const decorate =
        typeof request === "object" &&
        "method" in request &&
        ["thread/list", "thread/read"].includes(request.method);
    return [
        request,
        owner,
        bind,
        archive,
        fedoraEntries,
        decorate ? withNativeIndicators : undefined,
        !request && owner ? bindIndicatorChanges : undefined,
        fedoraWindowBindings,
    ];
}

export function windowRpcSource(...input: Parameters<typeof windowRpcArguments>) {
    const args = windowRpcArguments(...input).map((value) =>
        typeof value === "function" ? value.toString() : (JSON.stringify(value) ?? "undefined"),
    );
    return `(${windowRpc.toString()})(${args.join(",")})`;
}

export async function windowRpc(
    request?: WindowRead,
    stopOwner?: string,
    bind?: typeof bindWindowStop,
    archive?: typeof windowArchive,
    reviewed: readonly string[] = [],
    decorate?: typeof withNativeIndicators,
    bindIndicators?: typeof bindIndicatorChanges,
    profiles: Readonly<Record<string, FedoraWindowApi>> = {},
) {
    function release() {
        if (window.__codexEnhancerStopOwner === stopOwner) delete window.__codexEnhancerStopOwner;
        const old = window.__codexEnhancerLocalStop;
        if (old?.owner === stopOwner) old?.release();
        const hints = window.__codexEnhancerSideErrors;
        if (hints?.owner === stopOwner) hints?.release();
    }
    if (request === "release-user-stop") return release();
    if (!request && stopOwner) window.__codexEnhancerStopOwner = stopOwner;
    const official = window.__officialPlatform;
    function rendererEntry() {
        const scripts = [
            ...document.querySelectorAll<HTMLScriptElement>("script[type=module][src]"),
        ].filter((script) => {
            const url = new URL(script.src);
            return (
                url.origin === location.origin &&
                (url.pathname.startsWith("/assets/348410.") || reviewed.includes(url.pathname))
            );
        });
        const entry = scripts[0];
        if (
            !entry ||
            scripts.length !== 1 ||
            window !== window.top ||
            location.origin !== "app://-"
        )
            throw new Error("无法确认 Codex 原生窗口" satisfies WindowDiagnostic);
        const { pathname: path, search, hash } = new URL(entry.src);
        if (search || hash) throw new Error("无法确认 Codex 原生窗口" satisfies WindowDiagnostic);
        const platform = new Map([
            ["/assets/348410.05d7693a3f.js", "win32"],
            ["/assets/348410.db75a7f5a0.js", "linux"],
            ...reviewed.map((asset) => [asset, "linux"] as const),
        ]).get(path);
        if (
            !platform &&
            official === "linux" &&
            ![
                "/assets/348410.f9b642d3b6.js",
                "/assets/348410.4632351aa0.js",
                "/assets/348410.676ed1a9f4.js",
            ].includes(path)
        )
            throw new Error("无法确认 Linux 渲染入口" satisfies WindowDiagnostic);
        if (platform && official !== platform)
            throw new Error("无法确认官方窗口平台" satisfies WindowDiagnostic);
        const api = platform === "linux" && reviewed.includes(path) ? profiles[path] : undefined;
        return { entry, platform, api };
    }
    async function load() {
        const { entry, platform, api } = rendererEntry();
        const updated = platform !== undefined;
        const loader: NativeModules = (await import(entry.src)).__webpack_require__;
        const cache = loader.c;
        const ids: Readonly<Record<string, string>> = api?.ids ?? {};
        function cached(key: string) {
            const id = ids[key] ?? key;
            const loaded = cache && Object.hasOwn(cache, id) ? cache[id] : undefined;
            if (loaded?.id !== id || !loaded.exports)
                throw new Error("原生窗口模块尚未就绪" satisfies WindowDiagnostic);
            return loaded.exports;
        }
        const modules = api ? (cached as NativeModules) : loader;
        const currentBinding = () => (updated ? modules("iDH4").l() : modules("iDH4").lv());
        const binding = currentBinding();
        if (!binding || binding.abortController.signal.aborted)
            throw new Error("Codex 窗口尚未连接" satisfies WindowDiagnostic);
        const hostAtom = updated ? modules("l00C").M : modules("l00C").VN;
        if (!hostAtom) throw new Error("原生主机连接不可用" satisfies WindowDiagnostic);
        const connection = platform === "linux" ? modules("l00C").V : undefined;
        if (platform === "linux" && !connection)
            throw new Error("原生主机状态不可用" satisfies WindowDiagnostic);
        return { modules, cache, platform, binding, hostAtom, currentBinding, connection, api };
    }
    const { modules, cache, platform, binding, hostAtom, currentBinding, connection, api } =
        await load();
    const updated = platform !== undefined;
    const { scope } = binding;
    const state = (id: string) => scope.get(hostAtom, id) as NativeHost;
    function readyHost(id: string, host: NativeHost) {
        if (host?.status !== "ready" || !host.client) return false;
        if (!updated) return host.hostId === id;
        if (host.hostId !== undefined || host.client.hostId !== id) return false;
        if (platform === "win32") return id === "local";
        const view = scope.get(connection, id) as NativeHost;
        return view?.status === "ready" && view.hostId === id && view.client === host.client;
    }
    function readyHosts() {
        const hosts = scope.get(modules("PhR6").D);
        if (!Array.isArray(hosts)) throw new Error("原生主机目录不可用" satisfies WindowDiagnostic);
        return hosts.filter((id): id is string => {
            if (typeof id !== "string") return false;
            if (platform === "win32" && id !== "local") return false;
            if (
                platform === "linux" &&
                id !== "local" &&
                !/^remote-(ssh|wsl|control)[-:].+/.test(id)
            )
                return false;
            return readyHost(id, state(id));
        });
    }
    const ready = readyHosts();
    window.__codexEnhancerClients ??= new WeakMap<object, string>();
    const clients = window.__codexEnhancerClients;
    function observeCurrentWindow() {
        if (platform !== "win32" && stopOwner && stopOwner === window.__codexEnhancerStopOwner) {
            bind?.(stopOwner, binding.abortController.signal, localStop);
            if (api)
                bindIndicators?.(
                    stopOwner,
                    binding.abortController.signal,
                    scope,
                    cache,
                    api.ids.Ioto,
                );
        }
    }
    if (!request) {
        observeCurrentWindow();
        return ready.map((hostId: string) => {
            const native = connectedHost(hostId, undefined).client;
            const client = clients.get(native) ?? crypto.randomUUID();
            clients.set(native, client);
            return { hostId, client };
        });
    }
    function connectedHost(id: string, client: string | undefined) {
        if (!ready.includes(id)) throw new Error("原生主机未连接" satisfies WindowDiagnostic);
        const host = state(id);
        if (!readyHost(id, host)) throw new Error("原生主机未连接" satisfies WindowDiagnostic);
        if (client !== undefined && clients.get(host.client) !== client)
            throw new Error("原生连接已更换" satisfies WindowDiagnostic);
        return host;
    }
    const { hostId } = request;
    if (!request.client) throw new Error("原生连接尚未核对" satisfies WindowDiagnostic);
    const host = connectedHost(hostId, request.client);
    if ("kind" in request)
        return request.kind === "archive" ? dispatchArchive(request) : observeStop(request);
    function scheduleMode() {
        if (official !== "linux") return "legacy";
        return api?.countedSchedules ? "counted" : "scoped";
    }
    function dispatchArchive(request: Extract<WindowRead, { kind: "archive" }>) {
        if (platform === "win32" || !archive || /^remote-control[-:]/.test(hostId))
            return {
                status: "rejected",
                message: "请在官方会话菜单中归档" satisfies WindowDiagnostic,
            };
        if (!request.client || !binding)
            throw new Error("客户端未提供原生归档能力" satisfies WindowDiagnostic);
        window.__codexEnhancerArchiveUndos ??= new Map();
        return archive(
            modules as NativeModules & Parameters<typeof archive>[0],
            scope,
            request,
            stillBound,
            binding.abortController.signal,
            platform === "linux",
            window.__codexEnhancerArchiveUndos,
            scheduleMode(),
        );
    }
    function observeStop(probe: WindowStopRead) {
        if (platform === "win32") return;
        const observation = window.__codexEnhancerLocalStop;
        if (
            !observation ||
            observation.owner !== stopOwner ||
            observation.source !== binding?.abortController.signal
        )
            return;
        if (probe.hostId !== "local" || window.__codexEnhancerStopOwner !== stopOwner) return;
        return observation.read(probe);
    }
    const { method, params, timeoutMs } = request;
    function stillBound() {
        const active = currentBinding();
        if (
            binding.abortController.signal.aborted ||
            active?.scope !== scope ||
            (updated && active !== binding)
        )
            return false;
        const current = state(hostId);
        return readyHost(hostId, current) && current.client === host.client;
    }
    function assertBound() {
        if (!stillBound()) throw new Error("原生连接已更换" satisfies WindowDiagnostic);
    }
    const route = modules("Dgwo").V(scope, hostId);
    assertBound();
    const result = await route.sendRequest(method, params, { timeoutMs });
    assertBound();
    if (!api || !decorate) return result;
    const projected = decorate(
        cache,
        scope,
        ready,
        hostId,
        method,
        result,
        currentSideWatch(),
        api.ids,
    );
    assertBound();
    return projected;

    function currentSideWatch() {
        const hints = window.__codexEnhancerSideErrors;
        return hints?.owner === stopOwner && hints?.source === binding.abortController.signal
            ? hints.watch
            : undefined;
    }

    function stopAtoms() {
        const threads = modules("Biv6");
        const owner = modules("bFv1").P;
        return updated
            ? { owner, ownerHost: threads.s, latest: threads.hO }
            : { owner, ownerHost: threads.qX, latest: threads.ok };
    }

    function localStop(threadId: string) {
        if (binding.abortController.signal.aborted || currentBinding() !== binding) return;
        const { owner, ownerHost, latest } = stopAtoms();
        const host = state("local");
        if (!ownerHost || !latest || !owner || scope.get(ownerHost, threadId) !== "local") return;
        if (!readyHost("local", host)) return;
        if (
            readyHosts().some(
                (hostId) => hostId !== "local" && scope.get(latest, { hostId, threadId }) != null,
            )
        )
            return;
        const row = scope.get(latest, { hostId: "local", threadId }) as
            | { latestTurnId?: string; latestTurnStatus?: string }
            | undefined;
        const stops = scope.get(owner, threadId);
        const client = clients.get(host.client);
        if (!row?.latestTurnId || !(stops instanceof Set) || !client) return;
        return {
            client,
            turn: row.latestTurnId,
            status: row.latestTurnStatus,
            stopped: stops.has(row.latestTurnId),
        };
    }
}
