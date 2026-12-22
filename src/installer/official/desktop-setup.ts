import type { DesktopPrompt } from "./desktop-dialog.js";

export type DesktopAction = "start" | "status" | "disable";
export interface DesktopPorts {
    version: string;
    targets: readonly string[];
    exclusive(task: () => Promise<void>): Promise<void>;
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
        `已核验官方客户端 ${host}  ·  增强版 ${enhancer}（试用）`,
        "在官方窗口中整理会话、查看进度、添加备注。请先用原版登录并完全退出，再启用看板。",
        "看板会通过本机调试端口读取和管理会话。端口不单独验证身份，其他本机程序也可能访问。仅在可信的个人设备上启用。",
        "官方升级后，看板可能暂停使用。若依赖看板，建议先确认新版已适配。",
        `${revokeHint[platform]}完全退出官方客户端才会关闭端口。`,
    ].join("\n\n");
}

export async function runDesktop(
    action: DesktopAction,
    ports: DesktopPorts,
    platform: keyof typeof revokeHint,
) {
    if (action === "disable") return ports.exclusive(() => disable(ports));
    const host = await ports.detect();
    await ports.exclusive(async () => {
        const trusted = ports.trusted();
        const text = consentText(host.version, ports.version, platform);
        if (action === "status") {
            ports.dialog({
                title: trusted ? "本机已授权" : "本机尚未授权",
                text: `${text}\n\n${supportedVersions(ports.targets)}`,
            });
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
    });
}

export function supportedVersions(targets: readonly string[]) {
    return `已登记的官方版本\n${targets.join("、")}\n启动时还会核对安装来源和文件完整性。`;
}

async function disable(ports: DesktopPorts) {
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
}
