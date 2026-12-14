/// <reference lib="dom" />

import type { ArchiveOperation } from "../extensions/desktop/archive-operation.js";
import type { WindowRequest } from "../extensions/desktop/connection.js";
import type { WindowStopRead } from "./board/window-stop.js";
import type { windowArchive } from "./window-archive.js";
import type { bindWindowStop } from "./window-stop-marker.js";

declare global {
    interface Window {
        __codexEnhancerClients?: WeakMap<object, string>;
        __codexEnhancerStopOwner?: string;
        __codexEnhancerLocalStop?: {
            owner: string;
            source: AbortSignal;
            read(request: WindowStopRead): string | undefined;
            release(): void;
        };
    }
}

type NativeHost = { hostId: string; status: string; client: object };
type NativeScope = {
    get(atom: unknown, key?: string | { hostId: string; threadId: string }): unknown;
};
type NativeModules = {
    (key: "iDH4"): { lv(): { scope: NativeScope; abortController: AbortController } | null };
    (
        key: "Dgwo",
    ): {
        V(
            scope: NativeScope,
            host: string,
        ): {
            sendRequest(
                method: string,
                params: object,
                options: { timeoutMs: number },
            ): Promise<unknown>;
        };
    };
    (key: "Biv6"): { qX: unknown; ok: unknown };
    (key: "bFv1"): { P: unknown };
    (key: "PhR6"): { D: unknown };
    (key: "l00C"): { VN: unknown };
};

export type WindowRead =
    | WindowRequest
    | WindowStopRead
    | "release-user-stop"
    | (ArchiveOperation & { kind: "archive"; client: string });
export async function windowRpc(
    request?: WindowRead,
    stopOwner?: string,
    bind?: typeof bindWindowStop,
    archive?: typeof windowArchive,
) {
    function release() {
        if (window.__codexEnhancerStopOwner === stopOwner) delete window.__codexEnhancerStopOwner;
        const old = window.__codexEnhancerLocalStop;
        if (old?.owner === stopOwner) old?.release();
    }
    if (request === "release-user-stop") return release();
    if (!request && stopOwner) window.__codexEnhancerStopOwner = stopOwner;
    async function load(): Promise<NativeModules> {
        const scripts = [
            ...document.querySelectorAll<HTMLScriptElement>("script[type=module][src]"),
        ].filter((script) => {
            const url = new URL(script.src);
            return url.origin === location.origin && url.pathname.startsWith("/assets/348410.");
        });
        const entry = scripts[0];
        if (
            !entry ||
            scripts.length !== 1 ||
            window !== window.top ||
            location.origin !== "app://-"
        )
            throw new Error("无法确认 Codex 原生窗口");
        return (await import(entry.src)).__webpack_require__;
    }
    const modules = await load();
    const binding = modules("iDH4").lv();
    if (!binding || binding.abortController.signal.aborted) throw new Error("Codex 窗口尚未连接");
    const { scope } = binding;
    const state = (id: string) => scope.get(modules("l00C").VN, id) as NativeHost;
    function readyHosts() {
        const hosts = scope.get(modules("PhR6").D);
        if (!Array.isArray(hosts)) throw new Error("原生主机目录不可用");
        return hosts.filter((id): id is string => {
            if (typeof id !== "string") return false;
            const host = state(id);
            return host.hostId === id && host.status === "ready" && !!host.client;
        });
    }
    const ready = readyHosts();
    window.__codexEnhancerClients ??= new WeakMap<object, string>();
    const clients = window.__codexEnhancerClients;
    if (!request) {
        if (stopOwner && stopOwner === window.__codexEnhancerStopOwner)
            bind?.(stopOwner, binding.abortController.signal, localStop);
        return ready.map((hostId: string) => {
            const native = state(hostId).client;
            const client = clients.get(native) ?? crypto.randomUUID();
            clients.set(native, client);
            return { hostId, client };
        });
    }
    function connectedHost(id: string, client: string | undefined) {
        const host = state(id);
        if (!ready.includes(id) || host.hostId !== id || !host.client)
            throw new Error("原生主机未连接");
        if (client !== undefined && clients.get(host.client) !== client)
            throw new Error("原生连接已更换");
        return host;
    }
    const { hostId } = request;
    const host = connectedHost(hostId, request.client);
    if ("kind" in request)
        return request.kind === "archive" ? dispatchArchive(request) : observeStop(request);
    function dispatchArchive(request: Extract<WindowRead, { kind: "archive" }>) {
        if (!archive || !request.client || !binding) throw new Error("客户端未提供原生归档能力");
        return archive(
            modules as NativeModules & Parameters<typeof archive>[0],
            scope,
            request,
            () =>
                state(hostId).client === host.client &&
                state(hostId).status === "ready" &&
                modules("iDH4").lv()?.scope === scope,
            binding.abortController.signal,
        );
    }
    function observeStop(probe: WindowStopRead) {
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
    const result = await modules("Dgwo")
        .V(scope, hostId)
        .sendRequest(method, params, { timeoutMs });
    if (
        binding.abortController.signal.aborted ||
        state(hostId).client !== host.client ||
        state(hostId).status !== "ready"
    )
        throw new Error("原生连接已更换");
    return result;

    function localStop(threadId: string) {
        const { qX, ok } = modules("Biv6");
        const owner = modules("bFv1").P;
        const host = state("local");
        if (!qX || !ok || !owner || scope.get(qX, threadId) !== "local") return;
        if (host.hostId !== "local" || host.status !== "ready" || !host.client) return;
        if (
            readyHosts().some(
                (hostId) => hostId !== "local" && scope.get(ok, { hostId, threadId }) != null,
            )
        )
            return;
        const row = scope.get(ok, { hostId: "local", threadId }) as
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
