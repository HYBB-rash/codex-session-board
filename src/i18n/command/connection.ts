import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const connectionText = messages({
    cdp: { "en-US": "Debugging command failed ({code}).", "zh-CN": "调试命令失败（{code}）" },
    handshake: {
        "en-US": "Could not connect to the Codex debugging endpoint.",
        "zh-CN": "连接 Codex 调试入口失败",
    },
    timeout: {
        "en-US": "The connection to the Codex debugging endpoint timed out.",
        "zh-CN": "连接 Codex 调试入口超时",
    },
    ownership: {
        "en-US": "The owner of the official Codex debugging port has changed.",
        "zh-CN": "官方 Codex 调试端口的进程归属已变更",
    },
    loopback: {
        "en-US": "The Codex debugging endpoint is not a local loopback address.",
        "zh-CN": "Codex 调试入口不是本机回环地址",
    },
    disconnected: {
        "en-US": "The Codex debugging endpoint disconnected.",
        "zh-CN": "Codex 调试入口已断开",
    },
    commandTimeout: {
        "en-US": "Codex debugging command timed out: {method}",
        "zh-CN": "Codex 调试命令超时：{method}",
    },
    refused: {
        "en-US": "The Codex window rejected the board operation.",
        "zh-CN": "Codex 窗口拒绝执行看板操作",
    },
    noLaunch: {
        "en-US": "The official Codex app has not been started from the board launcher.",
        "zh-CN": "官方 Codex 尚未通过看板启动器启动",
    },
    exited: { "en-US": "The official Codex process has exited.", "zh-CN": "官方 Codex 进程已退出" },
    noPort: {
        "en-US": "No debugging port is available for the official Codex app.",
        "zh-CN": "官方 Codex 没有可用的调试端口",
    },
    ambiguous: {
        "en-US":
            "Multiple official windows are open. Could not determine which one owns this request.",
        "zh-CN": "存在多个官方窗口，无法确定请求所属窗口",
    },
    notReady: {
        "en-US": "The official Codex window is not ready yet.",
        "zh-CN": "官方 Codex 窗口尚未准备好",
    },
    replaced: {
        "en-US": "The original app instance has been replaced.",
        "zh-CN": "官方启动实例已更换",
    },
    context: {
        "en-US": "Official window context unavailable ({stage}).",
        "zh-CN": "官方窗口上下文不可用（{stage}）",
    },
    sidebar: {
        "en-US": "The official Codex app returned an invalid sidebar context.",
        "zh-CN": "官方 Codex 返回的侧栏上下文无效",
    },
    target: {
        "en-US": "The debugging target for the official window has changed.",
        "zh-CN": "官方窗口调试目标已更换",
    },
    document: {
        "en-US": "Could not verify the main document in the official window.",
        "zh-CN": "无法验证官方窗口主文档",
    },
    navigation: { "en-US": "Could not monitor window navigation.", "zh-CN": "无法监听窗口导航" },
    stale: {
        "en-US": "The main document in the official window is no longer valid.",
        "zh-CN": "官方窗口主文档已失效",
    },
    execution: {
        "en-US": "Could not verify the main execution context in the official window.",
        "zh-CN": "无法确认官方窗口主执行上下文",
    },
    diagnostic: {
        "en-US": "Could not record diagnostics for the official window.",
        "zh-CN": "无法记录官方窗口诊断。",
    },
    noticeTable: {
        "en-US": "The module table for session notices has changed.",
        "zh-CN": "会话提示的渲染模块表已变更。",
    },
    noticeFactory: {
        "en-US": "Invalid session notice factory.",
        "zh-CN": "会话提示模块的创建函数无效。",
    },
    conflict: {
        "en-US": "Conflicting session notice factories.",
        "zh-CN": "会话提示模块的创建函数存在冲突。",
    },
    unchanged: {
        "en-US": "The session notice factory did not change as expected.",
        "zh-CN": "会话提示模块的创建函数未按预期变更。",
    },
    count: {
        "en-US": "Invalid number of session notice modules.",
        "zh-CN": "会话提示模块数量无效。",
    },
    notice: {
        "en-US": "The official window did not load session notices.",
        "zh-CN": "官方窗口没有加载会话提示",
    },
});

export const connectionIssue = commandIssues(connectionText);
