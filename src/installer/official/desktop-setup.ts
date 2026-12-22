import type { DesktopPrompt } from "./desktop-dialog.js";

export type DesktopAction = "start" | "status" | "disable";
export interface DesktopPorts {
    version: string;
    detect(): Promise<{ build: string; version: string }>;
    trusted(): boolean;
    consent(allow: boolean): void;
    start(): Promise<unknown>;
    stop(): Promise<unknown>;
    dialog(prompt: DesktopPrompt): boolean;
}

const retirement = "请保存工作并完全退出官方客户端，以关闭调试端口。之后可从官方图标使用原版。";
const revokeHint = {
    linux: "如需撤销，请在增强版图标的右键菜单选择“停用增强”。",
    darwin: "如需撤销，请按住 Option 打开增强版。",
    win32: "如需撤销，请在开始菜单选择“停用 Codex 增强版”。",
};

export function consentText(host: string, enhancer: string, platform: keyof typeof revokeHint) {
    return [
        `官方客户端 ${host}  ·  增强版 ${enhancer}（试用）`,
        "打开后可在官方窗口中整理会话、查看进度、添加备注。原版图标、登录和官方文件保持不变。",
        "启用后将通过本机调试连接读取会话并按你的操作管理会话。其他本机程序也可能访问此端口。仅在可信的个人设备上同意。",
        `${revokeHint[platform]}完全退出官方客户端才会关闭端口。`,
    ].join("\n\n");
}

export async function runDesktop(
    action: DesktopAction,
    ports: DesktopPorts,
    platform: keyof typeof revokeHint,
) {
    if (action === "disable") {
        if (
            !ports.dialog({
                title: "停用增强并撤销本机授权？",
                text: retirement,
                confirm: "停用增强",
            })
        )
            return;
        ports.consent(false);
        await ports.stop();
        ports.dialog({ title: "已撤销本机授权", text: retirement });
        return;
    }
    const host = await ports.detect();
    const trusted = ports.trusted();
    const text = consentText(host.version, ports.version, platform);
    if (action === "status") {
        ports.dialog({ title: trusted ? "本机已授权" : "本机尚未授权", text });
        return;
    }
    if (!trusted) {
        if (!ports.dialog({ title: "在这台电脑上启用会话看板？", text, confirm: "同意并启用" }))
            return;
        if ((await ports.detect()).build !== host.build)
            throw new Error("官方客户端已变更，请重新打开增强版核对版本。");
        ports.consent(true);
    }
    await ports.start();
}
