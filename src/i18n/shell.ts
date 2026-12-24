import { messages } from "./core.js";

export const shell = messages({
    menu: { "en-US": "Organize sessions by status", "zh-CN": "按状态浏览会话，打开看板" },
    board: { "en-US": "Session board", "zh-CN": "会话看板" },
    unavailable: {
        "en-US": "The session board can’t open in this window.",
        "zh-CN": "当前窗口无法挂载会话看板。",
    },
    back: { "en-US": "Back", "zh-CN": "返回" },
    session: { "en-US": "Session window", "zh-CN": "会话窗口" },
    close: { "en-US": "Close session", "zh-CN": "关闭会话" },
    expand: { "en-US": "Expand session", "zh-CN": "展开会话" },
    restore: { "en-US": "Restore window", "zh-CN": "还原到浮窗" },
    returnToBoard: { "en-US": "Back to board", "zh-CN": "返回看板" },
    opening: { "en-US": "Opening session", "zh-CN": "正在打开会话" },
    copy: { "en-US": "Copy session link", "zh-CN": "复制会话链接" },
    manualCopy: { "en-US": "Copy the session link manually", "zh-CN": "请手动复制会话链接" },
    noLink: { "en-US": "Session link unavailable", "zh-CN": "会话链接暂不可用" },
    copied: { "en-US": "Session link copied", "zh-CN": "已复制会话链接" },
    noArchive: { "en-US": "Archiving unavailable", "zh-CN": "当前无法归档会话" },
    noSessionArea: {
        "en-US": "This Codex window has no session area.",
        "zh-CN": "当前 Codex 窗口未提供会话区域。",
    },
    loadTimeout: {
        "en-US": "Timed out waiting for Codex to load the session.",
        "zh-CN": "等待 Codex 会话加载超时。",
    },
    openingDraft: { "en-US": "A new session is already opening.", "zh-CN": "新会话正在打开" },
    openInClient: {
        "en-US": "Open the session in the official client to continue.",
        "zh-CN": "请打开目标会话，在官方客户端操作",
    },
    connectWorkspace: {
        "en-US": "Connect to the current workspace first.",
        "zh-CN": "请先连接当前工作区",
    },
    leftBoard: {
        "en-US": "The board closed or Codex switched to a different page.",
        "zh-CN": "原看板已关闭或 Codex 已转到其他页面",
    },
});
