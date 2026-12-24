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
});
