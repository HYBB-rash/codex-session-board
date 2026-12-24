import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const releaseText = messages({
    unsupported: {
        "en-US": "Unsupported session board platform: {platform}/{arch}.",
        "zh-CN": "会话看板不支持此平台：{platform}/{arch}。",
    },
    invalidFile: { "en-US": "Invalid release file: {path}.", "zh-CN": "发行文件无效：{path}。" },
    invalidVersion: { "en-US": "Invalid release version.", "zh-CN": "发行版本号无效。" },
    identity: {
        "en-US": "The active release manifest does not match its recorded identity.",
        "zh-CN": "启用版本的清单与登记的指纹不符。",
    },
    manifest: { "en-US": "Invalid release manifest.", "zh-CN": "发行清单无效。" },
    target: {
        "en-US": "Expected a package for {platform}, got {found}.",
        "zh-CN": "需要 {platform} 发行包，当前为 {found}。",
    },
    digest: {
        "en-US": "Release files differ from their SHA-256 manifest.",
        "zh-CN": "发行文件与 SHA-256 清单不符。",
    },
    windowProtocol: {
        "en-US":
            "This package uses an incompatible official window protocol. Keep the old version and use the separate recovery tool.",
        "zh-CN": "发行包的官方窗口协议不兼容，请保留旧版本并使用独立恢复工具。",
    },
    missing: { "en-US": "The release is missing {entry}.", "zh-CN": "发行包缺少 {entry}。" },
    rpm: {
        "en-US": "This release does not support the official chatgpt RPM launcher.",
        "zh-CN": "此发行包不支持官方 chatgpt RPM 启动器。",
    },
    inPlace: {
        "en-US": "Release {version} does not support in-place installation protocol {protocol}.",
        "zh-CN": "发行版本 {version} 不支持原地安装协议 {protocol}。",
    },
    session: {
        "en-US":
            "A session-only release is required. Preserve the old data and upgrade the installer.",
        "zh-CN": "需要仅支持会话管理的发行版。请保留旧数据并升级安装器。",
    },
    desktopPath: {
        "en-US": "The installation files are in an unexpected location. Reinstall Codex Enhancer.",
        "zh-CN": "安装文件位置异常，请重新安装增强版。",
    },
    desktopPlatform: {
        "en-US": "The installed version of Codex Enhancer does not match this system.",
        "zh-CN": "所安装的增强版与当前系统不匹配。",
    },
    desktopManifest: {
        "en-US":
            "Codex Enhancer files do not match the release manifest. Reinstall Codex Enhancer.",
        "zh-CN": "增强版程序文件与版本清单不符，请重新安装。",
    },
    desktopIncomplete: {
        "en-US": "Some installation files are missing. Use the complete Codex Enhancer installer.",
        "zh-CN": "安装文件不完整，请使用完整的增强版安装包。",
    },
    runtime: {
        "en-US":
            "The bundled runtime failed verification. Use the complete Codex Enhancer installer.",
        "zh-CN": "内置运行环境校验失败，请使用完整的增强版安装包。",
    },
    activation: {
        "en-US": "Invalid release activation record.",
        "zh-CN": "发行版本启用记录无效。",
    },
    staged: {
        "en-US": "The release manifest changed during staging.",
        "zh-CN": "发行清单在准备安装期间发生变化。",
    },
    lock: {
        "en-US": "Unrecognized transaction lock at {path}.",
        "zh-CN": "无法识别事务锁：{path}。",
    },
    transaction: {
        "en-US": "Another transaction is in progress (PID {pid}).",
        "zh-CN": "另一项操作正在进行（进程号 {pid}）。",
    },
    copy: {
        "en-US": "Another copy upgrade is in progress (PID {pid}).",
        "zh-CN": "另一项副本升级正在进行（进程号 {pid}）。",
    },
    switchRelease: {
        "en-US": "Another update or rollback is in progress (PID {pid}).",
        "zh-CN": "另一项更新或回退正在进行（进程号 {pid}）。",
    },
    interrupted: {
        "en-US": "Could not verify the interrupted copy upgrade.",
        "zh-CN": "无法核实中断的副本升级。",
    },
    noActive: { "en-US": "No copy upgrade is active.", "zh-CN": "没有正在进行的副本升级。" },
    noPrevious: {
        "en-US": "No earlier board version is installed.",
        "zh-CN": "未安装更早的看板版本。",
    },
    candidate: { "en-US": "The update is for {platform}.", "zh-CN": "候选更新适用于 {platform}。" },
});

export const releaseIssue = commandIssues(releaseText, "release");
