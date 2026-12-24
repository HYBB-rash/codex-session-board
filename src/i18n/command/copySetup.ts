import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const copySetupText = messages({
    record: {
        "en-US": "The installation record must be an object.",
        "zh-CN": "安装记录必须为对象。",
    },
    object: {
        "en-US": "The installation field {field} must be an object.",
        "zh-CN": "安装记录字段 {field} 必须为对象。",
    },
    string: {
        "en-US": "The installation field {field} must be a string.",
        "zh-CN": "安装记录字段 {field} 必须为字符串。",
    },
    schema: { "en-US": "Install state schema is not 1.", "zh-CN": "安装记录的 schema 必须为 1。" },
    status: {
        "en-US": "Install state status is not installed or removed.",
        "zh-CN": "安装记录的 status 必须为 installed 或 removed。",
    },
    kind: {
        "en-US": "Install state target.kind is not test-copy.",
        "zh-CN": "安装记录的 target.kind 必须为 test-copy。",
    },
    other: {
        "en-US": "Install state belongs to a different Enhancer copy.",
        "zh-CN": "安装记录属于另一个增强版副本。",
    },
    baseline: { "en-US": "Invalid baseline version.", "zh-CN": "基准版本无效。" },
    loader: {
        "en-US": "The Enhancer loader link at {path} must be a file.",
        "zh-CN": "增强版加载器链接 {path} 必须为文件。",
    },
    recovery: {
        "en-US": "{error}\nRecovery failed. {failures}.",
        "zh-CN": "{error}\n恢复失败。{failures}。",
    },
    checksum: {
        "en-US": "Stored archive backup no longer matches its checksum.",
        "zh-CN": "已保存的归档备份与校验和不符。",
    },
    program: {
        "en-US": "Patched startup entry differs from the expected program.",
        "zh-CN": "修补后的启动入口与预期程序不符。",
    },
    manifest: {
        "en-US": "Patched archive changed package.json.",
        "zh-CN": "修补后的归档更改了 package.json。",
    },
    existing: {
        "en-US":
            "The startup entry contains a loader, but the archive doesn’t match the recorded patch. Uninstall it first.",
        "zh-CN": "启动入口已包含加载器，但归档与补丁记录不符，请先卸载。",
    },
    backup: {
        "en-US": "Backup does not match the archive that will be patched.",
        "zh-CN": "备份与待修补的归档不符。",
    },
    session: {
        "en-US": "Upgrade this copy with a verified session-only package.",
        "zh-CN": "请使用已验证的仅含会话管理功能的安装包升级此副本。",
    },
    version: {
        "en-US": "The copy no longer matches the recorded build.",
        "zh-CN": "副本与记录的构建不符。",
    },
    signed: {
        "en-US": "The macOS source differs from the original signed build.",
        "zh-CN": "macOS 来源与已签名的原始构建不符。",
    },
    rpm: {
        "en-US": "The copy does not match the verified RPM build.",
        "zh-CN": "副本与已验证的 RPM 构建不符。",
    },
    stock: {
        "en-US": "The backup of the official macOS app doesn’t match the source signature.",
        "zh-CN": "macOS 官方应用备份与来源签名不符。",
    },
    changed: {
        "en-US": "The source signature changed while copying the official app.",
        "zh-CN": "复制官方应用时来源签名发生变化。",
    },
    noDigest: {
        "en-US": "Verified macOS stock backup lost its framework digest.",
        "zh-CN": "已验证的 macOS 原版备份丢失了框架摘要。",
    },
    original: {
        "en-US": "Loader upgrade requires the verified original macOS build.",
        "zh-CN": "升级加载器需要已验证的原始 macOS 构建。",
    },
    missingReceipt: {
        "en-US": "Existing macOS app copy has no signed bundle receipt.",
        "zh-CN": "现有 macOS 应用副本缺少已签名的应用包回执。",
    },
    signature: {
        "en-US": "Loader upgrade requires the original signed macOS build.",
        "zh-CN": "升级加载器需要已签名的原始 macOS 构建。",
    },
    embedded: {
        "en-US": "Embedded ASAR copy must be restored against a supported source.",
        "zh-CN": "恢复内嵌 ASAR 副本时必须使用受支持的来源。",
    },
    path: {
        "en-US": "The macOS backup path differs from the installation receipt.",
        "zh-CN": "macOS 备份路径与安装回执不符。",
    },
});

export const copySetupIssue = commandIssues(copySetupText, "copySetup");
