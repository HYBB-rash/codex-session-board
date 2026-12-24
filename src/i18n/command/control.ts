import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const controlText = messages({
    unsafe: {
        "en-US": "The launcher control directory, permissions or file type are invalid.",
        "zh-CN": "增强启动器控制目录、权限或文件类型异常。",
    },
    busy: {
        "en-US": "Another Enhancer launcher is handling this operation. Try again shortly.",
        "zh-CN": "其他增强入口正在处理本次操作，请稍后重试。",
    },
    warning: {
        "en-US":
            "Use only on a personal device you trust. Other programs on this computer can access the debugging port. It stays open until you fully quit the official app.",
        "zh-CN": "仅限可信个人设备。本机其他进程也可能访问调试端口，完全退出官方应用才会关闭端口。",
    },
    proxy: {
        "en-US": "A direct local connection cannot be guaranteed. Use the official launcher.",
        "zh-CN": "无法保证本机连接直连，请从官方入口启动。",
    },
    consent: {
        "en-US":
            "Other local programs can access the debugging port without authentication. On shared or untrusted computers, use the official launcher. Run official trust-local only on a personal device you trust and after reviewing the risk.",
        "zh-CN":
            "本机调试端口无客户端认证，其他本机进程也可能访问。共用或不可信设备请使用官方入口。仅在确认可信个人环境并了解风险后运行 official trust-local。",
    },
    legacy: {
        "en-US":
            "A previous installation or writer was found. Back up the original directory and review it with the separate recovery tool. Enhancer did not start.",
        "zh-CN": "存在旧安装或旧写入端，请先保全原目录并使用独立恢复工具核对。增强未启动。",
    },
    privateData: {
        "en-US":
            "Could not find the local user’s private data directory. Use the official launcher.",
        "zh-CN": "找不到本机用户专用的数据目录，请使用官方入口。",
    },
    path: {
        "en-US": "Could not verify the path of an official file: {file}",
        "zh-CN": "官方文件路径无法核实：{file}",
    },
    updating: {
        "en-US": "The official app is updating. Try launching it again shortly.",
        "zh-CN": "官方文件正在更新，请稍后重新启动。",
    },
    profile: {
        "en-US":
            "The default profile folder is redirected or may be writable by other users. Open the app from the official icon.",
        "zh-CN": "默认资料目录存在重定向或其他用户可能写入，请从官方图标启动。",
    },
    directory: {
        "en-US": "Could not verify the default profile folder.",
        "zh-CN": "无法核实默认资料目录。",
    },
    debugging: {
        "en-US":
            "Use only on a personal device you trust. Other local programs can connect to the debugging port. Disabling enhancements may leave the port open. Fully quit Codex to close it.",
        "zh-CN":
            "仅限可信个人设备。本机其他进程也可能连接调试端口，退出增强功能后端口可能保持开放，请完全退出 Codex 以关闭端口。",
    },
});

export const controlIssue = commandIssues(controlText);
