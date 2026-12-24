import { errorText } from "../error-text.js";
import { type LiveText, messages } from "./core.js";

const diagnostics = messages({
    discovery: {
        "en-US": "This version can discover remote sessions over SSH or Remote Control.",
        "zh-CN": "本版本支持通过 SSH 或 Remote Control 发现远程会话。",
    },
    disconnected: {
        "en-US": "The local board service is disconnected.",
        "zh-CN": "本地看板服务未连接",
    },
    expired: { "en-US": "Local board access has expired.", "zh-CN": "本地看板访问权限已失效" },
    open: {
        "en-US": "Open a Codex window with Enhancer installed.",
        "zh-CN": "请打开装有 Enhancer 的 Codex 窗口",
    },
    reconnected: {
        "en-US": "The Codex board reconnected. Try again.",
        "zh-CN": "Codex 看板已重新连接，请重试",
    },
});

const wire = {
    discovery: "本版本支持通过 SSH 或 Remote Control 发现远程会话。",
    disconnected: "本地看板服务未连接",
    expired: "本地看板访问权限已失效",
    open: "请打开装有 Enhancer 的 Codex 窗口",
    reconnected: "Codex 看板已重新连接，请重试",
} satisfies Record<keyof typeof diagnostics.catalog, string>;

export function wireDiagnostic(id: keyof typeof wire) {
    return wire[id];
}

const known = new Map<string, keyof typeof wire>();
for (const key of Object.keys(wire) as (keyof typeof wire)[]) known.set(wire[key], key);

export function displayDiagnostic(source: string) {
    const key = known.get(source);
    return key ? diagnostics(key) : source;
}

const localized = Symbol("localized error");
export function localizedError(render: () => string): Error {
    const error = Object.assign(new Error(), { [localized]: render });
    return Object.defineProperty(error, "message", { get: render, configurable: true });
}

export function diagnosticText(error: unknown): LiveText {
    if (error instanceof Error && localized in error && typeof error[localized] === "function")
        return () => error.message;
    const raw = errorText(error);
    return () => displayDiagnostic(raw);
}
