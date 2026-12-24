import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const platformText = messages({
    running: {
        "en-US": "Fully quit Codex in this Windows session, then start it from the board shortcut.",
        "zh-CN": "请先完全退出当前 Windows 会话中的 Codex，再从看板快捷方式启动。",
    },
    windowsRoot: {
        "en-US": "Could not find the Windows system directory.",
        "zh-CN": "找不到 Windows 系统目录",
    },
    windowsVersion: {
        "en-US": "Use a supported Windows 11 x64 release.",
        "zh-CN": "请使用 Windows 11 x64 正式版。",
    },
    processDetails: {
        "en-US": "Process identity results are incomplete.",
        "zh-CN": "进程身份探测结果不完整",
    },
    tcpPort: { "en-US": "Invalid TCP port.", "zh-CN": "无效的 TCP 端口" },
    owner: {
        "en-US": "Could not verify the Windows process owner.",
        "zh-CN": "无法确认 Windows 进程所有者",
    },
    child: {
        "en-US": "Could not verify the official Codex launch process.",
        "zh-CN": "无法确认官方 Codex 启动进程",
    },
    packageChanged: {
        "en-US":
            "The Windows package could not be verified after launch. Save your work, quit Codex completely, confirm the debugging port is closed and use the official launcher.",
        "zh-CN":
            "启动后无法核实 Windows 安装包。请保存工作并完全退出 Codex，确认调试端口已关闭，再从官方入口启动。",
    },
    registration: {
        "en-US":
            "The registration, signature or version of Codex for Windows {version} does not match. Open the app from the official icon.",
        "zh-CN": "Windows 官方 Codex {version} 注册、签名或版本不匹配，请从官方图标启动。",
    },
    fingerprint: {
        "en-US": "Official Windows file fingerprint mismatch: {name}",
        "zh-CN": "Windows 官方文件指纹不匹配：{name}",
    },
    appleSilicon: {
        "en-US": "Run the official Codex app as a regular user on Apple Silicon.",
        "zh-CN": "请在 Apple Silicon 上以普通用户运行官方 Codex。",
    },
    macIntegrity: {
        "en-US":
            "This macOS build ({version}) failed integrity or compatibility checks. Open the app from the official icon.",
        "zh-CN": "此 macOS 构建 {version} 未通过完整性或兼容性检查，请从官方图标启动。",
    },
    macMissing: {
        "en-US": "Could not identify a single official Codex app. Check the Applications folder.",
        "zh-CN": "未找到唯一的官方 Codex 应用，请核对 Applications 目录。",
    },
    processes: {
        "en-US": "Could not verify the macOS process list.",
        "zh-CN": "无法核实 macOS 进程列表。",
    },
    tcpTable: {
        "en-US":
            "Could not verify the system TCP listener table. Debugging remains off. Open the app from the official icon.",
        "zh-CN": "无法核实系统 TCP 监听表，未开启调试。请从官方图标启动。",
    },
    controlType: { "en-US": "Unexpected control file type.", "zh-CN": "控制文件类型异常" },
    controlRights: { "en-US": "Unexpected control file permissions.", "zh-CN": "控制文件权限异常" },
    stale: { "en-US": "The debugging port record has expired.", "zh-CN": "调试端口记录已过期" },
    replaced: { "en-US": "The control file was replaced.", "zh-CN": "控制文件已替换" },
    appData: {
        "en-US": "Could not find the current Windows user’s APPDATA directory.",
        "zh-CN": "找不到当前 Windows 用户的 APPDATA 目录",
    },
    defaults: {
        "en-US":
            "The launcher requires the current user’s official Codex app and default profile folder.",
        "zh-CN": "增强启动器只使用当前用户的官方 Codex 与默认配置目录",
    },
    windowsProfile: {
        "en-US": "The current user’s Windows profile directory differs from the system setting.",
        "zh-CN": "当前用户的 Windows 配置目录与系统不一致。",
    },
    windowsPort: {
        "en-US":
            "Could not confirm that this Codex instance alone owns the loopback debugging port. Fully quit Codex in this Windows session, then use the board shortcut.",
        "zh-CN":
            "未能确认本次启动的 Codex 独占回环调试端口。请先完全退出当前 Windows 会话中的 Codex，再从看板快捷方式启动。",
    },
    unknownSource: {
        "en-US":
            "Codex is running, but its launch source could not be verified. Fully quit Codex before restarting it.",
        "zh-CN": "Codex 已在运行但无法核实启动来源，请先完全退出 Codex 再启动。",
    },
    changed: {
        "en-US": "The official Codex app updated during launch checks. Start it again.",
        "zh-CN": "官方 Codex 在启动检查期间发生更新，请重新启动。",
    },
    unable: { "en-US": "Could not start Codex.", "zh-CN": "无法启动 Codex" },
    unverified: {
        "en-US":
            "Could not verify the official Codex instance or its debugging port. See the log at {path}.",
        "zh-CN": "无法核实本次启动的官方 Codex 与调试端口，请查看日志：{path}",
    },
    stopped: { "en-US": "Codex Enhancer did not start.", "zh-CN": "Codex 增强版没有启动" },
    unsupported: {
        "en-US": "This system does not support the Codex Enhancer launcher.",
        "zh-CN": "当前系统不支持 Codex 增强版启动器。",
    },
    hostChanged: {
        "en-US": "The official Codex instance used by the board service has changed.",
        "zh-CN": "看板服务对应的官方 Codex 启动实例已变更",
    },
    fedoraBuild: {
        "en-US": "Conflicting Fedora build registrations.",
        "zh-CN": "Fedora 构建登记冲突",
    },
    fedoraRenderer: {
        "en-US": "Conflicting Fedora renderer registrations.",
        "zh-CN": "Fedora 渲染登记冲突",
    },
    fedoraUnknown: {
        "en-US":
            "The official chatgpt RPM {version} has not passed compatibility checks. Use the official launcher.",
        "zh-CN": "官方 chatgpt RPM {version} 尚未通过兼容性验证，请从原版入口打开。",
    },
    unknownVersion: { "en-US": "unknown version", "zh-CN": "版本未知" },
});

export const platformIssue = commandIssues(platformText, "platform");
