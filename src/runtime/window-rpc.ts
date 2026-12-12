/// <reference lib="dom" />

import type { WindowRequest } from "../extensions/desktop/connection.js";

declare global {
    interface Window {
        __codexEnhancerClients?: WeakMap<object, string>;
    }
}

type NativeHost = { hostId: string; status: string; client: object };
type NativeScope = { get(atom: unknown, key?: string): unknown };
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
    (key: "PhR6"): { D: unknown };
    (key: "l00C"): { VN: unknown };
};

export async function windowRpc(request?: WindowRequest) {
    const scripts = [
        ...document.querySelectorAll<HTMLScriptElement>("script[type=module][src]"),
    ].filter((script) => {
        const url = new URL(script.src);
        return url.origin === location.origin && url.pathname.startsWith("/assets/348410.");
    });
    const entry = scripts[0];
    if (!entry || scripts.length !== 1 || window !== window.top || location.origin !== "app://-")
        throw new Error("无法确认 Codex 原生窗口");
    const modules: NativeModules = (await import(entry.src)).__webpack_require__;
    const binding = modules("iDH4").lv();
    if (!binding || binding.abortController.signal.aborted) throw new Error("Codex 窗口尚未连接");
    const { scope } = binding;
    const hosts = scope.get(modules("PhR6").D);
    if (!Array.isArray(hosts)) throw new Error("原生主机目录不可用");
    const state = (id: string) => scope.get(modules("l00C").VN, id) as NativeHost;
    const ready = hosts.filter((id) => {
        if (typeof id !== "string") return false;
        const host = state(id);
        return host.hostId === id && host.status === "ready" && !!host.client;
    });
    window.__codexEnhancerClients ??= new WeakMap<object, string>();
    const clients = window.__codexEnhancerClients;
    if (!request)
        return ready.map((hostId: string) => {
            const native = state(hostId).client;
            const client = clients.get(native) ?? crypto.randomUUID();
            clients.set(native, client);
            return { hostId, client };
        });
    const { hostId, method, params, timeoutMs } = request;
    const host = state(hostId);
    if (!ready.includes(hostId) || host.hostId !== hostId || !host.client)
        throw new Error("原生主机未连接");
    if (request.client !== undefined && clients.get(host.client) !== request.client)
        throw new Error("原生连接已更换");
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
}
