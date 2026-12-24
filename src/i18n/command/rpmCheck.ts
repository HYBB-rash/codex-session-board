import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const rpmCheckText = messages({
    pointer: {
        "en-US": "The system board version pointer is missing.",
        "zh-CN": "缺少系统看板版本指针",
    },
    fingerprint: {
        "en-US": "The system board release fingerprint changed.",
        "zh-CN": "系统看板版本指纹已变化",
    },
    title: { "en-US": "Codex session board", "zh-CN": "Codex 会话看板" },
    unknown: { "en-US": "(unknown version)", "zh-CN": "（版本未知）" },
    window: {
        "en-US": "This window doesn’t belong to the registered Fedora build of Codex.",
        "zh-CN": "当前窗口不是已登记的 Fedora Codex",
    },
    missing: {
        "en-US": "The installation record is missing or hasn’t been committed yet.",
        "zh-CN": "安装记录缺失或尚未提交",
    },
    replaced: {
        "en-US": "The client replaced the registered build {version}.",
        "zh-CN": "客户端已经替换已登记的 {version} 构建",
    },
    startup: { "en-US": "The client’s startup archive changed.", "zh-CN": "客户端启动归档已变化" },
    api: {
        "en-US": "The current Codex window doesn’t expose the required Electron APIs.",
        "zh-CN": "Codex 当前窗口缺少所需的 Electron 接口",
    },
    disabled: {
        "en-US":
            "The session board for Codex {version} is disabled. Install a compatible board version or remove the in-place installation.\n{reason}",
        "zh-CN": "Codex {version} 的会话看板已停用。请安装兼容版看板或卸载原地安装。\n{reason}",
    },
});

export const rpmCheckIssue = commandIssues(rpmCheckText, "rpmCheck");
