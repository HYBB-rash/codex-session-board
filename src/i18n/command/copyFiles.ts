import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const copyFilesText = messages({
    outside: {
        "en-US": "Refusing to modify files outside the Enhancer copy at {path}.",
        "zh-CN": "不会修改增强版副本 {path} 以外的文件。",
    },
    system: {
        "en-US": "Refusing to modify the installed Codex app at {path}.",
        "zh-CN": "不会修改已安装在 {path} 的 Codex。",
    },
    stock: {
        "en-US":
            "The first copy requires the original archive or a registered in-place installation on Fedora.",
        "zh-CN": "首次创建副本需要原始归档或已登记的 Fedora 原地安装。",
    },
    patch: {
        "en-US":
            "Couldn’t initialize the copy because the in-place patch doesn’t match the installation record.",
        "zh-CN": "原地补丁与安装记录不符，无法初始化副本。",
    },
    fingerprint: {
        "en-US":
            "Couldn’t initialize the copy because the in-place backup doesn’t match the original fingerprint.",
        "zh-CN": "原地安装备份与原件指纹不符，无法初始化副本。",
    },
    quit: {
        "en-US": "Quit the Enhancer copy before changing it. Processes still running: {pids}",
        "zh-CN": "请先退出增强版副本再修改，仍有进程 {pids}",
    },
    executable: {
        "en-US": "Invalid macOS signature backup executable.",
        "zh-CN": "macOS 签名备份的可执行文件无效。",
    },
    file: {
        "en-US": "Expected a regular macOS signature file at {path}.",
        "zh-CN": "macOS 签名文件 {path} 必须为常规文件。",
    },
    metadata: {
        "en-US": "macOS signature metadata does not match its original fingerprints.",
        "zh-CN": "macOS 签名元数据与原始指纹不符。",
    },
    missingSignature: {
        "en-US": "The macOS signature backup is missing. The original signature can’t be restored.",
        "zh-CN": "macOS 签名备份缺失，无法恢复原始签名。",
    },
    missingReceipt: {
        "en-US": "macOS signature backup receipt is missing.",
        "zh-CN": "缺少 macOS 签名备份回执。",
    },
    invalidReceipt: {
        "en-US": "Invalid macOS signature backup receipt.",
        "zh-CN": "macOS 签名备份回执无效。",
    },
    otherApp: {
        "en-US": "Existing macOS signature backup belongs to a different application.",
        "zh-CN": "现有 macOS 签名备份属于其他应用。",
    },
    empty: { "en-US": "Nothing is installed.", "zh-CN": "没有已安装的副本。" },
    backup: { "en-US": "No backup was found at {path}.", "zh-CN": "{path} 处找不到备份。" },
    sameFile: {
        "en-US": "Backup and target are the same file.",
        "zh-CN": "备份与目标是同一个文件。",
    },
    changed: {
        "en-US": "The copy archive changed after installation.",
        "zh-CN": "副本归档在安装后发生变化。",
    },
    hash: {
        "en-US": "Restored archive hash does not match the recorded original.",
        "zh-CN": "恢复后的归档哈希与记录的原件不符。",
    },
    install: {
        "en-US": "Install the test copy before launching it.",
        "zh-CN": "请先安装测试副本，再启动它。",
    },
    data: {
        "en-US": "The Enhancer user data directory is managed by its launcher.",
        "zh-CN": "增强版用户数据目录由启动器管理。",
    },
    check: {
        "en-US": "Verify the copy and run install --copy before launching this loader.",
        "zh-CN": "请先核对副本并运行 install --copy，再启动加载器。",
    },
    script: {
        "en-US": "No test launcher was found at {path}.",
        "zh-CN": "{path} 处找不到测试启动器。",
    },
    startup: {
        "en-US": "The runtime failed to start. Check {path}.",
        "zh-CN": "运行时启动失败，请查看 {path}。",
    },
    exited: {
        "en-US": "The macOS copy quit during its first launch. Check {path}.",
        "zh-CN": "macOS 副本在首次启动时退出，请查看 {path}。",
    },
    starting: {
        "en-US": "The macOS copy is still starting. Check {path}.",
        "zh-CN": "macOS 副本仍在启动，请查看 {path}。",
    },
    failed: {
        "en-US": "{message}\nCouldn’t restore the official app bundle. {detail}",
        "zh-CN": "{message}\n官方应用包恢复失败。{detail}",
    },
    notStarted: { "en-US": "Test copy did not start.", "zh-CN": "测试副本未能启动。" },
});

export const copyFilesIssue = commandIssues(copyFilesText, "copyFiles");
