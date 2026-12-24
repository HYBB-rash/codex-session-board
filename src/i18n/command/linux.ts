import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const linuxText = messages({
    invalidPath: {
        "en-US": "The launcher path contains control characters.",
        "zh-CN": "启动器路径包含控制字符。",
    },
    installFirst: { "en-US": "Run npm run install first.", "zh-CN": "请先运行 npm run install。" },
    missingUpdate: {
        "en-US": "Provide the directory containing the extracted board update.",
        "zh-CN": "请提供已解压的新版看板目录。",
    },
    fedoraOnly: {
        "en-US": "Run Codex Enhancer as a regular user on Fedora x86_64.",
        "zh-CN": "请在 Fedora x86_64 上以普通用户运行增强版。",
    },
    invalidArguments: {
        "en-US":
            "Invalid arguments. Codex Enhancer for Linux uses the current user’s RPM installation and default profile folder.",
        "zh-CN": "Linux 增强版使用当前用户的 RPM 和默认资料目录，命令参数无效。",
    },
    quit: {
        "en-US": "Fully quit Codex, then use your preferred launcher to reopen it.",
        "zh-CN": "请先完全退出当前 Codex，再从所需的入口打开。",
    },
    dataInvalid: {
        "en-US": "Invalid board data format: {file}",
        "zh-CN": "看板数据格式无效：{file}",
    },
    dataChanged: {
        "en-US": "Board data changed during migration: {file}",
        "zh-CN": "迁移期间看板数据发生变化：{file}",
    },
    snapshotChanged: {
        "en-US": "A legacy snapshot changed during migration: {file}",
        "zh-CN": "迁移期间旧快照发生变化：{file}",
    },
    migrationOccupied: {
        "en-US":
            "The migration destination is not empty. Use the separate recovery tool to compare both copies.",
        "zh-CN": "迁移目标非空，请用独立恢复工具核对两份数据。",
    },
    custom: {
        "en-US": "Kept the existing custom or legacy desktop entry at {path}.",
        "zh-CN": "已有自定义或旧版桌面入口，已保留：{path}",
    },
    replaced: {
        "en-US": "The desktop entry was replaced. The original file was kept.",
        "zh-CN": "桌面入口已换主，已保留原文件。",
    },
    conflict: {
        "en-US":
            "Conflicting desktop entries. Both files were kept. Check {enhanced} and {previous}.",
        "zh-CN": "桌面入口冲突，已保留两端，请核对 {enhanced} 和 {previous}。",
    },
    quitEnhanced: {
        "en-US": "Save your work and fully quit Codex Enhancer first.",
        "zh-CN": "请先保存输入并完全退出 Codex 增强版。",
    },
    legacy: {
        "en-US": "Use the separate recovery tool to inspect the old installation first.",
        "zh-CN": "旧安装状态待核对，请使用独立恢复工具。",
    },
    redirected: { "en-US": "The installation path is redirected.", "zh-CN": "安装路径存在重定向" },
    runtime: { "en-US": "Could not find an installed runtime.", "zh-CN": "找不到已安装的运行时" },
    stop: {
        "en-US":
            "Stop the Enhancer controller for the registered window first. Keep the original Enhancer launcher.",
        "zh-CN": "请先停止已登记窗口的增强控制器，并保留原增强入口。",
    },
    active: {
        "en-US":
            "Could not confirm that enhancements have stopped in the original window. The previous version was kept.",
        "zh-CN": "未能确认原窗口已完整退出增强，已保留原版本。",
    },
    regularUser: {
        "en-US": "Run Codex Enhancer as a regular user.",
        "zh-CN": "请以普通用户运行增强版。",
    },
    daemon: { "en-US": "Codex shared launch paused", "zh-CN": "Codex 共享启动已暂停" },
    fallback: {
        "en-US": "Could not verify the local shared service. Using the default connection.",
        "zh-CN": "无法核实本机共享服务，使用默认连接。",
    },
    focus: { "en-US": "Could not focus Codex Enhancer.", "zh-CN": "无法聚焦 Codex 增强版" },
    incomplete: {
        "en-US": "Codex did not finish starting. See {path}.",
        "zh-CN": "Codex 未能完成启动，请查看 {path}。",
    },
});

export const linuxIssue = commandIssues(linuxText);
