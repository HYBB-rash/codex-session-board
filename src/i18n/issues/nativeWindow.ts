import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { nativeWindowIssue } from "../wire/nativeWindow.js";

const text = messages({
    window: {
        "en-US": "Couldn’t verify the native Codex window.",
        "zh-CN": "无法确认 Codex 原生窗口",
    },
    renderer: {
        "en-US": "Couldn’t verify the Linux renderer entry point.",
        "zh-CN": "无法确认 Linux 渲染入口",
    },
    platform: {
        "en-US": "Couldn’t verify the platform for the official window.",
        "zh-CN": "无法确认官方窗口平台",
    },
    modules: { "en-US": "Native window modules aren’t ready.", "zh-CN": "原生窗口模块尚未就绪" },
    disconnected: {
        "en-US": "The Codex window isn’t connected yet.",
        "zh-CN": "Codex 窗口尚未连接",
    },
    host: { "en-US": "The native host connection is unavailable.", "zh-CN": "原生主机连接不可用" },
    state: { "en-US": "The native host status is unavailable.", "zh-CN": "原生主机状态不可用" },
    hosts: { "en-US": "The list of native hosts is unavailable.", "zh-CN": "原生主机目录不可用" },
    offline: { "en-US": "The native host is disconnected.", "zh-CN": "原生主机未连接" },
    replaced: { "en-US": "The native connection was replaced.", "zh-CN": "原生连接已更换" },
    unverified: {
        "en-US": "The native connection hasn’t been verified yet.",
        "zh-CN": "原生连接尚未核对",
    },
    archive: {
        "en-US": "Archive this session from the official session menu.",
        "zh-CN": "请在官方会话菜单中归档",
    },
    unsupported: {
        "en-US": "The client doesn’t support native archiving.",
        "zh-CN": "客户端未提供原生归档能力",
    },
});

export const nativeWindowDiagnostics = pairDiagnostics(nativeWindowIssue, (key) => text(key));
