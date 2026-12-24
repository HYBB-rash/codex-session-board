import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const macCheckText = messages({
    slots: {
        "en-US": "Multiple enabled ASAR digest slots.",
        "zh-CN": "多个 ASAR 摘要槽同时启用。",
    },
    missing: { "en-US": "Missing ASAR integrity entry.", "zh-CN": "缺少 ASAR 完整性条目。" },
    manifest: { "en-US": "Invalid ASAR integrity dictionary.", "zh-CN": "ASAR 完整性字典无效。" },
    entry: { "en-US": "Invalid integrity entry for {key}.", "zh-CN": "{key} 的完整性条目无效。" },
    sections: { "en-US": "Invalid framework sections.", "zh-CN": "框架区段无效。" },
    size: {
        "en-US": "Unsupported ASAR digest section size.",
        "zh-CN": "不支持该 ASAR 摘要区段大小。",
    },
    arch: {
        "en-US": "Embedded ASAR integrity requires a thin arm64 framework.",
        "zh-CN": "内嵌 ASAR 完整性检查要求单一 arm64 架构的框架。",
    },
    commands: {
        "en-US": "Invalid framework load command size.",
        "zh-CN": "框架加载命令长度无效。",
    },
    truncated: { "en-US": "Truncated framework load command.", "zh-CN": "框架加载命令不完整。" },
    invalid: { "en-US": "Invalid framework load command.", "zh-CN": "框架加载命令无效。" },
    duplicate: {
        "en-US": "Missing or repeated ASAR digest section.",
        "zh-CN": "ASAR 摘要区段缺失或重复。",
    },
    digest: {
        "en-US": "Enabled framework ASAR digest does not match the signed plist.",
        "zh-CN": "框架已启用的 ASAR 摘要与已签名的 plist 不符。",
    },
    location: {
        "en-US": "Unsupported Codex framework location.",
        "zh-CN": "不支持该 Codex 框架位置。",
    },
    fuses: {
        "en-US": "The Codex ASAR integrity fuses must remain enabled.",
        "zh-CN": "Codex ASAR 完整性校验开关必须保持启用。",
    },
    inside: {
        "en-US": "ASAR integrity metadata must reside inside the app bundle.",
        "zh-CN": "ASAR 完整性元数据必须位于应用包内。",
    },
    header: {
        "en-US": "ASAR header does not match the signed plist.",
        "zh-CN": "ASAR 文件头与已签名的 plist 不符。",
    },
    replace: {
        "en-US": "Could not replace the framework ASAR digest.",
        "zh-CN": "无法替换框架的 ASAR 摘要。",
    },
    directory: {
        "en-US": "Expected a macOS app directory at {path}.",
        "zh-CN": "{path} 应为 macOS 应用目录。",
    },
    conflict: {
        "en-US": "A macOS app bundle already exists at {path}.",
        "zh-CN": "{path} 已有 macOS 应用包。",
    },
    signature: {
        "en-US": "Invalid official macOS signature hash.",
        "zh-CN": "macOS 官方签名哈希无效。",
    },
    receipt: { "en-US": "Missing macOS bundle receipt.", "zh-CN": "缺少 macOS 应用包回执。" },
    archive: {
        "en-US": "The macOS archive at {path} doesn’t match the installation receipt.",
        "zh-CN": "{path} 的 macOS 归档与安装回执不符。",
    },
    mismatch: {
        "en-US": "MacOS signature differs from the receipt.",
        "zh-CN": "macOS 签名与回执不符。",
    },
    publish: {
        "en-US": "Missing macOS bundle after publication.",
        "zh-CN": "发布后找不到 macOS 应用包。",
    },
    paths: {
        "en-US": "Conflicting macOS copy transaction paths.",
        "zh-CN": "macOS 副本事务路径冲突。",
    },
    changed: {
        "en-US": "MacOS copy target changed while preparing the transaction.",
        "zh-CN": "准备事务时 macOS 副本目标发生变化。",
    },
});

export const macCheckIssue = commandIssues(macCheckText, "macCheck");
