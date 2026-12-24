import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const startupText = messages({
    legacy: {
        "en-US": "An older system installation was found. Back up and review its data first.",
        "zh-CN": "检测到旧版系统安装，请先保全和核对旧资料。",
    },
    version: {
        "en-US": "Could not verify the official app version.",
        "zh-CN": "无法确认官方客户端的版本。",
    },
    launch: {
        "en-US": "Open the installed Codex Enhancer launcher as a regular user.",
        "zh-CN": "请用普通用户从已安装的增强版入口打开。",
    },
    arguments: {
        "en-US": "Invalid Codex Enhancer launch arguments.",
        "zh-CN": "无效的增强版启动参数。",
    },
    failed: { "en-US": "Could not start Codex Enhancer", "zh-CN": "无法启动增强程序" },
    reinstall: {
        "en-US":
            "Check the installation files or reinstall Codex Enhancer. You can still use the official app.",
        "zh-CN": "请检查安装文件或重新安装增强版。仍可使用官方原版。",
    },
    platform: {
        "en-US": "Codex Enhancer does not support this platform.",
        "zh-CN": "当前平台不支持增强。",
    },
    controller: {
        "en-US": "Only the launcher can create a controller.",
        "zh-CN": "控制器仅由启动器创建。",
    },
    expired: {
        "en-US": "The instance supplied by the launcher is no longer valid.",
        "zh-CN": "启动器交接的实例已失效。",
    },
    checkDisabled: { "en-US": "Check that Enhancer is disabled", "zh-CN": "请确认增强已停用" },
    disconnected: { "en-US": "Session board not connected", "zh-CN": "会话看板尚未连接" },
    quit: {
        "en-US":
            "Save your work and fully quit the official app to close the local debugging port.",
        "zh-CN": "请保存工作并完全退出官方客户端，关闭本机调试端口。",
    },
    signIn: {
        "en-US":
            "Sign in to the official app if needed. When you can see the session sidebar, quit the app completely and open Codex Enhancer.",
        "zh-CN":
            "若还没登录，请先用原版登录，确认能看到会话侧栏。完全退出后，再打开「Codex 增强版」。",
    },
    missing: { "en-US": "Install the official app first", "zh-CN": "需要先安装官方客户端" },
    rpm: {
        "en-US":
            "Install the chatgpt RPM from an official source. Sign in to the official app, quit it completely, then open Codex Enhancer.",
        "zh-CN": "请从官方渠道安装 chatgpt RPM，用原版登录并完全退出，再打开「Codex 增强版」。",
    },
    unsupported: {
        "en-US": "Unsupported version of the official app",
        "zh-CN": "该官方版本暂未适配",
    },
    notStarted: { "en-US": "Codex Enhancer did not start", "zh-CN": "未启动 Codex 增强版" },
    detected: {
        "en-US": "Detected official app version {version}. Enhancements were not loaded.",
        "zh-CN": "检测到官方客户端 {version}，没有加载增强功能。",
    },
    enhancer: {
        "en-US": "Codex Enhancer {version} · {supported}",
        "zh-CN": "增强版 {version} · {supported}",
    },
    wait: {
        "en-US":
            "You can keep using the official app and leave automatic updates on. Try again when Codex Enhancer supports this version.",
        "zh-CN": "可继续使用原版。请等增强版适配后再试，无需关闭官方更新。",
    },
    normal: {
        "en-US":
            "To use the official app on its own, save your work, quit the app completely and reopen it from the official icon.",
        "zh-CN": "如需使用原版，请先保存工作并完全退出官方客户端，再从官方图标打开。",
    },
});

export const startupIssue = commandIssues(startupText);
