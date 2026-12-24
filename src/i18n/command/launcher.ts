import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const launcherText = messages({
    shortcutMismatch: {
        "en-US": "The shortcut target or its arguments don’t match this launcher.",
        "zh-CN": "快捷方式的目标或参数与此启动器不符。",
    },
    shortcutConflict: {
        "en-US": "The shortcut or receipt does not match this installation. The original was kept.",
        "zh-CN": "快捷方式或回执与本次安装不符，已保留原件。",
    },
    bothKept: {
        "en-US": "Found conflicting shortcuts. Both were kept. Check {path} and {retired}.",
        "zh-CN": "快捷方式冲突，保留两端，请核对 {path} 与 {retired}",
    },
    shortcutUpdate: {
        "en-US": "Review the shortcut, then run official update-launcher to update it.",
        "zh-CN": "请核对后使用 official update-launcher 更新入口。",
    },
    shortcutMissing: {
        "en-US": "No registered shortcut was found for this installation.",
        "zh-CN": "找不到该安装的已登记快捷方式。",
    },
    shortcutPlatform: {
        "en-US": "This action requires a Windows shortcut.",
        "zh-CN": "此操作仅适用于 Windows 快捷方式。",
    },
    shortcutDirectory: {
        "en-US": "Choose a local desktop folder.",
        "zh-CN": "请使用本地桌面目录。",
    },
    shortcutDescription: {
        "en-US": "Launch Codex with the Enhancer session board",
        "zh-CN": "打开 Codex 并启用增强版会话看板",
    },
    macOnly: {
        "en-US": "This launcher requires Apple silicon.",
        "zh-CN": "此入口仅用于 Apple Silicon",
    },
    destination: {
        "en-US": "Invalid launcher destination. The original files were kept.",
        "zh-CN": "启动器目标位置异常，已保留原文件。",
    },
    otherApp: {
        "en-US":
            "Another application or a custom launcher already exists here. The original was kept.",
        "zh-CN": "目标已有其他应用或自定义启动器，已保留原文件。",
    },
    board: { "en-US": "Codex Board", "zh-CN": "Codex 看板" },
    title: { "en-US": "Couldn’t start Codex Board", "zh-CN": "Codex 看板启动失败" },
    message: {
        "en-US":
            "Check the launcher log. If Codex is already running, quit it completely and try again.",
        "zh-CN": "请查看启动日志。如 Codex 已在运行，请完全退出后重试。",
    },
});

export const launcherIssue = commandIssues(launcherText);
