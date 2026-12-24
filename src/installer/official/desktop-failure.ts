import { errorText } from "../../error-text.js";
import type { DesktopPrompt } from "./desktop-dialog.js";
import { supportedVersions } from "./desktop-setup.js";
import { rejectedVersion } from "./proof.js";

const unavailable = Symbol("board unavailable");
export function boardUnavailable(detail: string) {
    return new Error(detail, { cause: unavailable });
}

export function desktopFailure(
    error: unknown,
    action: string,
    version: string,
    targets: readonly string[],
): DesktopPrompt {
    const reason = errorText(error);
    if (action === "disable") return { title: "请确认增强已停用", text: reason };
    if (error instanceof Error && error.cause === unavailable)
        return {
            title: "会话看板尚未连接",
            text: [
                "请保存工作并完全退出官方客户端，关闭本机调试端口。",
                "若还没登录，请先用原版登录，确认能看到会话侧栏。完全退出后，再打开「Codex 增强版」。",
                reason,
            ].join("\n\n"),
        };
    const source = error instanceof Error ? (error as NodeJS.ErrnoException) : undefined;
    if (source?.code === "ENOENT" && /^\/usr\/lib\/chatgpt(?:\/|$)/.test(source.path ?? ""))
        return {
            title: "需要先安装官方客户端",
            text: "请从官方渠道安装 chatgpt RPM，用原版登录并完全退出，再打开「Codex 增强版」。",
        };
    const candidate = rejectedVersion(error);
    const unknown = candidate && !targets.includes(candidate);
    return {
        title: unknown ? "该官方版本暂未适配" : "未启动 Codex 增强版",
        text: [
            unknown ? `检测到官方客户端 ${candidate}，没有加载增强功能。` : reason,
            `增强版 ${version} · ${supportedVersions(targets)}`,
            unknown
                ? "可继续使用原版。请等增强版适配后再试，无需关闭官方更新。"
                : "如需使用原版，请先保存工作并完全退出官方客户端，再从官方图标打开。",
        ].join("\n\n"),
    };
}
