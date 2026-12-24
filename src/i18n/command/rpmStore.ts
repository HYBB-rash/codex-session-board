import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const rpmStoreText = messages({
    file: {
        "en-US": "The installation path must be a regular file without hard links. Path {path}",
        "zh-CN": "安装事务路径不是独立的常规文件：{path}",
    },
    unfinished: {
        "en-US":
            "An unfinished archive transaction was found. Check the installation status first.",
        "zh-CN": "有未清理的归档事务，请先检查安装状态",
    },
    changed: {
        "en-US": "The Codex startup archive changed after the preflight check.",
        "zh-CN": "Codex 启动归档在预检后发生变化",
    },
    loader: {
        "en-US": "The Codex startup archive already contains a board loader.",
        "zh-CN": "Codex 启动归档已有看板 Loader",
    },
    metadata: {
        "en-US": "The patched archive’s file metadata differs from the original.",
        "zh-CN": "补丁归档的文件元数据与原件不同",
    },
    backup: {
        "en-US": "Couldn’t verify the backup of the original archive.",
        "zh-CN": "原始归档的备份无法核对",
    },
    staged: {
        "en-US": "Couldn’t verify the staged archive’s contents or metadata.",
        "zh-CN": "待安装归档的内容或元数据无法核对",
    },
    preserved: {
        "en-US": "The Codex startup archive changed. Recovery files were kept.",
        "zh-CN": "Codex 启动归档已变化，已保留恢复材料",
    },
    savedBackup: {
        "en-US": "The backup changed. Recovery files were kept.",
        "zh-CN": "备份文件已变化，已保留恢复材料",
    },
    community: {
        "en-US":
            "Use the previous installer to run uninstall --in-place first. This will restore the community build and remove its registration.",
        "zh-CN": "请先用旧版安装器执行 uninstall --in-place，恢复社区版并清理旧登记",
    },
    receipt: {
        "en-US": "Couldn’t verify the in-place installation record.",
        "zh-CN": "原地安装记录无法核对",
    },
    unknownFiles: {
        "en-US": "Check the unknown files in the in-place control directory before continuing.",
        "zh-CN": "原地控制目录中有未知文件，请先核对",
    },
    registration: {
        "en-US": "The update checker registration changed at {file}.",
        "zh-CN": "升级检查登记已变化：{file}",
    },
    pathUnit: { "en-US": "The path monitoring unit is missing.", "zh-CN": "缺少路径检查单元" },
    users: {
        "en-US": "loginctl didn’t return a list of users.",
        "zh-CN": "loginctl 未返回用户列表",
    },
    start: {
        "en-US":
            "Couldn’t start the update checker for {user} right away. The current registration will take effect at the next sign-in.",
        "zh-CN": "未能立即启动用户 {user} 的升级检查器，下次登录将读取当前登记。",
    },
    stop: {
        "en-US":
            "Couldn’t stop the update checker for {user} right away. The current registration will take effect at the next sign-in.",
        "zh-CN": "未能立即停止用户 {user} 的升级检查器，下次登录将读取当前登记。",
    },
    refresh: {
        "en-US":
            "Couldn’t refresh the update checker for signed-in users. The current registration will take effect at the next sign-in.",
        "zh-CN": "未能刷新已登录用户的升级检查器，下次登录将读取当前登记",
    },
});

export const rpmStoreIssue = commandIssues(rpmStoreText, "rpmStore");
