import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const desktopText = messages({
    retirement: {
        "en-US":
            "Save your work and fully quit the official app to close the debugging port. You can then reopen the app from the official icon.",
        "zh-CN": "请保存工作并完全退出官方客户端，以关闭调试端口。之后可从官方图标使用原版。",
    },
    linux: {
        "en-US":
            "To revoke access, right-click the Enhancer icon and choose “Disable Enhancer”. The port stays open until you fully quit the official app.",
        "zh-CN":
            "如需撤销，请在增强版图标的右键菜单选择“停用增强”。完全退出官方客户端才会关闭端口。",
    },
    darwin: {
        "en-US":
            "To revoke access, hold Option while opening Codex Enhancer. The port stays open until you fully quit the official app.",
        "zh-CN": "如需撤销，请按住 Option 打开增强版。完全退出官方客户端才会关闭端口。",
    },
    win32: {
        "en-US":
            "To revoke access, use the shortcut to disable Codex Enhancer in the Start menu. The port stays open until you fully quit the official app.",
        "zh-CN":
            "如需撤销，请在开始菜单选择停用 Codex 增强版的快捷方式。完全退出官方客户端才会关闭端口。",
    },
    verified: {
        "en-US": "Verified official app {host}  ·  Codex Enhancer {enhancer} (trial)",
        "zh-CN": "已核验官方客户端 {host}  ·  增强版 {enhancer}（试用）",
    },
    intro: {
        "en-US":
            "Organize sessions, track progress and take notes in the official app. Before enabling the board, sign in to the official app and quit it completely.",
        "zh-CN": "在官方窗口中整理会话、查看进度、添加备注。请先用原版登录并完全退出，再启用看板。",
    },
    risk: {
        "en-US":
            "The board reads and manages sessions through a local debugging port. Other programs on this computer can access it without authentication. Enable it only on a personal device you trust.",
        "zh-CN":
            "看板会通过本机调试端口读取和管理会话。端口不单独验证身份，其他本机程序也可能访问。仅在可信的个人设备上启用。",
    },
    upgrades: {
        "en-US":
            "Official updates may temporarily disable the board. If you rely on it, check compatibility before updating.",
        "zh-CN": "官方升级后，看板可能暂停使用。若依赖看板，建议先确认新版已适配。",
    },
    allowed: { "en-US": "Access granted on this device", "zh-CN": "本机已授权" },
    pending: { "en-US": "No access granted on this device", "zh-CN": "本机尚未授权" },
    enable: {
        "en-US": "Enable the session board on this device?",
        "zh-CN": "在这台电脑上启用会话看板？",
    },
    confirm: { "en-US": "Agree and enable", "zh-CN": "同意并启用" },
    changed: {
        "en-US": "The official app has changed. Reopen Codex Enhancer to check the version.",
        "zh-CN": "官方客户端已变更，请重新打开增强版核对版本。",
    },
    supported: {
        "en-US":
            "Supported versions of the official app\n{versions}\nThe installer source and file integrity are also checked at launch.",
        "zh-CN": "已登记的官方版本\n{versions}\n启动时还会核对安装来源和文件完整性。",
    },
    disable: {
        "en-US": "Disable Enhancer and revoke access on this device?",
        "zh-CN": "停用增强并撤销本机授权？",
    },
    disableAction: { "en-US": "Disable Enhancer", "zh-CN": "停用增强" },
    revoked: { "en-US": "Access revoked on this device", "zh-CN": "已撤销本机授权" },
    cancel: { "en-US": "Cancel", "zh-CN": "取消" },
    ok: { "en-US": "OK", "zh-CN": "好" },
    yes: { "en-US": "Select Yes to proceed with “{action}”.", "zh-CN": "选择“是”即表示{action}。" },
});

export const desktopIssue = commandIssues(desktopText);
